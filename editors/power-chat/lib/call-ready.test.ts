import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prepareCalls, SETTLED_MS } from "./call-ready.js";

const prepare = vi.hoisted(() => vi.fn());
vi.mock("./voice.js", () => ({ voice: { prepare } }));

describe("what a call needs", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    prepare.mockClear();
    vi.stubGlobal("navigator", {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("loads once the page is idle, not as it starts", () => {
    let idle: (() => void) | undefined;
    vi.stubGlobal("requestIdleCallback", (then: () => void) => {
      idle = then;
      return 1;
    });
    prepareCalls(false);
    vi.advanceTimersByTime(SETTLED_MS - 1);
    expect(idle).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(prepare).not.toHaveBeenCalled();
    idle!();
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  it("loads all the same in a browser that doesn't say when it is idle", () => {
    prepareCalls(false);
    vi.advanceTimersByTime(SETTLED_MS);
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  it("waits for a conversation where data is to be saved", () => {
    vi.stubGlobal("navigator", { connection: { saveData: true } });
    prepareCalls(false);
    vi.advanceTimersByTime(60_000);
    expect(prepare).not.toHaveBeenCalled();
    prepareCalls(true);
    vi.advanceTimersByTime(SETTLED_MS);
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  it("doesn't load for a page that was left again", () => {
    prepareCalls(true)();
    vi.advanceTimersByTime(60_000);
    expect(prepare).not.toHaveBeenCalled();
  });
});
