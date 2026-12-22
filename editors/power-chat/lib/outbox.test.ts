import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatApiError, type ChatMessage } from "./api.js";
import { createOutbox } from "./outbox.js";

let stored: Map<string, string>;
const storage = {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, value),
};
const message = (id: string, channelId = "c1") =>
  ({
    id,
    channelId,
    content: `text ${id}`,
    createdAt: new Date().toISOString(),
    attachments: [],
  }) as unknown as ChatMessage;
const offline = () => Promise.reject(new TypeError("Failed to fetch"));
const accepted = (m: ChatMessage) =>
  Promise.resolve({ ...m, bucketId: "stored" });

beforeEach(() => {
  stored = new Map();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

it("shows a message until it is delivered, then hands it over", async () => {
  const outbox = createOutbox(storage);
  const sent = vi.fn();
  outbox.connect("me", accepted, sent);
  outbox.add("me", message("a"));
  expect(outbox.list("me")[0]).toMatchObject({ id: "a", pending: true });
  await vi.advanceTimersByTimeAsync(0);
  expect(outbox.list("me")).toEqual([]);
  expect(sent).toHaveBeenCalledWith(
    expect.objectContaining({ id: "a", bucketId: "stored" }),
  );
});

it("sends what waited once the connection is back, in order", async () => {
  const outbox = createOutbox(storage);
  const post = vi.fn<(m: ChatMessage) => Promise<ChatMessage>>(offline);
  const line = outbox.connect("me", post, () => {});
  outbox.add("me", message("a"));
  outbox.add("me", message("b"));
  await vi.advanceTimersByTimeAsync(4_000);
  expect(outbox.list("me").map((m) => [m.id, m.waiting])).toEqual([
    ["a", true],
    ["b", false],
  ]);
  post.mockClear();
  post.mockImplementation(accepted);
  line.wake();
  await vi.advanceTimersByTimeAsync(0);
  expect(post.mock.calls.map(([m]) => m.id)).toEqual(["a", "b"]);
  expect(outbox.list("me")).toEqual([]);
});

it("keeps unsent messages through a reload, for their writer only", async () => {
  const before = createOutbox(storage);
  const line = before.connect("me", offline, () => {});
  before.add("me", message("a"));
  await vi.advanceTimersByTimeAsync(0);
  line.stop();

  const after = createOutbox(storage);
  expect(after.list("me").map((m) => m.id)).toEqual(["a"]);
  expect(after.list("someone else")).toEqual([]);
  const post = vi.fn(accepted);
  after.connect("me", post, () => {});
  await vi.advanceTimersByTimeAsync(0);
  expect(post).toHaveBeenCalledTimes(1);
  expect(after.list("me")).toEqual([]);
});

it("keeps a refused message with the reason, to try again or discard", async () => {
  const outbox = createOutbox(storage);
  const post = vi.fn((m: ChatMessage) =>
    m.id === "bad"
      ? Promise.reject(new ChatApiError("You can't post here", "FORBIDDEN"))
      : accepted(m),
  );
  outbox.connect("me", post, () => {});
  outbox.add("me", message("bad"));
  outbox.add("me", message("good"));
  await vi.advanceTimersByTimeAsync(10_000);
  // It doesn't hold up the ones after it.
  expect(outbox.list("me")).toEqual([
    expect.objectContaining({
      id: "bad",
      failed: true,
      reason: "You can't post here",
    }),
  ]);
  post.mockImplementation(accepted);
  outbox.retry("me", "bad");
  await vi.advanceTimersByTimeAsync(0);
  expect(outbox.list("me")).toEqual([]);

  post.mockImplementation(offline);
  outbox.add("me", message("never mind"));
  await vi.advanceTimersByTimeAsync(0);
  outbox.discard("me", "never mind");
  post.mockClear();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(outbox.list("me")).toEqual([]);
  expect(post).not.toHaveBeenCalled();
});

it("forgets messages nobody sent for a week", () => {
  createOutbox(storage).add("me", message("old"));
  vi.setSystemTime(Date.now() + 8 * 24 * 60 * 60 * 1000);
  expect(createOutbox(storage).list("me")).toEqual([]);
});
