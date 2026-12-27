import { afterEach, expect, it, vi } from "vitest";
import { pointedIn, sayPointed } from "./page-pointed.js";

afterEach(() => vi.unstubAllGlobals());

it("tells the chat while the mouse is over a page, and when it goes", () => {
  const hears = new Map<string, (e: { timeStamp: number }) => void>();
  const said: unknown[] = [];
  vi.stubGlobal("document", {
    documentElement: {
      addEventListener: (type: string, hear: () => void) =>
        void hears.set(type, hear),
    },
  });
  vi.stubGlobal("window", {
    parent: { postMessage: (what: unknown) => void said.push(what) },
  });
  sayPointed();
  const move = (timeStamp: number) => hears.get("mousemove")!({ timeStamp });
  move(5);
  // Not with each of hundreds of steps, but again if it never heard it leave.
  move(20);
  move(3_000);
  expect(said.splice(0).map(pointedIn)).toEqual([true, true]);
  hears.get("mouseleave")!({ timeStamp: 3_010 });
  move(3_020);
  expect(said.map(pointedIn)).toEqual([false, true]);
});

it("takes nothing else for that", () => {
  for (const what of [null, "true", {}, { powerChatPointed: 1 }, { on: true }])
    expect(pointedIn(what)).toBeNull();
});
