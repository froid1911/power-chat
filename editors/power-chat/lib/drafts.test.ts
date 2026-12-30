import { expect, it } from "vitest";
import type { ChatMessage } from "./api.js";
import { createDrafts, drafts, replies, takesText } from "./drafts.js";

it("keeps what was typed, by chat and through a reload", () => {
  const stored = new Map<string, string>();
  const storage = () => ({
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  });
  const before = createDrafts(storage);
  before.set("general", "I was about to");
  before.set("random", "nothing");
  before.set("random", "");
  const after = createDrafts(storage);
  expect(after.get("general")).toBe("I was about to");
  expect(after.get("random")).toBe("");
});

it("works without the browser's storage", () => {
  const drafts = createDrafts(() => {
    throw new Error("off");
  });
  drafts.set("general", "still here");
  expect(drafts.get("general")).toBe("still here");
});

it("keeps what a draft answers, by chat, as long as there is a draft", () => {
  const asked = { id: "m1", authorId: "ann" } as ChatMessage;
  drafts.set("general", "Yes, at noon");
  replies.set("general", asked);
  expect(replies.get("general")).toBe(asked);
  expect(replies.get("random")).toBeNull();
  // What is begun later is no answer to it.
  drafts.set("general", "");
  expect(replies.get("general")).toBeNull();
  drafts.set("general", "Something else");
  replies.set("general", null);
  expect(replies.get("general")).toBeNull();
});

it("knows which chats still take what was written there", () => {
  const here = {
    channelKey: (id: string) => `http://x|server|ann|${id}`,
    talkKey: (id: string) => `http://x|${id}|ann|${id}`,
    channels: ["general"],
    talks: ["bob"],
  };
  expect(takesText("http://x|server|ann|general", here)).toBe(true);
  expect(takesText("http://x|server|ann|deleted", here)).toBe(false);
  expect(takesText("http://x|bob|ann|bob", here)).toBe(true);
  expect(takesText("http://x|left|ann|left", here)).toBe(false);
  // Not all conversations are listed yet.
  const early = { ...here, talks: null };
  expect(takesText("http://x|left|ann|left", early)).toBe(true);
  // A channel of another chat, of which this one knows nothing.
  expect(takesText("http://x|other|ann|deleted", here)).toBe(true);
});
