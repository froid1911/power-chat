import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createChimer,
  createRoomWatch,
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
    for (const tab of tabs) tab.chime();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(play).toHaveBeenCalledTimes(1);
    tabs[1].chime();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(play).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3_000);
    tabs[1].chime();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(play).toHaveBeenCalledTimes(2);
  });

  it("stays quiet when another tab shows the message", async () => {
    const hold = turns();
    const play = vi.fn();
    createChimer({ hold, play }).chime();
    createChimer({ hold, play }).hush();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(play).not.toHaveBeenCalled();
  });
});

describe("sounds in a voice room", () => {
  const people = (...ids: string[]) =>
    ids.map((userId) => ({ userId, voiceChannelId: "v1" }));

  it("tell when someone else comes or goes", () => {
    const watch = createRoomWatch("me");
    expect(watch.update("v1", people("me", "ann"))).toBeNull();
    expect(watch.update("v1", people("me", "ann", "bob"))).toBe("join");
    expect(watch.update("v1", people("me", "ann", "bob"))).toBeNull();
    expect(watch.update("v1", people("me", "bob"))).toBe("leave");
  });

  it("are only for the room one is in", () => {
    const watch = createRoomWatch("me");
    expect(watch.update(null, people("ann"))).toBeNull();
    expect(watch.update(null, people("ann", "bob"))).toBeNull();
    // Whoever is there already doesn't come in.
    expect(watch.update("v1", people("ann", "bob"))).toBeNull();
    // Another room, with others in it.
    expect(
      watch.update("v2", [{ userId: "cleo", voiceChannelId: "v2" }]),
    ).toBeNull();
    // One's own other device is no visitor.
    expect(
      watch.update("v2", [
        { userId: "cleo", voiceChannelId: "v2" },
        { userId: "me", voiceChannelId: "v2" },
      ]),
    ).toBeNull();
  });
});

describe("the choice of sound", () => {
  it("is on with the first sound until changed, and kept on the device", () => {
    const storage = store();
    const settings = createSoundSettings(storage);
    expect(settings.get()).toEqual({ on: true, name: "chime", rooms: true });
    const listener = vi.fn();
    settings.subscribe(listener);
    settings.set({ on: false, name: "drop", rooms: false });
    expect(listener).toHaveBeenCalled();
    expect(createSoundSettings(storage).get()).toEqual({
      on: false,
      name: "drop",
      rooms: false,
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
