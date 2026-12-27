import type { Context } from "@powerhousedao/reactor-api";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { describe, expect, it, vi } from "vitest";
import { ChatServer } from "../../document-models/chat-server/index.js";
import { publish, subscribe } from "./bus.js";
import { PowerChatApiSubgraph } from "./stand-in-api.js";
import {
  addBan,
  administrators,
  allowGuests,
  type Ban,
  bansOf,
  Door,
  everyBan,
  guestsAllowed,
  guestsManage,
  liftBan,
  MODERATION_NAMESPACE,
  type ModerationDB,
  outranks,
  refusalFor,
  setUpModeration,
} from "./moderation.js";
import type { ServerState } from "./permissions.js";

const { actions, reducer, utils } = ChatServer;
const wallet = (digit: string) => "0x" + digit.repeat(40);
const [ANN, BOB, CLEO, DAN] = ["a", "b", "c", "d"].map(wallet);

// Ann is the administrator, Bob manages the server and its roles.
const base = [
  actions.addRole({
    id: "admin",
    name: "Admin",
    color: "#fff",
    permissions: ["ADMINISTRATOR"],
    hoist: true,
  }),
  actions.addRole({
    id: "mod",
    name: "Mod",
    color: "#fff",
    permissions: ["MANAGE_SERVER", "MANAGE_ROLES"],
    hoist: true,
  }),
  ...[ANN, BOB, CLEO].map((id) =>
    actions.addMember({ id, name: id, joinedAt: "2026-12-22T10:00:00.000Z" }),
  ),
  actions.assignRole({ memberId: ANN, roleId: "admin" }),
  actions.assignRole({ memberId: BOB, roleId: "mod" }),
  // Cleo manages one channel, and not the other.
  ...["mine", "victim"].map((id) =>
    actions.addChannel({ id, name: id, kind: "TEXT" }),
  ),
  actions.setChannelPrivacy({ channelId: "mine", private: true }),
  actions.setChannelAccess({
    channelId: "mine",
    memberId: CLEO,
    level: "ADMIN",
  }),
].reduce((doc, action) => {
  const next = reducer(doc, action);
  expect(next.operations.global.at(-1)?.error).toBeUndefined();
  return next;
}, utils.createDocument());
const state: ServerState = base.state.global;

async function tables() {
  const db =
    await createTestRelationalDb().createNamespace<ModerationDB>(
      MODERATION_NAMESPACE,
    );
  await setUpModeration(db);
  return db;
}
const ban = (userId: string, more: Partial<Ban> = {}): Ban => ({
  userId,
  userName: "Someone",
  reason: null,
  bannedBy: ANN,
  bannedAt: "2026-12-22T10:00:00.000Z",
  driveLevel: null,
  member: null,
  ...more,
});

describe("what is kept", () => {
  it("is a ban per server, until it is lifted", async () => {
    const db = await tables();
    await addBan(db, "s1", ban(BOB));
    await addBan(db, "s1", ban(BOB, { reason: "spam" }));
    expect(await bansOf(db, "s1")).toEqual([
      ban(BOB, { reason: "spam", old: false }),
    ]);
    expect(await bansOf(db, "s2")).toEqual([]);
    await liftBan(db, "s1", BOB);
    expect(await bansOf(db, "s1")).toEqual([]);
  });
  it("tells a ban from before 1.17.0 apart, which kept nothing", async () => {
    const db = await tables();
    await addBan(db, "s1", ban(BOB));
    await addBan(db, "s1", ban(CLEO, { old: true }));
    const at = ban(BOB).bannedAt;
    expect(await everyBan(db)).toEqual([
      { serverId: "s1", userId: BOB, at, old: false },
      { serverId: "s1", userId: CLEO, at, old: true },
    ]);
  });
  it("lets guests in unless a server says otherwise", async () => {
    const db = await tables();
    expect(await guestsAllowed(db, "s1")).toBe(true);
    await allowGuests(db, "s1", false);
    await allowGuests(db, "s1", false);
    expect(await guestsAllowed(db, "s1")).toBe(false);
    expect(await guestsAllowed(db, "s2")).toBe(true);
    await allowGuests(db, "s1", true);
    expect(await guestsAllowed(db, "s1")).toBe(true);
  });
});

