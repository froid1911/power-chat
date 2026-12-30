/** What is open counts as read, also where the first mark got lost. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Slot = { deps?: unknown[]; stop?: void | (() => void); ref?: object };

/** Just enough of React to draw a hook again and again without a browser. */
const { slots, turn } = vi.hoisted(() => ({
  slots: [] as Slot[],
  turn: { at: 0 },
}));
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useRef: (first: unknown) => {
    const slot = (slots[turn.at++] ??= {});
    return (slot.ref ??= { current: first });
  },
  useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
    const slot = (slots[turn.at++] ??= {});
    if (slot.deps?.every((dep, i) => Object.is(dep, deps[i]))) return;
    slot.stop?.();
    slot.deps = deps;
    slot.stop = effect();
  },
}));

const { useReadWhileOpen } = await import("./use-read-marks.js");

const markRead = vi.fn<(id: string) => void>();
const draw = (
  openId: string | null,
  { hasNews = false, active = true } = {},
) => {
  turn.at = 0;
  useReadWhileOpen({ openId, hasNews, active, markRead });
};

beforeEach(() => {
  vi.useFakeTimers();
  markRead.mockClear();
  slots.length = 0;
});
afterEach(() => vi.useRealTimers());

describe("useReadWhileOpen", () => {
  it("marks what opens once", () => {
    draw("a", { hasNews: true });
    draw("a");
    vi.advanceTimersByTime(60_000);
    expect(markRead.mock.calls).toEqual([["a"]]);
  });

  it("marks it again where the list still counts something", () => {
    draw("a");
    // The mark got lost, or a message came without word of it.
    vi.advanceTimersByTime(30_000);
    draw("a", { hasNews: true });
    expect(markRead).toHaveBeenCalledTimes(2);
  });

  it("leaves a moment between two marks", () => {
    draw("a");
    vi.advanceTimersByTime(1_000);
    draw("a", { hasNews: true });
    expect(markRead).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(4_000);
    expect(markRead).toHaveBeenCalledTimes(2);
  });

  it("marks nothing while nobody uses the window", () => {
    draw("a", { hasNews: true, active: false });
    vi.advanceTimersByTime(60_000);
    expect(markRead).not.toHaveBeenCalled();
    draw("a", { hasNews: true });
    expect(markRead.mock.calls).toEqual([["a"]]);
  });

  it("marks nothing where nothing is open", () => {
    draw(null, { hasNews: true });
    expect(markRead).not.toHaveBeenCalled();
  });
});
