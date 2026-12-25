import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Steps from "./frame-steps.js";

// It remembers the last step, so each test gets its own.
let goBackPast: typeof Steps.goBackPast;
beforeEach(async () => {
  vi.resetModules();
  ({ goBackPast } = await import("./frame-steps.js"));
});

const KEYS = ["chat", "archive", "page"];
const stepsAt = (index: number, finished: Promise<unknown>) => ({
  entries: () => KEYS.map((key) => ({ key })),
  currentEntry: { index, key: KEYS[index] },
  traverseTo: vi.fn((_key: string) => ({ finished })),
});

afterEach(() => vi.unstubAllGlobals());

describe("getting past the steps of a frame", () => {
  it("goes to the entry that many below, and leaves the closing to that", async () => {
    const steps = stepsAt(2, Promise.resolve());
    const refused = vi.fn();
    expect(goBackPast(1, refused, steps)).toBe(true);
    expect(steps.traverseTo).toHaveBeenLastCalledWith("archive");
    expect(goBackPast(2, refused, steps)).toBe(true);
    expect(steps.traverseTo).toHaveBeenLastCalledWith("chat");
    await new Promise((done) => setTimeout(done));
    expect(refused).not.toHaveBeenCalled();
  });

  it("takes one step for two clicks", () => {
    const refused = vi.fn();
    const steps = stepsAt(2, Promise.resolve());
    goBackPast(1, refused, steps);
    // The browser is there, and the page still on the screen.
    const then = stepsAt(1, Promise.resolve());
    expect(goBackPast(1, refused, then)).toBe(true);
    expect(then.traverseTo).not.toHaveBeenCalled();
    // The next page out of the archive has an entry of its own again.
    goBackPast(1, refused, steps);
    expect(steps.traverseTo).toHaveBeenCalledTimes(2);
  });

  it("tells when the browser stays where it is", async () => {
    const refused = vi.fn();
    goBackPast(1, refused, stepsAt(2, Promise.reject(new Error("stopped"))));
    await vi.waitFor(() => expect(refused).toHaveBeenCalledOnce());
  });

  it("leaves it to the caller where there is nothing below, or no way", () => {
    const steps = stepsAt(1, Promise.resolve());
    const refused = vi.fn();
    expect(goBackPast(2, refused, steps)).toBe(false);
    expect(goBackPast(1, refused, { ...steps, currentEntry: null })).toBe(
      false,
    );
    expect(steps.traverseTo).not.toHaveBeenCalled();
    vi.stubGlobal("window", {});
    expect(goBackPast(1, refused)).toBe(false);
  });
});
