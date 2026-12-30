/** The sounds in this browser: its audio, its tabs, and its settings. */
import { useSyncExternalStore } from "react";
import { isHandheld } from "./active.js";
import { isOwnWindow } from "./own-window.js";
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
  // Stopped by the browser, such as while the computer slept.
  if (context.state !== "running") void context.resume().catch(() => {});
  changed();
}
/** How long a sound may be late, when the audio has to be woken for it. */
const WAKE_MS = 1_000;
async function wake(): Promise<AudioContext | null> {
  unlock();
  if (context && context.state !== "running") {
    await Promise.race([
      context.resume().catch(() => {}),
      new Promise((late) => setTimeout(late, WAKE_MS)),
    ]);
  }
  return context?.state === "running" ? context : null;
}
if (typeof window !== "undefined") {
  for (const type of ["pointerdown", "keydown"]) {
    window.addEventListener(type, unlock, { passive: true });
  }
  // They clicked on the way here, before this was loaded. The installed app may
  // open the chat without a click: most browsers let it sound all the same.
  if (navigator.userActivation?.hasBeenActive || isOwnWindow(window)) unlock();
}

/** Plays a sound now, as the answer to a click in the settings. */
export function previewSound(name: SoundName | RoomSoundName): void {
  unlock();
  if (context) playSound(context, name);
}

export function playRoomSound(name: RoomSoundName): void {
  if (context && ready && soundSettings.get().rooms) playSound(context, name);
}

/** As long as the server lets any call ring: `MAX_RING_MS` in its calls.ts. */
const RING_SECONDS = 75;
/** Until the other tabs have heard from the server that a call was taken. */
const HEARD_MS = 2_000;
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
          // Let go at once, the next tab would ring for a moment.
          setTimeout(done, HEARD_MS);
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

/** Holds a lock for a while, if no tab has it. */
function hold(turn: string, ms: number): Promise<boolean> {
  if (!("locks" in navigator)) return Promise.resolve(true);
  return new Promise((answer) => {
    void navigator.locks.request(
      `power-chat:sound:${turn}`,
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
    const { on, name } = soundSettings.get();
    if (!on || isPutAway()) return;
    void wake().then((awake) => awake && playSound(awake, name));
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
