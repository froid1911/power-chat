import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  asServer,
  blocksOf,
  callChannelOf,
  closeConversation,
  closedBy,
  CONVERSATIONS_NAMESPACE,
  type ConversationState,
  isListed,
  type Listed,
  type PersonalDB,
  setBlocked,
  setUpPersonal,
} from "./conversations.js";
import {
  can,
  canPostIn,
  channelLevel,
  hiddenChannelIds,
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
  it("shows nobody else anything", () => {
    expect(hiddenChannelIds(state, "eve")).toEqual(["c1", "c1:call"]);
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
    await closeConversation(db, "ann", "c1", null);
    expect((await closedBy(db, "ann")).size).toBe(0);
  });
});

describe("whose list a conversation is on", () => {
  const listed: Listed = {
    id: "c1",
    kind: "DIRECT",
    name: null,
    createdBy: "ann",
    createdAt: joinedAt,
    lastMessageAt: null,
    participants: [],
  };
  const written = { ...listed, lastMessageAt: "2026-12-22T11:00:00.000Z" };
  it("is its starter's only, before anyone wrote", () => {
    expect(isListed(listed, "ann", undefined)).toBe(true);
    expect(isListed(listed, "bob", undefined)).toBe(false);
    expect(isListed({ ...listed, kind: "GROUP" }, "bob", undefined)).toBe(true);
    expect(isListed(written, "bob", undefined)).toBe(true);
  });
  it("is nobody's who closed it, until the next message", () => {
    expect(isListed(written, "bob", "2026-12-22T12:00:00.000Z")).toBe(false);
    expect(isListed(written, "bob", "2026-12-22T10:30:00.000Z")).toBe(true);
  });
});

/**
 * The calls that also take a conversation. Whoever adds one here has checked
 * that nothing in it goes by a server's roles or drive.
 */
const TAKE_CONVERSATIONS = [
  "powerChatAround",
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
  "powerChatPost",
  "powerChatPresence",
  "powerChatPushLevel",
  "powerChatPushSettings",
  "powerChatReact",
  "powerChatSearch",
  "powerChatStats",
  "powerChatTyping",
  "powerChatUnread",
];

it("is taken by the calls that say so, and by no other", () => {
  const source = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const calls = source
    .split(/schema\.(?:query|mutation|subscription)\(/)
    .slice(1)
    .map((text) => ({
      name: /^\s*"(\w+)"/.exec(text)?.[1] ?? "",
      any: text.includes('"ANY"'),
    }));
  expect(calls.length).toBeGreaterThan(35);
  expect(
    calls
      .filter((call) => call.any)
      .map((call) => call.name)
      .sort(),
  ).toEqual(TAKE_CONVERSATIONS);
});
