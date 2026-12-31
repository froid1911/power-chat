// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SLIDE_MS, useLeaving } from "./leaving.js";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
let phases: Array<string | null>;
let show: (open: boolean) => void;

beforeEach(() => {
  vi.useFakeTimers();
  phases = [];
  const root = createRoot(document.createElement("div"));
  const Drawer = ({ open }: { open: boolean }) => {
    const phase = useLeaving(open);
    if (phases.at(-1) !== phase) phases.push(phase);
    return null;
  };
  show = (open) => act(() => root.render(createElement(Drawer, { open })));
});
afterEach(() => void vi.useRealTimers());
const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));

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
