import { expect, it } from "vitest";
import type { ChatMessage } from "./api.js";
import { createDrafts, drafts, replies } from "./drafts.js";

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
