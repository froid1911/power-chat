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
      ? Promise.reject(new ChatApiError("You can't post here.", "FORBIDDEN"))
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
      reason: "You can't post here.",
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

it("sends what was written in any chat, whichever is open", async () => {
  const outbox = createOutbox(storage);
  outbox.add("here|talk|me", message("waiting"));
  const sent: string[] = [];
  const stop = outbox.connectAll(
    (writer) => writer.endsWith("|me"),
    accepted,
    (writer, m) => sent.push(`${writer} ${m.id}`),
  );
  outbox.add("here|server|me", message("new"));
  outbox.add("here|server|you", message("yours"));
  await vi.advanceTimersByTimeAsync(0);
  expect(sent).toEqual(["here|talk|me waiting", "here|server|me new"]);
  expect(outbox.list("here|server|you")).toHaveLength(1);
  stop();
  outbox.add("here|server|me", message("later"));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(sent).toHaveLength(2);
});

it("stops trying a message that was discarded while it was being sent", async () => {
  const outbox = createOutbox(storage);
  let fail = () => {};
  const post = vi.fn(
    () =>
      new Promise<ChatMessage>((_, reject) => {
        fail = () => reject(new TypeError("Failed to fetch"));
      }),
  );
  outbox.connect("me", post, () => {});
  outbox.add("me", message("a"));
  outbox.discard("me", "a");
  fail();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(post).toHaveBeenCalledTimes(1);
});

it("is shared by two tabs, and neither loses what the other wrote", async () => {
  const one = createOutbox(storage);
  const two = createOutbox(storage);
  const postOne = vi.fn<(m: ChatMessage) => Promise<ChatMessage>>(offline);
  const postTwo = vi.fn<(m: ChatMessage) => Promise<ChatMessage>>(offline);
  const line = one.connect("me", postOne, () => {});
  two.connect("me", postTwo, () => {});
  one.add("me", message("from one"));
  two.add("me", message("from two"));
  one.sync();
  expect(createOutbox(storage).list("me")).toHaveLength(2);
  expect(one.list("me").map((m) => m.id)).toEqual(["from one", "from two"]);
  await vi.advanceTimersByTimeAsync(5_000);
  // Each sends its own.
  expect(postTwo.mock.calls.every(([m]) => m.id === "from two")).toBe(true);

  // The first tab closes; the second takes over what it left.
  line.stop();
  postTwo.mockImplementation(accepted);
  two.wake();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(createOutbox(storage).list("me")).toEqual([]);
  one.sync();
  expect(one.list("me")).toEqual([]);
});

it("works without the browser's storage", async () => {
  const outbox = createOutbox({
    getItem: () => null,
    setItem: () => {
      throw new Error("full");
    },
  });
  outbox.add("me", message("a"));
  outbox.add("me", message("b"));
  expect(outbox.list("me").map((m) => m.id)).toEqual(["a", "b"]);
  const post = vi.fn(accepted);
  outbox.connect("me", post, () => {});
  await vi.advanceTimersByTimeAsync(0);
  expect(post).toHaveBeenCalledTimes(2);
  expect(outbox.list("me")).toEqual([]);
});

it("keeps what another tab wrote after the storage was full for a while", async () => {
  let full = true;
  const one = createOutbox({
    ...storage,
    setItem: (key, value) => {
      if (full) throw new Error("full");
      storage.setItem(key, value);
    },
  });
  const two = createOutbox(storage);
  const written = () =>
    createOutbox(storage)
      .list("me")
      .map((m) => m.id);
  one.add("me", message("a"));
  await vi.advanceTimersByTimeAsync(1);
  two.add("me", message("b"));
  await vi.advanceTimersByTimeAsync(1);
  full = false;
  one.add("me", message("c"));
  expect(written()).toEqual(["a", "b", "c"]);
  one.discard("me", "a");
  expect(written()).toEqual(["b", "c"]);
  // From here on they share again.
  two.discard("me", "b");
  one.sync();
  expect(one.list("me").map((m) => m.id)).toEqual(["c"]);
});
