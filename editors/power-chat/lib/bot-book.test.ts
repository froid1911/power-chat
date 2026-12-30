import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BotBook } from "./bot-book.js";
import type {
  AiBot,
  Directory,
  KnownBot,
  Seeing,
  ServiceBot,
} from "./bot-directory.js";

const ada = (more: Partial<AiBot> = {}) =>
  ({ kind: "AI", id: "bot:1", name: "Ada", picture: null, ...more }) as AiBot;
const fleet = (more: Partial<ServiceBot> = {}) =>
  ({
    kind: "SERVICE",
    id: "webhook:o1",
    name: "Fleet",
    color: "#aabbcc",
    channelIds: ["general"],
    awake: true,
    ...more,
  }) as ServiceBot;
const seeing: Seeing = {
  channelIds: ["general"],
  isAdmin: false,
  hasAi: true,
  hasServices: true,
};

const all = (...bots: KnownBot[]): Directory => ({ bots, unread: [] });

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("has the bots of a chat, and those of an AI apart", async () => {
  const book = new BotBook(() => Promise.resolve(all(ada(), fleet())));
  await book.look("s", seeing);
  expect(book.of("s").map((b) => b.id)).toEqual(["bot:1", "webhook:o1"]);
  expect([...book.known().keys()]).toEqual(["bot:1", "webhook:o1"]);
  expect([...book.knownAi().keys()]).toEqual(["bot:1"]);
  expect(book.of("another")).toEqual([]);
});

it("tells only pictures that load nothing from elsewhere", async () => {
  let picture = "https://elsewhere.example/x.png";
  const book = new BotBook(() => Promise.resolve(all(ada({ picture }))));
  expect(book.pictureOf("bot:1")).toBeUndefined();
  await book.look("s", seeing);
  expect(book.pictureOf("bot:1")).toBeNull();
  picture = "data:image/png;base64,AAAA";
  await book.look("s");
  expect(book.pictureOf("bot:1")).toBe(picture);
});

it("stays the same until something changes, or without an answer", async () => {
  const read = vi.fn((): Promise<Directory> => Promise.resolve(all(ada())));
  const book = new BotBook(read);
  const drawn = vi.fn();
  book.subscribe(drawn);
  await book.look("s", seeing);
  const before = [book.known(), book.of("s")];
  await book.look("s");
  expect(drawn).toHaveBeenCalledTimes(1);
  read.mockRejectedValueOnce(new Error("away"));
  await book.look("s");
  expect([book.known(), book.of("s")]).toEqual(before);
  expect(book.known()).toBe(before[0]);
  read.mockResolvedValueOnce(all());
  await book.look("s");
  expect(book.known().size).toBe(0);
});

it("says when it can't tell which services there are, until it can", async () => {
  const read = vi.fn((): Promise<Directory> => Promise.resolve(all(fleet())));
  const book = new BotBook(read);
  const seen: boolean[] = [];
  book.subscribe(() => seen.push(book.isUnsure("s")));
  read.mockRejectedValueOnce(new Error("away"));
  await book.look("s", seeing);
  expect(book.isUnsure("s")).toBe(true);
  await book.look("s");
  expect(book.isUnsure("s")).toBe(false);
  read.mockResolvedValueOnce({ bots: [fleet()], unread: ["SERVICE"] });
  await book.look("s");
  expect(seen).toEqual([true, false, false, true]);
  // Those of an AI are another matter, and so is a server without services.
  read.mockResolvedValueOnce({ bots: [fleet()], unread: ["AI"] });
  await book.look("s");
  expect(book.isUnsure("s")).toBe(false);
  read.mockRejectedValueOnce(new Error("away"));
  await book.look("s", { ...seeing, hasServices: false });
  expect(book.isUnsure("s")).toBe(false);
});

it("believes the newer of two answers", async () => {
  const waiting: Array<(read: Directory) => void> = [];
  const book = new BotBook(
    () => new Promise((resolve) => void waiting.push(resolve)),
  );
  const both = [book.look("s", seeing), book.look("s")];
  waiting[1](all(ada({ name: "New" })));
  waiting[0](all(ada({ name: "Old" })));
  await Promise.all(both);
  expect(book.known().get("bot:1")?.name).toBe("New");
});

it("asks again with what the reader could see the last time, once", async () => {
  const read = vi.fn((): Promise<Directory> => Promise.resolve(all(ada())));
  const book = new BotBook(read);
  // Nobody has said yet what they can see.
  await book.look("s");
  expect(read).not.toHaveBeenCalled();
  await book.look("s", seeing);
  book.lookSoon("s");
  book.lookSoon("s");
  await vi.runAllTimersAsync();
  expect(read).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenLastCalledWith("s", seeing, [ada()]);
});

