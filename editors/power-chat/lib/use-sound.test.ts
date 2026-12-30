/** The sound of a new message, with the browser's audio as it may be. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

/** Audio that the browser stops, wakes or keeps closed. */
class Audio extends EventTarget {
  static all: Audio[] = [];
  /** Whether it may play: someone has used the page. */
  static isAllowed = true;
  state = Audio.isAllowed ? "running" : "suspended";
  currentTime = 0;
  destination = {};
  tones = 0;
  /** When the last of them starts, in seconds. */
  last = 0;
  constructor() {
    super();
    Audio.all.push(this);
  }
  resume = () => {
    if (!Audio.isAllowed) return new Promise<void>(() => undefined);
    this.state = "running";
    this.dispatchEvent(new Event("statechange"));
    return Promise.resolve();
  };
  createOscillator = () => {
    this.tones++;
    const frequency = {
      setValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    };
    const connect = (to: unknown) => to;
    const start = (at: number) => (this.last = Math.max(this.last, at));
    return { type: "", frequency, connect, start, stop: vi.fn() };
  };
  createGain = () => ({
    gain: {
      setValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
      setTargetAtTime: vi.fn(),
    },
    connect: (to: unknown) => to,
    disconnect: vi.fn(),
  });
}
let page: EventTarget;
const wasUsed = (hasBeenActive: boolean) =>
  vi.stubGlobal("navigator", { userActivation: { hasBeenActive } });
/** The module as a page loads it. */
const load = async () => {
  vi.resetModules();
  return import("./use-sound.js");
};
const tones = () => Audio.all.reduce((sum, one) => sum + one.tones, 0);
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("AudioContext", Audio);
  page = Object.assign(new EventTarget(), {
    matchMedia: () => ({ matches: false }),
  });
  vi.stubGlobal("window", page);
  vi.stubGlobal(
    "document",
    Object.assign(new EventTarget(), { hidden: false }),
  );
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  });
  Audio.all = [];
  Audio.isAllowed = true;
  wasUsed(true);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("sounds for someone who clicked before the chat was loaded", async () => {
  const { chimer, canChime } = await load();
  expect(canChime()).toBe(true);
  chimer.chime("s", "m1");
  await wait(500);
  expect(tones()).toBeGreaterThan(0);
});

it("sounds in the installed app, which opens the chat without a click", async () => {
  wasUsed(false);
  const inTab = await load();
  expect(inTab.canChime()).toBe(false);
  Object.assign(page, { matchMedia: () => ({ matches: true }) });
  const { chimer } = await load();
  chimer.chime("s", "m1");
  await wait(500);
  expect(tones()).toBeGreaterThan(0);
});

it("wakes audio that the browser stopped while the computer slept", async () => {
  const { chimer } = await load();
  Audio.all[0].state = "interrupted";
  chimer.chime("s", "m1");
  await wait(500);
  expect(tones()).toBeGreaterThan(0);
});

it("plays nothing late, and nothing at all once it is off", async () => {
  Audio.isAllowed = false;
  wasUsed(false);
  const { chimer, soundSettings } = await load();
  chimer.chime("s", "m1");
  await wait(5_000);
  Audio.isAllowed = true;
  page.dispatchEvent(new Event("pointerdown"));
  await wait(5_000);
  expect(tones()).toBe(0);
  chimer.chime("s", "m2");
  await wait(5_000);
  const before = tones();
  expect(before).toBeGreaterThan(0);
  soundSettings.set({ ...soundSettings.get(), on: false });
  chimer.chime("s", "m3");
  await wait(5_000);
  expect(tones()).toBe(before);
});

/** The browser's locks, which all its tabs share: one at a time, in turn. */
function fakeLocks() {
  let last: Promise<unknown> = Promise.resolve();
  return {
    request: (
      _name: string,
      { signal }: { signal: AbortSignal },
      run: () => Promise<void>,
    ) => (last = last.then(() => (signal.aborted ? undefined : run()))),
  };
}
it("rings in one tab, and in no other for a call that was just taken there", async () => {
  vi.stubGlobal("navigator", {
    userActivation: { hasBeenActive: true },
    locks: fakeLocks(),
  });
  const here = await load();
  const there = await load();
  const stopHere = here.ring();
  const stopThere = there.ring();
  await wait(100);
  const [first, second] = Audio.all;
  expect(first.tones).toBeGreaterThan(0);
  stopHere();
  // The other tab hears of it from the server, a moment later.
  await wait(1_000);
  stopThere();
  await wait(10_000);
  expect(second.tones).toBe(0);
  // It is free again for the next call.
  there.ring();
  await wait(100);
  expect(second.tones).toBeGreaterThan(0);
});

it("rings and calls for as long as the server lets a call ring", async () => {
  const { ring, playUntil } = await load();
  const [audio] = Audio.all;
  ring();
  // 75 seconds, with a pause between two rounds.
  expect(audio.last).toBeGreaterThan(72);
  audio.last = 0;
  playUntil("calling");
  expect(audio.last).toBeGreaterThan(71);
});
