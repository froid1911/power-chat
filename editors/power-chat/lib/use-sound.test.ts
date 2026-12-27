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
    return { type: "", frequency, connect, start: vi.fn(), stop: vi.fn() };
  };
  createGain = () => ({
    gain: {
      setValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    },
    connect: (to: unknown) => to,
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
