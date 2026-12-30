import { expect, it } from "vitest";
import type { ChatEvent, ChatMessage } from "./api.js";
import { createPages } from "./pages.js";

const message = (id: string, content = id) => ({ id, content }) as ChatMessage;
const event = (kind: string, m: ChatMessage) =>
  ({ kind, message: m }) as ChatEvent;
const texts = (page?: { messages: ChatMessage[] }) =>
  page?.messages.map((m) => m.content);

it("keeps the last channels, and only their latest messages", () => {
  const pages = createPages(2, 2);
  const page = {
    messages: ["1", "2", "3"].map((id) => message(id)),
    hasMore: false,
    total: 3,
  };
  pages.keep("a", page);
  pages.keep("b", page);
  pages.keep("a", page);
  pages.keep("c", page);
  expect(pages.get("b")).toBeUndefined();
  expect(texts(pages.get("a"))).toEqual(["2", "3"]);
  expect(pages.get("a")?.hasMore).toBe(true);
  pages.drop("a");
  expect(pages.get("a")).toBeUndefined();
});

it("takes in what happens meanwhile", () => {
  const pages = createPages(2, 3);
  pages.keep("a", { messages: [message("1")], hasMore: false, total: 1 });
  pages.hear("a", event("MESSAGE_CREATED", message("2")));
  pages.hear("a", event("MESSAGE_UPDATED", message("1", "edited")));
  // Of an older message, which isn't here.
  pages.hear("a", event("MESSAGE_UPDATED", message("0", "edited")));
  pages.hear("b", event("MESSAGE_CREATED", message("9")));
  expect(texts(pages.get("a"))).toEqual(["edited", "2"]);
  expect(pages.get("a")?.total).toBe(2);
  expect(pages.get("b")).toBeUndefined();
});

it("knows from where on it may lack something, also when more comes", () => {
  const pages = createPages(2, 3);
  const at = (id: string) => ({ id, createdAt: id }) as ChatMessage;
  const page = { messages: [at("1")], hasMore: false, total: 1 };
  pages.keep("a", page);
  pages.keep("b", page);
  pages.missed((key) => key === "a");
  pages.hear("a", event("MESSAGE_CREATED", at("3")));
  pages.missed((key) => key === "a");
  expect(pages.get("a")?.missedAfter).toBe("1");
  expect(pages.get("b")?.missedAfter).toBeUndefined();
  pages.keep("a", page);
  expect(pages.get("a")?.missedAfter).toBeUndefined();
});
