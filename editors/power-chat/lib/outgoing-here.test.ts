import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { OutgoingHere } from "./services-api.js";
import { OutgoingBook } from "./outgoing-here.js";

const fleet = { id: "o1", word: "fleet" } as OutgoingHere;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
const settled = () => vi.advanceTimersByTimeAsync(0);

it("asks once for a channel that is open in several places", async () => {
  const read = vi.fn(async () => [fleet]);
  const book = new OutgoingBook(read);
  const changed = vi.fn();
  const off = book.watch("general", changed);
  book.watch("general", () => undefined);
  await settled();
  expect(read).toHaveBeenCalledTimes(1);
  expect(book.of("general")).toEqual([fleet]);
  expect(changed).toHaveBeenCalledTimes(1);
  off();
});

it("asks again after a change, only for what is open", async () => {
  const read = vi.fn(async (_channelId: string) => [fleet]);
  const book = new OutgoingBook(read);
  book.watch("general", () => undefined);
  book.watch("plans", () => undefined)();
  await settled();
  read.mockClear();
  const before = book.of("general");
  book.lookSoon();
  book.lookSoon();
  await vi.runAllTimersAsync();
  expect(read.mock.calls).toEqual([["general"]]);
  // The same again redraws nothing.
  expect(book.of("general")).toBe(before);
});

it("keeps what it knew when there is no answer", async () => {
  const read = vi.fn(async () => [fleet]);
  const book = new OutgoingBook(read);
  book.watch("general", () => undefined);
  await settled();
  read.mockRejectedValueOnce(new Error("away"));
  book.lookSoon();
  await vi.runAllTimersAsync();
  expect(book.of("general")).toEqual([fleet]);
});

it("believes the newer of two answers", async () => {
  const answers: Array<(here: OutgoingHere[]) => void> = [];
  const book = new OutgoingBook(
    () => new Promise((resolve) => answers.push(resolve)),
  );
  book.watch("general", () => undefined);
  book.lookSoon();
  await vi.runAllTimersAsync();
  answers[1]([]);
  answers[0]([fleet]);
  await settled();
  expect(book.of("general")).toEqual([]);
});
