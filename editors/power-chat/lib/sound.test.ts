import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createChimer,
  createSoundSettings,
  ROOM_SOUNDS,
  SOUNDS,
  wantsSound,
} from "./sound.js";

const store = () => {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
};

describe("which messages make a sound", () => {
  const plain = {
    level: "MENTIONS",
    muted: false,
    mention: false,
    reading: false,
  } as const;

  it("follows what the person wants to hear about", () => {
    expect(wantsSound(plain)).toBe(false);
    expect(wantsSound({ ...plain, mention: true })).toBe(true);
    expect(wantsSound({ ...plain, level: "ALL" })).toBe(true);
    expect(wantsSound({ ...plain, level: "NOTHING", mention: true })).toBe(
      false,
    );
  });

  it("is none in a muted channel, or the one being read", () => {
    expect(wantsSound({ ...plain, mention: true, muted: true })).toBe(false);
    expect(wantsSound({ ...plain, mention: true, reading: true })).toBe(false);
  });
});

describe("the chime", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  /** The turn several tabs share, as the browser's locks give it. */
  const turns = () => {
    let taken = false;
    return (ms: number) => {
      if (taken) return Promise.resolve(false);
      taken = true;
      setTimeout(() => (taken = false), ms);
      return Promise.resolve(true);
    };
  };

  it("plays once for all open tabs, and rarely in a busy channel", async () => {
    const hold = turns();
    const play = vi.fn();
    const tabs = [1, 2, 3].map(() => createChimer({ hold, play }));
    for (const tab of tabs) tab.chime("s");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(play).toHaveBeenCalledTimes(1);
    tabs[1].chime("s");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(play).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3_000);
    tabs[1].chime("s");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(play).toHaveBeenCalledTimes(2);
  });

  it("stays quiet when another tab shows the message", async () => {
    const hold = turns();
    const play = vi.fn();
    createChimer({ hold, play }).chime("s");
    createChimer({ hold, play }).hush();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(play).not.toHaveBeenCalled();
  });

  it("stays quiet while the chat is used on another device", async () => {
    const play = vi.fn();
    const chimer = createChimer({ hold: () => Promise.resolve(true), play });
    const sounds = async (serverId: string | null) => {
      play.mockClear();
      chimer.chime(serverId);
      await vi.advanceTimersByTimeAsync(1_000);
      return play.mock.calls.length > 0;
    };
    chimer.usedElsewhere("s");
    expect(await sounds("s")).toBe(false);
    expect(await sounds(null)).toBe(false);
    // That window doesn't hear of another server's messages.
    expect(await sounds("other")).toBe(true);
    // Nothing more was heard from there for a while.
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await sounds("s")).toBe(true);
    chimer.usedElsewhere("s");
    chimer.usedHere();
    expect(await sounds("s")).toBe(true);
  });
});

describe("the choice of sound", () => {
  it("is on with the first sound until changed, and kept on the device", () => {
    const storage = store();
    const settings = createSoundSettings(storage);
    expect(settings.get()).toEqual({
      on: true,
      name: "chime",
      rooms: true,
      calls: true,
    });
    const listener = vi.fn();
    settings.subscribe(listener);
    settings.set({ on: false, name: "drop", rooms: false, calls: false });
    expect(listener).toHaveBeenCalled();
    expect(createSoundSettings(storage).get()).toEqual({
      on: false,
      name: "drop",
      rooms: false,
      calls: false,
    });
  });

  it("survives a sound that no longer exists", () => {
    const storage = store();
    storage.setItem("power-chat:sound", '{"on":true,"name":"gone"}');
    expect(createSoundSettings(storage).get().name).toBe("chime");
  });

  it("is between short sounds", () => {
    for (const { notes } of Object.values({ ...SOUNDS, ...ROOM_SOUNDS })) {
      expect(Math.max(...notes.map((n) => n.at + n.length))).toBeLessThan(0.8);
    }
  });
});
