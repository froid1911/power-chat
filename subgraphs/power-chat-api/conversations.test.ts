import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  asServer,
  blocksOf,
  callChannelOf,
  closeConversation,
  closedBy,
  directPair,
  keepDirectPair,
  openConversation,
  openedBy,
  CONVERSATIONS_NAMESPACE,
  type ConversationState,
  isListed,
  type PersonalDB,
  setBlocked,
  setUpPersonal,
} from "./conversations.js";
import {
  can,
  canPostIn,
  channelLevel,
  visibleChannelIds,
} from "./permissions.js";
import { voiceRight } from "./voice.js";

const joinedAt = "2026-12-22T10:00:00.000Z";
const conversation: ConversationState = {
  kind: "GROUP",
  name: null,
  createdBy: "ann",
  participants: ["ann", "bob", "cleo"].map((id) => ({
    id,
    name: id,
    avatarColor: null,
    joinedAt,
  })),
};

describe("a conversation, read as a server", () => {
  const state = asServer("c1", conversation);
  it("lets those in it write and talk", () => {
    expect(canPostIn(state, "bob", "c1")).toBe(true);
    expect(voiceRight(state, "bob", callChannelOf("c1"))).toBe("TALK");
  });
  it("lets those in it mention everyone", () => {
    expect(can(state, "bob", "MENTION_EVERYONE")).toBe(true);
    expect(can(state, "eve", "MENTION_EVERYONE")).toBe(false);
  });
  it("shows nobody else anything", () => {
    expect([...visibleChannelIds(state, "eve")]).toEqual([]);
    expect([...visibleChannelIds(state, "bob")]).toEqual(["c1", "c1:call"]);
    expect(voiceRight(state, "eve", callChannelOf("c1"))).toBe("NONE");
  });
  it("gives nobody a say over the others, its starter included", () => {
    for (const id of ["ann", "bob", "eve"]) {
      for (const permission of [
        "ADMINISTRATOR",
        "MANAGE_SERVER",
        "MANAGE_CHANNELS",
        "MANAGE_ROLES",
        "MANAGE_MESSAGES",
      ] as const) {
        expect(can(state, id, permission)).toBe(false);
      }
      expect(channelLevel(state, id, state.channels[0])).not.toBe("ADMIN");
    }
  });
});

describe("what is personal", () => {
  const setUp = async () => {
    const db = await createTestRelationalDb().createNamespace<PersonalDB>(
      CONVERSATIONS_NAMESPACE,
    );
    await setUpPersonal(db);
    return db;
  };
  it("is whom one blocked, told apart from who blocked one", async () => {
    const db = await setUp();
    await setBlocked(db, "ann", "bob", true, joinedAt);
    await setBlocked(db, "ann", "bob", true, joinedAt);
    expect((await blocksOf(db, "ann")).byThem).toEqual(new Set(["bob"]));
    expect((await blocksOf(db, "bob")).ofThem).toEqual(new Set(["ann"]));
    expect((await blocksOf(db, "bob")).byThem.size).toBe(0);
    await setBlocked(db, "ann", "bob", false, joinedAt);
    expect((await blocksOf(db, "bob")).ofThem.size).toBe(0);
  });
  it("is what one closed, until it is opened again", async () => {
    const db = await setUp();
    await closeConversation(db, "ann", "c1", joinedAt);
    expect((await closedBy(db, "ann")).get("c1")).toBe(joinedAt);
    expect((await closedBy(db, "bob")).size).toBe(0);
    await openConversation(db, "ann", "c1");
    await openConversation(db, "ann", "c1");
    expect((await closedBy(db, "ann")).size).toBe(0);
    expect(await openedBy(db, "ann")).toEqual(new Set(["c1"]));
    await closeConversation(db, "ann", "c1", joinedAt);
    expect((await openedBy(db, "ann")).size).toBe(0);
  });
  it("keeps the first conversation of two people", async () => {
    const db = await setUp();
    expect(await directPair(db, "ann bob")).toBeNull();
    await keepDirectPair(db, "ann bob", "c1");
    await keepDirectPair(db, "ann bob", "c2");
    expect(await directPair(db, "ann bob")).toBe("c1");
    // Deleted meanwhile: the next one takes its place, and only its place.
    await keepDirectPair(db, "ann bob", "c3", "c1");
    await keepDirectPair(db, "ann bob", "c4", "c1");
    expect(await directPair(db, "ann bob")).toBe("c3");
  });
});

describe("whose list a conversation is on", () => {
  const at = (hour: number) => `2026-12-22T${hour}:00:00.000Z`;
  const direct = { kind: "DIRECT", lastMessageAt: null } as const;
  const written = { ...direct, lastMessageAt: at(11) };
  it("is only that of who opened it, before anyone wrote", () => {
    expect(isListed(direct, true, undefined)).toBe(true);
    expect(isListed(direct, false, undefined)).toBe(false);
    expect(isListed({ ...direct, kind: "GROUP" }, false, undefined)).toBe(true);
    expect(isListed(written, false, undefined)).toBe(true);
  });
  it("is nobody's who closed it, until the next message", () => {
    expect(isListed(written, false, at(12))).toBe(false);
    expect(isListed(written, false, at(10))).toBe(true);
  });
});

/**
 * The calls that also take a conversation. Whoever adds one here has checked
 * that nothing in it goes by a server's roles or drive.
 */
const TAKE_CONVERSATIONS = [
  "powerChatAnswer",
  "powerChatAround",
  "powerChatBotJobs",
  "powerChatBotTasks",
  "powerChatBotWork",
  "powerChatCallReact",
  "powerChatCloseConversation",
  "powerChatDelete",
  "powerChatEdit",
  "powerChatEvents",
  "powerChatGifs",
  "powerChatHeartbeat",
  "powerChatJoinVoice",
  "powerChatMarkRead",
  "powerChatMessages",
  "powerChatMute",
  "powerChatPin",
  "powerChatPins",
  "powerChatPost",
  "powerChatPresence",
  "powerChatProfiles",
  "powerChatPushLevel",
  "powerChatPushSettings",
  "powerChatReact",
  "powerChatRing",
  "powerChatSearch",
  "powerChatStats",
  "powerChatStopBot",
  "powerChatTyping",
  "powerChatUnread",
];

it("is taken by the calls that say so, and by no other", () => {
  const folder = new URL("./", import.meta.url);
  const sources = readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((path) => /(?<!\.test)\.ts$/.test(path))
    .map((path) => readFileSync(new URL(path, folder), "utf8"));
  // What a call leaves to a method of the same arguments is part of the call.
  const left = (text: string) =>
    [...text.matchAll(/subgraph(?:\.\w+)?\.(\w+)\(request, args\)/g)]
      .flatMap(([, method]) =>
        sources.map((source) =>
          new RegExp(`\\n  (?:async )?${method}\\([\\s\\S]*?\\n  }\\n`).exec(
            source,
          ),
        ),
      )
      .join("");
  const calls = sources.flatMap((source) =>
    source
      .split(/schema\.(?:query|mutation|subscription)\(/)
      .slice(1)
      .map((text) => ({
        name: /^\s*"(\w+)"/.exec(text)?.[1] ?? "",
        any: (text + left(text)).includes('"ANY"'),
      })),
  );
  expect(calls.length).toBeGreaterThan(35);
  expect(
    calls
      .filter((call) => call.any)
      .map((call) => call.name)
      .sort(),
  ).toEqual(TAKE_CONVERSATIONS);
});
