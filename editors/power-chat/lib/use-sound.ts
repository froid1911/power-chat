/** The sounds in this browser: its audio, its tabs, and its settings. */
import { useSyncExternalStore } from "react";
import { isHandheld } from "./active.js";
import {
  type CallSoundName,
  createChimer,
  createSoundSettings,
  playCallSound,
  playSound,
  type RoomSoundName,
  type SoundName,
} from "./sound.js";

const storage = {
  getItem: (key: string) => localStorage.getItem(key),
  setItem: (key: string, value: string) => localStorage.setItem(key, value),
};
export const soundSettings = createSoundSettings(storage);

let context: AudioContext | null = null;
let ready = false;
const listeners = new Set<() => void>();
const changed = () => {
  const next = context?.state === "running";
  if (next === ready) return;
  ready = next;
  for (const listener of listeners) listener();
};

/** Browsers allow sound only once someone used the page. */
function unlock(): void {
  if (typeof AudioContext === "undefined") return;
  if (!context) {
    context = new AudioContext();
    context.addEventListener("statechange", changed);
  }
  if (context.state === "suspended") void context.resume().catch(() => {});
  changed();
}
if (typeof window !== "undefined") {
  for (const type of ["pointerdown", "keydown"]) {
    window.addEventListener(type, unlock, { passive: true });
  }
}

/** Plays a sound now, as the answer to a click in the settings. */
export function previewSound(name: SoundName | RoomSoundName): void {
  unlock();
  if (context) playSound(context, name);
}

export function playRoomSound(name: RoomSoundName): void {
  if (context && ready && soundSettings.get().rooms) playSound(context, name);
}

/** Longer than any call rings. */
const RING_SECONDS = 60;
/** What a phone does with each round of the ringing: on and off, in ms. */
const SHAKES = Array.from({ length: 20 }, () => [500, 250, 500, 1350]).flat();

/**
 * Rings until the returned call, in one tab only: the others wait for its
 * turn to end, should it close. A page that nobody used yet stays silent
 * until someone does.
 */
export function ring(): () => void {
  const over = new AbortController();
  const { signal } = over;
  let asked = false;
  const begin = () => {
    if (asked || !context || !ready || !soundSettings.get().calls) return;
    asked = true;
    const play = playCallSound.bind(null, context, "ringing", RING_SECONDS);
    const start = () => {
      const stop = play();
      if ("vibrate" in navigator) navigator.vibrate(SHAKES);
      return new Promise<void>((done) => {
        signal.addEventListener("abort", () => {
          stop();
          if ("vibrate" in navigator) navigator.vibrate(0);
          done();
        });
      });
    };
    if (!("locks" in navigator)) void start();
    else {
      navigator.locks
        .request("power-chat:ringing", { signal }, start)
        .catch(() => undefined);
    }
  };
  begin();
  const stopWaiting = subscribe(begin);
  return () => {
    stopWaiting();
    over.abort();
  };
}

/** What one hears while it rings at the other end, until the returned call. */
export function playUntil(name: CallSoundName): () => void {
  if (!context || !ready) return () => undefined;
  return playCallSound(context, name, RING_SECONDS);
}

/** Holds the lock for a while, if no tab has it. */
function hold(ms: number): Promise<boolean> {
  if (!("locks" in navigator)) return Promise.resolve(true);
  return new Promise((answer) => {
    void navigator.locks.request(
      "power-chat:sound",
      { ifAvailable: true },
      (lock) => {
        answer(lock !== null);
        if (!lock) return;
        return new Promise<void>((release) => setTimeout(release, ms));
      },
    );
  });
}

export const chimer = createChimer({
  hold,
  play: () => {
    if (context && ready && !isPutAway()) {
      playSound(context, soundSettings.get().name);
    }
  },
});

export function useSoundSettings() {
  return useSyncExternalStore(soundSettings.subscribe, soundSettings.get);
}

/**
 * Another app is open on this phone, or its screen is off. The page is about
 * to be stopped there, so that notifications have to make the sound.
 */
const isPutAway = () => document.hidden && isHandheld();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  const stop = soundSettings.subscribe(listener);
  document.addEventListener("visibilitychange", listener);
  return () => {
    listeners.delete(listener);
    stop();
    document.removeEventListener("visibilitychange", listener);
  };
};
/** Whether this window would really make a sound for a message. */
export const canChime = (): boolean =>
  ready && soundSettings.get().on && !isPutAway();

export function useCanChime(): boolean {
  return useSyncExternalStore(subscribe, canChime);
}
