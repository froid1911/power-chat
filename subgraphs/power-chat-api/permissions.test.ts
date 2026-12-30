import { describe, expect, it } from "vitest";
import { ChatServerV1 } from "../../document-models/chat-server/index.js";
import * as client from "../../editors/power-chat/lib/server.js";
import {
  canPostIn,
  channelLevel,
  mentionsAll,
  visibleChannelIds,
  planBucketAccess,
  type ServerState,
} from "./permissions.js";

const { actions, reducer, utils } = ChatServerV1;
type Doc = ReturnType<typeof utils.createDocument>;
type Action = Parameters<typeof reducer>[1];

const JOINED = "2026-12-21T10:00:00.000Z";

function server(...list: Action[]): ServerState {
  const doc = list.reduce<Doc>(
    (d, action) => reducer(d, action),
    utils.createDocument(),
  );
  for (const op of doc.operations.global) expect(op.error).toBeUndefined();
  return doc.state.global;
}

// owner manages channels; ann reads announcements; vic is on the private
// channel as a reader, wes as a writer; zed is on no list.
const state = server(
  actions.addRole({
    id: "admin",
    name: "Admin",
    color: "#fff",
    permissions: ["MANAGE_CHANNELS"],
    hoist: true,
  }),
  actions.addChannel({ id: "general", name: "general", kind: "TEXT" }),
  actions.addChannel({ id: "news", name: "news", kind: "ANNOUNCEMENT" }),
  actions.addChannel({ id: "ops", name: "ops", kind: "TEXT" }),
  actions.addChannel({ id: "huddle", name: "Huddle", kind: "VOICE" }),
  ...["owner", "vic", "wes", "zed"].map((id) =>
    actions.addMember({ id, name: id, joinedAt: JOINED }),
  ),
  actions.assignRole({ memberId: "owner", roleId: "admin" }),
  actions.setChannelPrivacy({ channelId: "ops", private: true }),
  actions.setChannelAccess({
    channelId: "ops",
    memberId: "vic",
    level: "READ",
  }),
  actions.setChannelAccess({
    channelId: "ops",
    memberId: "wes",
    level: "WRITE",
  }),
  actions.setChannelPrivacy({ channelId: "huddle", private: true }),
);
const channel = (id: string) => state.channels.find((c) => c.id === id);

describe("channel access", () => {
  it.each([
    ["owner", "ops", "ADMIN"],
    ["vic", "ops", "READ"],
    ["wes", "ops", "WRITE"],
    ["zed", "ops", "NONE"],
    ["zed", "general", "WRITE"],
    ["zed", "news", "READ"],
    ["owner", "news", "ADMIN"],
    ["stranger", "general", "NONE"],
    ["zed", "missing", "NONE"],
  ])("%s has %s on #%s → %s", (member, id, level) => {
    expect(channelLevel(state, member, channel(id))).toBe(level);
  });

  it("lets only writers post, and no one in voice", () => {
    expect(canPostIn(state, "wes", "ops")).toBe(true);
    expect(canPostIn(state, "vic", "ops")).toBe(false);
    expect(canPostIn(state, "zed", "ops")).toBe(false);
    expect(canPostIn(state, "zed", "news")).toBe(false);
    expect(canPostIn(state, "owner", "huddle")).toBe(false);
    expect(canPostIn(state, "zed", "missing")).toBe(false);
  });

  it("hides the private channels a member isn't on", () => {
    const hidden = (member: string) => {
      const visible = visibleChannelIds(state, member);
      return state.channels.map((c) => c.id).filter((id) => !visible.has(id));
    };
    expect(hidden("zed")).toEqual(["ops", "huddle"]);
    expect(hidden("vic")).toEqual(["huddle"]);
    expect(hidden("owner")).toEqual([]);
  });

  it("shows nobody a channel that was deleted", () => {
    const after = {
      ...state,
      channels: state.channels.filter((c) => c.id !== "ops"),
    };
    for (const member of ["owner", "wes", "zed"]) {
      expect(visibleChannelIds(after, member).has("ops")).toBe(false);
    }
  });

  it("gives the same answer in the app as in the API", () => {
    for (const member of ["owner", "vic", "wes", "zed", "stranger"]) {
      for (const c of state.channels) {
        expect(client.channelLevel(state, member, c)).toBe(
          channelLevel(state, member, c),
        );
        expect(client.canPostIn(state, member, c)).toBe(
          canPostIn(state, member, c.id),
        );
      }
      const visible = visibleChannelIds(state, member);
      expect(
        client.visibleChannels(state, member, true).map((c) => c.id),
      ).toEqual(
        state.channels.filter((c) => visible.has(c.id)).map((c) => c.id),
      );
    }
  });

  it("drops a removed member from every access list", () => {
    const after = reducer(
      reducer(
        utils.createDocument(),
        actions.addChannel({ id: "x", name: "x", kind: "TEXT" }),
      ),
      actions.addMember({ id: "vic", name: "vic", joinedAt: JOINED }),
    );
    const withAccess = [
      actions.setChannelPrivacy({ channelId: "x", private: true }),
      actions.setChannelAccess({
        channelId: "x",
        memberId: "vic",
        level: "WRITE",
      }),
      actions.removeMember({ id: "vic" }),
    ].reduce((d, a) => reducer(d, a), after);
    expect(withAccess.state.global.channels[0].access).toEqual([]);
  });
});

