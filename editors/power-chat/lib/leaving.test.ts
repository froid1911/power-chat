/** What closes stays on the page until it has moved away, drawn without a browser. */
import type * as React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

type Effect = { run: () => void | (() => void); deps: unknown[] };
type Kept = { value?: unknown; deps?: unknown[]; end?: void | (() => void) };
const kept = vi.hoisted(() => ({
  hooks: [] as Kept[],
  effects: [] as Array<Effect & { hook: Kept }>,
  at: 0,
  isStale: false,
}));
vi.mock("react", async (real) => ({
  ...(await real<typeof React>()),
  useState: (first: unknown) => {
    const hook = (kept.hooks[kept.at++] ??= { value: first });
    const set = (next: unknown) => {
      if (Object.is(next, hook.value)) return;
      hook.value = next;
      kept.isStale = true;
    };
    return [hook.value, set];
  },
  useEffect: (run: Effect["run"], deps: unknown[]) => {
    const hook = (kept.hooks[kept.at++] ??= {});
    kept.effects.push({ hook, run, deps });
  },
}));

const { SLIDE_MS, useLeaving } = await import("./leaving.js");

/** As React does: again while it sets a state, and only then the effects. */
function draw<T>(hook: () => T): T {
  for (let turn = 0; turn < 25; turn++) {
    Object.assign(kept, { effects: [], at: 0, isStale: false });
    const shown = hook();
    if (kept.isStale) continue;
    for (const { hook: own, run, deps } of kept.effects) {
      if (own.deps?.every((dep, i) => Object.is(dep, deps[i]))) continue;
      own.end?.();
      Object.assign(own, { deps, end: run() });
    }
    return shown;
  }
  throw new Error("It draws itself again without end");
}

let isOpen: boolean;
let phases: Array<string | null>;
const show = (open: boolean) => {
  isOpen = open;
  const phase = draw(() => useLeaving(isOpen));
  if (phases.at(-1) !== phase) phases.push(phase);
};
const pass = (ms: number) => {
  vi.advanceTimersByTime(ms);
  if (kept.isStale) show(isOpen);
};

beforeEach(() => {
  vi.useFakeTimers();
  kept.hooks = [];
  phases = [];
});
afterEach(() => void vi.useRealTimers());

it("stays until it has moved away", () => {
  show(false);
  show(true);
  expect(phases).toEqual([null, "open"]);
  show(false);
  pass(SLIDE_MS - 1);
  expect(phases.at(-1)).toBe("leaving");
  pass(1);
  expect(phases.at(-1)).toBeNull();
});

it("doesn't go when it is opened again on its way out", () => {
  show(true);
  show(false);
  pass(SLIDE_MS / 2);
  show(true);
  pass(SLIDE_MS * 2);
  expect(phases).toEqual(["open", "leaving", "open"]);
});

it("has its whole time again when it closes a second time", () => {
  show(true);
  show(false);
  pass(SLIDE_MS / 2);
  show(true);
  show(false);
  pass(SLIDE_MS - 1);
  expect(phases).toEqual(["open", "leaving", "open", "leaving"]);
  pass(1);
  expect(phases.at(-1)).toBeNull();
});
