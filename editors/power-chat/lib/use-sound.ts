/** The sounds in this browser: its audio, its tabs, and its settings. */
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import {
  createChimer,
  createRoomWatch,
  createSoundSettings,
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
    if (context && ready) playSound(context, soundSettings.get().name);
  },
});

/** Sounds as people come to and leave the voice room this window is in. */
export function useRoomSounds(
  me: string,
  room: string | null,
  online: Array<{ userId: string; voiceChannelId: string | null }>,
): void {
  const watch = useMemo(() => createRoomWatch(me), [me]);
  const last = useRef<string | null>(null);
  useEffect(() => {
    // Oneself, at once: the server's list takes a moment.
    if (last.current !== room) playRoomSound(room === null ? "leave" : "join");
    last.current = room;
    const change = watch.update(room, online);
    if (change) playRoomSound(change);
  }, [watch, room, online]);
}

export function useSoundSettings() {
  return useSyncExternalStore(soundSettings.subscribe, soundSettings.get);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  const stop = soundSettings.subscribe(listener);
  return () => {
    listeners.delete(listener);
    stop();
  };
};
/** Whether this window would really make a sound for a message. */
export function useCanChime(): boolean {
  return useSyncExternalStore(subscribe, () => ready && soundSettings.get().on);
}
