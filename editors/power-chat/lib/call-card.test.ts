import { afterEach, expect, it, vi } from "vitest";
import type { Incoming } from "./calls.js";

const ringing = vi.hoisted(() => ({
  incoming: [] as unknown[],
  changed: (): void => undefined,
}));
vi.mock("./calls.js", () => ({
  calls: {
    get: () => ringing,
    subscribe: (listener: () => void) => {
      ringing.changed = listener;
    },
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** The styles of the card while someone with this color calls. */
async function stylesFor(callerColor: string | null): Promise<string[]> {
  const styles: string[] = [];
  const createElement = () => ({
    style: {
      set cssText(css: string) {
        styles.push(css);
      },
    },
    setAttribute: () => undefined,
    addEventListener: () => undefined,
    append: () => undefined,
    replaceChildren: () => undefined,
  });
  vi.stubGlobal("document", {
    ...{ createElement, body: createElement() },
    addEventListener: () => undefined,
  });
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  await import("./call-card.js");
  const call = { id: "c1", callerId: "ann", callerName: "Ann", callerColor };
  ringing.incoming = [{ call, place: {} } as Incoming];
  ringing.changed();
  return styles;
}

it("shows the caller in their color, and takes nothing but a color", async () => {
  expect((await stylesFor("#4ade80")).join()).toContain("background:#4ade80 ");
  vi.resetModules();
  const other = (await stylesFor("red;opacity:0")).join();
  expect(other).not.toContain("opacity");
  expect(other).toContain("background:#7a7290 ");
});