it("knows a service by its answers and reactions, until the chat lists it", async () => {
  const book = new BotBook(() => Promise.resolve(all(fleet())));
  const said = {
    authorId: "webhook:o1",
    authorName: "Fleet",
    authorColor: null,
  };
  // What only comes in may well be from a webhook.
  book.meet([said]);
  expect(book.known().size).toBe(0);
  book.meet([
    {
      authorId: "0x1",
      authorName: "Tom",
      authorColor: null,
      reactions: [{ userIds: ["0x2", "webhook:o1"] }],
    },
  ]);
  expect(book.known().get("webhook:o1")).toMatchObject({
    kind: "SERVICE",
    name: "",
    isUnlisted: true,
  });
  book.meet([{ ...said, reply: { id: "m1", authorId: "0x1" } }]);
  expect(book.known().get("webhook:o1")?.name).toBe("Fleet");
  await book.look("s", seeing);
  expect(book.known().get("webhook:o1")).toEqual(fleet());
});

it("doesn't take a service that is gone for something else", async () => {
  const read = vi.fn((): Promise<Directory> =>
    Promise.resolve(all(ada(), fleet())),
  );
  const book = new BotBook(read);
  await book.look("s", seeing);
  read.mockResolvedValueOnce(all());
  await book.look("s");
  expect(book.of("s")).toEqual([]);
  expect([...book.known().values()]).toEqual([
    expect.objectContaining({
      id: "webhook:o1",
      name: "Fleet",
      awake: false,
      mayAsk: false,
      isUnlisted: true,
      // Nothing of what it was is told on.
      textsGoTo: null,
      ownerName: null,
    }),
  ]);
});

const answered = {
  authorId: "webhook:o1",
  authorName: "Fleet",
  authorColor: null,
  reply: { id: "m1", authorId: "0x1" },
};

it("asks again by itself after a failure, and calls nothing unlisted before", async () => {
  const part: Directory = { bots: [ada()], unread: ["SERVICE"] };
  const read = vi.fn(() => Promise.resolve(part));
  const book = new BotBook(read);
  book.meet([answered]);
  await book.look("s", seeing);
  expect(book.known().get("webhook:o1")).toMatchObject({ isUnread: true });
  await vi.advanceTimersByTimeAsync(5_000);
  expect(read).toHaveBeenCalledTimes(2);
  read.mockRejectedValueOnce(new Error("away"));
  await vi.advanceTimersByTimeAsync(20_000);
  expect(read).toHaveBeenCalledTimes(3);
  // It answers now, and lists it.
  read.mockResolvedValue(all(ada(), fleet()));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(book.known().get("webhook:o1")).toEqual(fleet());
  expect(read).toHaveBeenCalledTimes(4);
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(read).toHaveBeenCalledTimes(4);
});

it("calls one unlisted once the services were read, and isn't among them", async () => {
  const read = vi.fn((): Promise<Directory> =>
    Promise.resolve({ bots: [ada()], unread: ["SERVICE"] }),
  );
  const book = new BotBook(read);
  const drawn = vi.fn();
  await book.look("s", seeing);
  book.meet([answered]);
  book.subscribe(drawn);
  read.mockResolvedValue(all(ada()));
  await book.look("s");
  // That it can tell them again, and what they are.
  expect(drawn).toHaveBeenCalledTimes(2);
  expect(book.known().get("webhook:o1")).not.toHaveProperty("isUnread");
  // A failure later doesn't take back what was known.
  read.mockRejectedValue(new Error("away"));
  await book.look("s");
  expect(book.known().get("webhook:o1")).not.toHaveProperty("isUnread");
});

it("gives up on a chat that refuses, unless it is on the screen", async () => {
  const read = vi.fn(() => Promise.reject(new Error("banned")));
  const book = new BotBook(read);
  const close = book.follow("s");
  await book.look("s", seeing);
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  const { length } = read.mock.calls;
  expect(length).toBeGreaterThan(10);
  close();
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  read.mockClear();
  await vi.advanceTimersByTimeAsync(24 * 60 * 60_000);
  expect(read).not.toHaveBeenCalled();
  // Open again, it is asked again.
  book.follow("s");
  await book.look("s", seeing);
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(read).toHaveBeenCalledTimes(2);
});

it("still tries a few times for a chat that was closed", async () => {
  const read = vi.fn((): Promise<Directory> => Promise.resolve(all()));
  const book = new BotBook(read);
  book.meet([answered]);
  read.mockRejectedValueOnce(new Error("away"));
  await book.look("closed", seeing);
  await book.look("open", seeing);
  // It may be one of the other chat's.
  expect(book.known().get("webhook:o1")).toMatchObject({ isUnread: true });
  await vi.advanceTimersByTimeAsync(5_000);
  expect(book.known().get("webhook:o1")).not.toHaveProperty("isUnread");
});

it("asks nothing again in a hidden tab, and at once when it is seen", async () => {
  const page = Object.assign(new EventTarget(), { hidden: true });
  vi.stubGlobal("document", page);
  const read = vi.fn((): Promise<Directory> => Promise.resolve(all(ada())));
  const book = new BotBook(read);
  book.follow("s");
  read.mockRejectedValueOnce(new Error("away"));
  await book.look("s", seeing);
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(read).toHaveBeenCalledTimes(1);
  page.hidden = false;
  page.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(0);
  expect(read).toHaveBeenCalledTimes(2);
  expect(book.of("s")).toEqual([ada()]);
});