describe("at the door", () => {
  const rules = { banned: new Set([BOB, "guest-1"]), guests: true };
  const closed = { ...rules, guests: false };
  it("banned people are refused, however their address is spelled", () => {
    const spelled = BOB.toUpperCase().replace("0X", "0x");
    expect(refusalFor(rules, { address: spelled }, true)).toBe("BANNED");
    expect(refusalFor(rules, { address: CLEO }, true)).toBeNull();
    expect(
      refusalFor(rules, { address: undefined, claimed: "guest-1" }, true),
    ).toBe("BANNED");
  });
  it("guests are refused where none are wanted, signed-in people aren't", () => {
    const guest = { address: undefined, claimed: "guest-2" };
    expect(refusalFor(rules, guest, true)).toBeNull();
    expect(refusalFor(closed, guest, true)).toBe("MEMBERS_ONLY");
    expect(refusalFor(closed, { address: CLEO }, true)).toBeNull();
    // An open Switchboard can't tell who is signed in.
    expect(refusalFor(closed, guest, false)).toBeNull();
  });
  it("rules are remembered for a moment, a failure isn't", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const load = vi.fn(async () => rules);
    load.mockRejectedValueOnce(new Error("database away"));
    const door = new Door(load, 1000);
    await expect(door.rules("s", 0)).rejects.toThrow("Try again");
    expect(await door.rules("s", 1)).toBe(rules);
    await door.rules("s", 900);
    expect(load).toHaveBeenCalledTimes(2);
    door.forget("s");
    await door.rules("s", 901);
    await door.rules("s", 2000);
    expect(load).toHaveBeenCalledTimes(4);
  });
});

describe("acting on others", () => {
  it("takes at least their permissions", () => {
    expect(outranks(state, ANN, BOB)).toBe(true);
    expect(outranks(state, BOB, ANN)).toBe(false);
    expect(outranks(state, BOB, CLEO)).toBe(true);
    expect(outranks(state, CLEO, BOB)).toBe(false);
  });
  it("on a guest's word only where every administrator is a guest", () => {
    expect(administrators(state)).toEqual([ANN]);
    expect(guestsManage(state)).toBe(false);
    const members = state.members.map((m) =>
      m.id === ANN ? { ...m, id: "guest-1" } : m,
    );
    expect(guestsManage({ ...state, members })).toBe(true);
  });
});

