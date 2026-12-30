import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./test-draw.js")).hooks,
}));
const { draw } = await import("./test-draw.js");
const { follow, GIVE_UP_MS, useOnTheWay } = await import("./where.js");

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

let isWaiting = false;
const open = (wanted: string | null) =>
  draw(
    (props: { wanted: string | null }) => {
      isWaiting = useOnTheWay(props.wanted);
      return null;
    },
    { wanted },
  );

it("waits for the conversation of an answered call, but not for good", () => {
  const view = open(null);
  expect(isWaiting).toBe(false);
  view.change({ wanted: "with-bob" });
  vi.advanceTimersByTime(GIVE_UP_MS - 1);
  view.now();
  expect(isWaiting).toBe(true);
  // It is never listed: the channel counts as read again.
  vi.advanceTimersByTime(1);
  view.now();
  expect(isWaiting).toBe(false);
  // The next call begins anew, also one in the same conversation.
  view.change({ wanted: null });
  view.change({ wanted: "with-bob" });
  expect(isWaiting).toBe(true);
  view.change({ wanted: null });
  expect(isWaiting).toBe(false);
  view.end();
});

it("doesn't begin anew when the chat is opened again meanwhile", () => {
  const first = open("with-bob");
  vi.advanceTimersByTime(GIVE_UP_MS - 1);
  first.end();
  const second = open("with-bob");
  expect(isWaiting).toBe(true);
  vi.advanceTimersByTime(1);
  second.now();
  expect(isWaiting).toBe(false);
  second.end();
  const third = open("with-bob");
  expect(isWaiting).toBe(false);
  third.change({ wanted: null });
  third.end();
});

it("ends when they choose a channel, which counts as read then", () => {
  const nowhere = { channelId: null, talkId: null };
  const way = follow({ get: () => nowhere, set: () => {} }, "ann", "s");
  const view = open("with-bob");
  way.go({ talkId: "with-dan" });
  view.now();
  expect(isWaiting).toBe(true);
  way.go({ channelId: "general", talkId: null });
  view.now();
  expect(isWaiting).toBe(false);
  view.change({ wanted: null });
  view.end();
});
