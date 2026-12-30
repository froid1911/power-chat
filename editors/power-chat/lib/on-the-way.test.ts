import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./test-draw.js")).hooks,
}));
const { draw } = await import("./test-draw.js");
const { GIVE_UP_MS, useOnTheWay } = await import("./where.js");

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("waits for the conversation of an answered call, but not for good", () => {
  let isWaiting = false;
  const view = draw(
    ({ wanted }: { wanted: string | null }) => {
      isWaiting = useOnTheWay(wanted);
      return null;
    },
    { wanted: null },
  );
  expect(isWaiting).toBe(false);
  view.change({ wanted: "with-bob" });
  vi.advanceTimersByTime(GIVE_UP_MS - 1);
  expect(isWaiting).toBe(true);
  // It is never listed: the channel counts as read again.
  vi.advanceTimersByTime(1);
  expect(isWaiting).toBe(false);
  // The next call begins anew, also one in the same conversation.
  view.change({ wanted: null });
  view.change({ wanted: "with-bob" });
  expect(isWaiting).toBe(true);
  view.change({ wanted: null });
  expect(isWaiting).toBe(false);
  view.end();
});
