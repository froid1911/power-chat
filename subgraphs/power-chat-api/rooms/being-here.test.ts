import { afterEach, expect, it } from "vitest";
import {
  activeWindows,
  CACHE_KEY,
  chimingDevices,
  deviceKey,
  livePresence,
  openWindows,
  placeKey,
} from "../core/cache.js";
import { BeingHere } from "./being-here.js";

afterEach(() => {
  delete (globalThis as { [CACHE_KEY]?: unknown })[CACHE_KEY];
});

it("lets a window leave one chat though its report from the next came first", async () => {
  let letThrough = () => {};
  const here = new BeingHere({
    callers: { actor: () => "ann" },
    access: {
      assertCanUseServer: () =>
        new Promise<void>((done) => (letThrough = done)),
    },
    names: { shownAs: () => Promise.resolve({ name: "Ann", color: null }) },
    ringing: { calls: { reported: () => undefined } },
  } as never);
  /** Sends a report; the returned call ends its check. */
  const report = (serverId: string, more: object) => {
    const sent = here.heartbeat({ clients: {} } as never, {
      serverId,
      userId: "ann",
      userName: "Ann",
      windowId: "w",
      ...more,
    });
    const check = letThrough;
    return () => {
      check();
      return sent;
    };
  };
  const using = { active: true, chimes: "push" };
  await report("a", using)();
  expect(livePresence("a")).toHaveLength(1);

  const leaving = report("a", { leaving: true });
  await report("b", using)();
  await leaving();
  expect(livePresence("a")).toEqual([]);
  expect(livePresence("b")).toHaveLength(1);
  const now = Date.now();
  const inUse = (place: string) => [
    activeWindows().isActive(placeKey("ann", place), now),
    openWindows().isActive(placeKey("ann", place), now),
    chimingDevices().isActive(deviceKey("ann", place, "push"), now),
  ];
  expect(inUse("a")).toEqual([false, false, false]);
  expect(inUse("b")).toEqual([true, true, true]);
  // Conversations, which are in view from every chat.
  expect(inUse("")).toEqual([true, true, true]);

  // There and back again before the leaving is through.
  const late = report("b", { leaving: true });
  await report("a", using)();
  await report("b", using)();
  await late();
  expect(livePresence("b")).toHaveLength(1);
});
