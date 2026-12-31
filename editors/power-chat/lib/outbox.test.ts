import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatApiError, type ChatMessage, TooMuchAtOnce } from "./api.js";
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

/** A server that takes so many at once, and then one a second. */
const limited = (most: number, refuse: (waitMs: number) => Error) => {
  let room = most;
  let at = Date.now();
  const stored: string[] = [];
  const post = (m: ChatMessage) => {
    room = Math.min(most, room + (Date.now() - at) / 1_000);
    at = Date.now();
    if (room < 1) return Promise.reject(refuse((1 - room) * 1_000));
    room--;
    stored.push(m.id);
    return accepted(m);
  };
  return { post, stored };
};
const WORDS = "That was a lot at once. Try again in a moment.";
const many = Array.from({ length: 20 }, (_, n) => `m${n}`);

it("holds back what is too much at once, says so once, and sends it all in order", async () => {
  const outbox = createOutbox(storage);
  const server = limited(5, (ms) => new TooMuchAtOnce(WORDS, "ANY", ms));
  outbox.connect("me", server.post, () => {});
  for (const id of many) outbox.add("me", message(id));
  outbox.add("me", message("elsewhere", "c2"));
  const seen = new Set<string>();
  for (let s = 0; s < 20; s++) {
    await vi.advanceTimersByTimeAsync(900);
    const list = outbox.list("me");
    expect(list.some((m) => m.failed || m.waiting)).toBe(false);
    expect(list.every((m) => m.pending)).toBe(true);
    // Below the last one of each channel, and it stays there.
    const held = list.filter((m) => m.held).map((m) => m.id);
    seen.add(held.join());
  }
  expect([...seen]).toEqual(["", "m19,elsewhere", "elsewhere"]);
  expect(server.stored).toEqual([...many, "elsewhere"]);
  expect(outbox.list("me")).toEqual([]);
});

it("says nothing when it is over in a second", async () => {
  const outbox = createOutbox(storage);
  const server = limited(1, (ms) => new TooMuchAtOnce(WORDS, "ANY", ms));
  outbox.connect("me", server.post, () => {});
  outbox.add("me", message("a"));
  outbox.add("me", message("b"));
  await vi.advanceTimersByTimeAsync(500);
  expect(outbox.list("me")).toMatchObject([{ id: "b", held: false }]);
  await vi.advanceTimersByTimeAsync(500);
  expect(server.stored).toEqual(["a", "b"]);
});

it("no longer says that the connection is gone once it is only too much", async () => {
  const outbox = createOutbox(storage);
  const post = vi.fn<(m: ChatMessage) => Promise<ChatMessage>>(offline);
  outbox.connect("me", post, () => {});
  outbox.add("me", message("a"));
  await vi.advanceTimersByTimeAsync(500);
  expect(outbox.list("me")[0].waiting).toBe(true);
  post.mockImplementation(() =>
    Promise.reject(new TooMuchAtOnce(WORDS, "ANY", 5_000)),
  );
  await vi.advanceTimersByTimeAsync(1_000);
  expect(outbox.list("me")[0]).toMatchObject({ waiting: false, pending: true });
});

it("sends it all in order also in an app that doesn't know of the limit", async () => {
  const outbox = createOutbox(storage);
  // What such an app sees of the answer: see messages/allowance.ts.
  const server = limited(
    5,
    () => new ChatApiError(WORDS, "INTERNAL_SERVER_ERROR"),
  );
  outbox.connect("me", server.post, () => {});
  for (const id of many) outbox.add("me", message(id));
  for (let s = 0; s < 40; s++) {
    await vi.advanceTimersByTimeAsync(1_000);
    expect(outbox.list("me").some((m) => m.failed)).toBe(false);
  }
  expect(server.stored).toEqual(many);
});
