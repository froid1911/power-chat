import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BotBook } from "./bot-book.js";
import type { AiBot, KnownBot, Seeing, ServiceBot } from "./bot-directory.js";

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

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("has the bots of a chat, and those of an AI apart", async () => {
  const book = new BotBook(() => Promise.resolve([ada(), fleet()]));
  await book.look("s", seeing);
  expect(book.of("s").map((b) => b.id)).toEqual(["bot:1", "webhook:o1"]);
  expect([...book.known().keys()]).toEqual(["bot:1", "webhook:o1"]);
  expect([...book.knownAi().keys()]).toEqual(["bot:1"]);
  expect(book.of("another")).toEqual([]);
});

it("tells only pictures that load nothing from elsewhere", async () => {
  let picture = "https://elsewhere.example/x.png";
  const book = new BotBook(() => Promise.resolve([ada({ picture })]));
  expect(book.pictureOf("bot:1")).toBeUndefined();
  await book.look("s", seeing);
  expect(book.pictureOf("bot:1")).toBeNull();
  picture = "data:image/png;base64,AAAA";
  await book.look("s");
  expect(book.pictureOf("bot:1")).toBe(picture);
});

it("stays the same until something changes, or without an answer", async () => {
  const read = vi.fn((): Promise<KnownBot[]> => Promise.resolve([ada()]));
  const book = new BotBook(read);
  const drawn = vi.fn();
  book.subscribe(drawn);
  await book.look("s", seeing);
  const before = [book.known(), book.of("s")];
  await book.look("s");
  read.mockRejectedValueOnce(new Error("away"));
  await book.look("s");
  expect([book.known(), book.of("s")]).toEqual(before);
  expect(book.known()).toBe(before[0]);
  expect(drawn).toHaveBeenCalledTimes(1);
  read.mockResolvedValueOnce([]);
  await book.look("s");
  expect(book.known().size).toBe(0);
});

it("believes the newer of two answers", async () => {
  const waiting: Array<(bots: KnownBot[]) => void> = [];
  const book = new BotBook(
    () => new Promise((resolve) => void waiting.push(resolve)),
  );
  const both = [book.look("s", seeing), book.look("s")];
  waiting[1]([ada({ name: "New" })]);
  waiting[0]([ada({ name: "Old" })]);
  await Promise.all(both);
  expect(book.known().get("bot:1")?.name).toBe("New");
});

it("asks again with what the reader could see the last time, once", async () => {
  const read = vi.fn((): Promise<KnownBot[]> => Promise.resolve([ada()]));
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
  const book = new BotBook(() => Promise.resolve([fleet()]));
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
  const read = vi.fn((): Promise<KnownBot[]> =>
    Promise.resolve([ada(), fleet()]),
  );
  const book = new BotBook(read);
  await book.look("s", seeing);
  read.mockResolvedValueOnce([]);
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
