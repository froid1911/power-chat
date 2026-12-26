/** The app is often newer than the Switchboard it talks to. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatApi } from "./api.js";

vi.mock("@powerhousedao/reactor-browser", () => ({
  ambientRenownTokenProvider: () => Promise.resolve("token"),
}));

const api = new ChatApi("https://sb.example/graphql", "0xme");
const settings = {
  publicKey: "key-1",
  level: "MENTIONS",
  mutedUntil: null,
  mutedChannels: [],
};
let asked: string[] = [];
/** Answers as Switchboard does where it doesn't know a field. */
const serve = (unknown: string | null, data: object) => {
  asked = [];
  vi.stubGlobal("fetch", (_url: string, init: { body: string }) => {
    const { query } = JSON.parse(init.body) as { query: string };
    asked.push(query);
    const refused = unknown !== null && query.includes(unknown);
    const message = `Cannot query field "${unknown}" on type "Some".`;
    return Promise.resolve(
      Response.json(refused ? { errors: [{ message }] } : { data }),
    );
  });
};
beforeEach(() => serve(null, {}));
afterEach(() => vi.unstubAllGlobals());

it("doesn't know whether someone chose what to hear of: they aren't asked", async () => {
  const known = { ...settings, chosen: true };
  serve("chosen", { powerChatPushSettings: settings });
  expect(await api.pushSettings("s1")).toEqual(known);
  serve("chosen", { powerChatPushLevel: settings });
  expect(await api.pushLevel("s1", "MENTIONS")).toEqual(known);
  serve("chosen", { powerChatMute: settings });
  expect(await api.mute("s1", null, 60)).toEqual(known);
  expect(asked).toHaveLength(2);
  // A newer one is asked once, and believed.
  serve(null, { powerChatPushSettings: { ...settings, chosen: false } });
  expect((await api.pushSettings("s1")).chosen).toBe(false);
  expect(asked).toHaveLength(1);
});

it("can't send a test, which is said in words", async () => {
  serve("powerChatPushTest", {});
  await expect(api.pushTest("s1", "https://push.example/1")).rejects.toThrow(
    /^This Switchboard can't send a test yet/,
  );
});

it("has no conversations, so nobody waits for them", async () => {
  serve("powerChatConversations", {});
  expect(await api.talks()).toEqual([]);
});

it("runs no web page, which is no reason to do without files", async () => {
  const path = "/api/power-chat/run";
  serve("runPath", { powerChatFeatures: { filesPath: "/files" } });
  expect(await api.runUrl()).toBeNull();
  expect((await api.features()).filesPath).toBe("/files");
  // A newer one says where, and isn't told who is looking.
  serve(null, { powerChatFeatures: { runPath: path } });
  expect(await api.runUrl()).toBe(`https://sb.example${path}`);
});

it("has no webhooks, and tells the rest of what it offers", async () => {
  serve("webhooks", { powerChatFeatures: { filesPath: "/files" } });
  const features = await api.features();
  expect(features.filesPath).toBe("/files");
  expect(features.webhooks).toBeUndefined();
  expect(asked).toHaveLength(2);
  // Updated since: it is asked again, not remembered as an old one.
  serve(null, { powerChatFeatures: { filesPath: "/files", webhooks: true } });
  expect((await api.features()).webhooks).toBe(true);
  expect(asked).toHaveLength(1);
});

it("says any other error as it is", async () => {
  vi.stubGlobal("fetch", () =>
    Promise.resolve(Response.json({ errors: [{ message: "Sign in" }] })),
  );
  await expect(api.pushSettings("s1")).rejects.toThrow("Sign in");
  await expect(api.pushTest("s1", "e")).rejects.toThrow("Sign in");
  await expect(api.talks()).rejects.toThrow("Sign in");
});