describe("the API", () => {
  const setUp = async () => {
    const db = await tables();
    const api = Object.create(
      PowerChatApiSubgraph.prototype,
    ) as PowerChatApiSubgraph;
    // Keeps the server as the reactor would: a refused action changes nothing,
    // and the ones after it still count.
    let document = base;
    let drive = true;
    const execute = vi.fn(
      async (
        _id: string,
        _branch: string,
        list: Parameters<typeof reducer>[1][],
      ) => {
        document = list.reduce((doc, action) => reducer(doc, action), document);
        return { readable: Promise.resolve({ job: {} }) };
      },
    );
    Object.defineProperties(api, {
      authorizationService: {
        value: {
          config: { policy: "DOCUMENT_PERMISSIONS" },
          canRead: async () => drive,
        },
      },
      moderation: { value: async () => db },
      door: {
        value: new Door(async (id) => ({
          banned: new Set((await bansOf(db, id)).map((b) => b.userId)),
          guests: await guestsAllowed(db, id),
        })),
      },
      serverDriveId: { value: async () => "drive" },
      isConversation: { value: async () => false },
      assertCanRead: { value: async () => undefined },
      loadServer: {
        value: async () => ({
          id: "s",
          state: document.state.global,
          version: 2,
          document,
        }),
      },
      clientsOf: { value: () => ({ read: {} }) },
      mirrorChannel: { value: async () => undefined },
      checkVoice: { value: async () => undefined },
    });
    const as = (address?: string) =>
      ({
        user: address ? { address } : undefined,
        clients: { read: {}, write: { execute } },
      }) as unknown as Context;
    return {
      api,
      db,
      as,
      execute,
      now: () => document.state.global,
      loseDrive: () => (drive = false),
    };
  };

  it("lets nobody banned use the chat, by any of its calls", async () => {
    const { api, db, as } = await setUp();
    await api.assertCanUseServer("s", as(CLEO));
    await addBan(db, "s", ban(CLEO));
    api.door.forget("s");
    await expect(api.assertCanUseServer("s", as(CLEO))).rejects.toThrow(
      /banned/,
    );
    await api.assertCanUseServer("s", as(DAN));
  });
  it("shows moderation to managers only", async () => {
    const { api, as } = await setUp();
    expect((await api.moderator(as(BOB), "s", "whoever")).actor).toBe(BOB);
    await expect(api.moderator(as(CLEO), "s", BOB)).rejects.toThrow(
      /MANAGE_SERVER/,
    );
    await expect(api.moderator(as(), "s", BOB)).rejects.toThrow();
  });
  it.each([
    ["removes an admin", { type: "REMOVE_MEMBER", input: { id: ANN } }],
    ["renames an admin", { type: "UPDATE_MEMBER", input: { id: ANN } }],
    [
      "makes themselves an admin",
      { type: "ASSIGN_ROLE", input: { memberId: BOB, roleId: "admin" } },
    ],
  ])("no manager %s", async (_what, action) => {
    const { api, as, execute } = await setUp();
    await expect(
      api.applyManage(as(BOB).clients, "s", BOB, [action]),
    ).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
  });
  it("keeps the last administrator, also from their own hand", async () => {
    const { api, as, execute } = await setUp();
    await expect(
      api.applyManage(as(ANN).clients, "s", ANN, [
        { type: "REMOVE_MEMBER", input: { id: ANN } },
      ]),
    ).rejects.toThrow(/stay an administrator/);
    expect(execute).not.toHaveBeenCalled();
  });
  it("lets a channel's admin at that channel only, whatever else they send", async () => {
    const { api, as, now } = await setUp();
    const by = (type: string, input: Record<string, unknown>) =>
      api.applyManage(as(CLEO).clients, "s", CLEO, [{ type, input }]);
    await expect(
      by("REMOVE_CHANNEL", { id: "victim", channelId: "mine" }),
    ).rejects.toThrow(/manage this channel/);
    await expect(
      by("SET_CHANNEL_PRIVACY", {
        channelId: "victim",
        id: "mine",
        private: true,
      }),
    ).rejects.toThrow(/manage this channel/);
    await by("UPDATE_CHANNEL", { id: "mine", name: "ours" });
    expect(now().channels.map((c) => c.name)).toEqual(["ours", "victim"]);
  });
  it("takes all of a batch or nothing", async () => {
    const { api, as, now, execute } = await setUp();
    // The first is refused by the model; alone, the second leaves no admin.
    await expect(
      api.applyManage(as(ANN).clients, "s", ANN, [
        {
          type: "UPDATE_ROLE",
          input: { id: "everyone", name: " ", permissions: ["ADMINISTRATOR"] },
        },
        { type: "REMOVE_MEMBER", input: { id: ANN } },
      ]),
    ).rejects.toThrow(/needs a name/);
    expect(execute).not.toHaveBeenCalled();
    // Handing over in one go is fine.
    await api.applyManage(as(ANN).clients, "s", ANN, [
      { type: "ASSIGN_ROLE", input: { memberId: CLEO, roleId: "admin" } },
      { type: "REMOVE_MEMBER", input: { id: ANN } },
    ]);
    expect(administrators(now())).toEqual([CLEO]);
  });
  it("leaves one of two administrators who ban each other", async () => {
    const { api, as, now, db } = await setUp();
    await api.applyManage(as(ANN).clients, "s", ANN, [
      { type: "ASSIGN_ROLE", input: { memberId: BOB, roleId: "admin" } },
    ]);
    const results = await Promise.allSettled([
      api.ban(as(ANN).clients, "s", ANN, BOB, ""),
      api.ban(as(BOB).clients, "s", BOB, ANN, ""),
    ]);
    expect(results.map((x) => x.status)).toEqual(["fulfilled", "rejected"]);
    expect(administrators(now())).toEqual([ANN]);
    expect((await bansOf(db, "s")).map((b) => b.userId)).toEqual([BOB]);
  });
  it("stops the live events of someone who lost the drive", async () => {
    const { api, loseDrive } = await setUp();
    const event = { kind: "TYPING", serverId: "s", at: "" } as const;
    loseDrive();
    expect(await api.eventFilter("s", CLEO)(event)).toBeNull();
  });
  it("sends nothing of a channel that isn't there", async () => {
    const { api } = await setUp();
    const event = { kind: "TYPING", serverId: "s", at: "" } as const;
    const filter = api.eventFilter("s", CLEO);
    expect(await filter(event)).toEqual(event);
    expect(await filter({ ...event, channelId: "deleted" })).toBeNull();
  });
  it("tells of what someone read or uses only that person", async () => {
    const { api } = await setUp();
    const event = {
      kind: "READ",
      serverId: "s",
      channelId: "general",
      at: "now",
      only: CLEO,
    } as const;
    // Nobody else's window even wakes up for it.
    const bobs = subscribe(null, BOB);
    const cleos = subscribe(null, CLEO);
    publish(event);
    publish({ kind: "TYPING", serverId: "s", at: "later" });
    expect((await bobs.next()).value).toMatchObject({ kind: "TYPING" });
    expect((await cleos.next()).value).toEqual(event);
    await Promise.all([bobs.return?.(), cleos.return?.()]);
    expect(await api.eventFilter("s", CLEO)(event)).toBeNull();
    expect(await api.ownEvents(BOB)(event)).toBeNull();
    expect(await api.ownEvents(CLEO)(event)).toEqual({
      kind: "READ",
      serverId: "s",
      channelId: "general",
      at: "now",
    });
  });
  it("sends a banned person's open window nothing more", async () => {
    const { api, db } = await setUp();
    const event = { kind: "TYPING", serverId: "s", at: "" } as const;
    expect(await api.eventFilter("s", CLEO)(event)).toEqual(event);
    await addBan(db, "s", ban(CLEO));
    api.door.forget("s");
    const filter = api.eventFilter("s", CLEO);
    expect(await filter(event)).toBeNull();
    // Only that something changed, so that the app asks and learns why.
    expect(await filter({ ...event, kind: "SERVER_UPDATED" })).not.toBeNull();
  });
});
