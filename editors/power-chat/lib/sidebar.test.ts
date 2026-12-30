import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { hold } from "./held-hooks.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./held-hooks.js")).heldHooks,
}));
const { useSidebar } = await import("./sidebar.js");

const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  });
});
afterEach(() => void vi.unstubAllGlobals());

/** The page, from its first drawing on. */
function visit() {
  let now: ReturnType<typeof useSidebar>;
  const page = hold(() => {
    now = useSidebar();
    return null;
  });
  const look = () => {
    page.elements();
    return now;
  };
  return { closed: () => look()[0], toggle: () => look()[1]() };
}

it("is open at first, and stays as one left it", () => {
  const first = visit();
  expect(first.closed()).toBe(false);
  first.toggle();
  expect(first.closed()).toBe(true);
  const next = visit();
  expect(next.closed()).toBe(true);
  next.toggle();
  expect(next.closed()).toBe(false);
  expect(visit().closed()).toBe(false);
});

it("closes for this visit where the browser keeps nothing", () => {
  const no = () => {
    throw new Error("no storage");
  };
  vi.stubGlobal("localStorage", { getItem: no, setItem: no, removeItem: no });
  const page = visit();
  expect(page.closed()).toBe(false);
  page.toggle();
  expect(page.closed()).toBe(true);
});