describe("bucket document permissions", () => {
  const ALICE = "0x" + "a".repeat(40);
  const BOB = "0x" + "b".repeat(40);
  const CAROL = "0x" + "c".repeat(40);
  // Alice reads, Bob writes, a guest is on the list too, Carol isn't on it.
  const chat = server(
    actions.addChannel({ id: "vault", name: "vault", kind: "TEXT" }),
    actions.addChannel({ id: "lobby", name: "lobby", kind: "TEXT" }),
    ...[ALICE, BOB, CAROL, "guest-1"].map((id) =>
      actions.addMember({ id, name: id.slice(0, 6), joinedAt: JOINED }),
    ),
    actions.setChannelPrivacy({ channelId: "vault", private: true }),
    actions.setChannelAccess({
      channelId: "vault",
      memberId: ALICE,
      level: "READ",
    }),
    actions.setChannelAccess({
      channelId: "vault",
      memberId: BOB,
      level: "WRITE",
    }),
    actions.setChannelAccess({
      channelId: "vault",
      memberId: "guest-1",
      level: "WRITE",
    }),
  );
  const vault = chat.channels.find((c) => c.id === "vault");
  const lobby = chat.channels.find((c) => c.id === "lobby");

  it("protects a private channel's bucket and lets in only its readers, read-only", () => {
    expect(planBucketAccess(chat, vault, [])).toEqual({
      protect: true,
      revoke: [],
      grant: [ALICE, BOB],
    });
  });

  it("revokes whoever left and keeps grants that are already right", () => {
    const plan = planBucketAccess(chat, vault, [
      { userAddress: ALICE, permission: "READ" },
      {
        userAddress: CAROL.toUpperCase().replace("0X", "0x"),
        permission: "READ",
      },
      { userAddress: BOB, permission: "WRITE" },
    ]);
    expect(plan.revoke).toEqual([CAROL.toUpperCase().replace("0X", "0x")]);
    // Bob's WRITE is downgraded: every message goes through the API.
    expect(plan.grant).toEqual([BOB]);
  });

  it("lifts a public channel's grants and its own protection", () => {
    expect(
      planBucketAccess(chat, lobby, [
        { userAddress: ALICE, permission: "READ" },
      ]),
    ).toEqual({ protect: false, revoke: [ALICE], grant: [] });
    expect(planBucketAccess(chat, undefined, [])).toEqual({
      protect: false,
      revoke: [],
      grant: [],
    });
  });
});

it("lets those mention everyone whose role says so, bots and webhooks aside", () => {
  const joinedAt = JOINED;
  const role = { color: "#fff", hoist: false };
  const chat = server(
    actions.addRole({
      ...{ ...role, id: "boss", name: "Boss" },
      permissions: ["ADMINISTRATOR"],
    }),
    actions.addRole({
      ...{ ...role, id: "mod", name: "Mod" },
      permissions: ["MENTION_EVERYONE"],
    }),
    actions.addMember({ id: "ann", name: "Ann", joinedAt, roleIds: ["boss"] }),
    actions.addMember({ id: "bob", name: "Bob", joinedAt, roleIds: ["mod"] }),
    actions.addMember({ id: "cleo", name: "Cleo", joinedAt }),
  );
  for (const tell of [mentionsAll(chat), client.mentionsAll(chat)]) {
    const ids = ["ann", "bob", "cleo", "gone", "webhook:1", "bot:1"];
    expect(ids.filter(tell)).toEqual(["ann", "bob", "webhook:1", "bot:1"]);
  }
});
