/**
 * Whether the mic and the headphones are off, for every chat in this page.
 * Kept outside the components: opening another drive closes the chat, and
 * coming back must not turn on a mic someone had turned off. A reload starts
 * over with the mic off, so that nobody is heard before they choose to be.
 */
import { useSyncExternalStore } from "react";

export type AudioSettings = { muted: boolean; deafened: boolean };

export function createAudioSettings() {
  let value: AudioSettings = { muted: true, deafened: false };
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(change: Partial<AudioSettings>): void {
      value = { ...value, ...change };
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const audioSettings = createAudioSettings();

export function useAudioSettings(): AudioSettings {
  return useSyncExternalStore(audioSettings.subscribe, audioSettings.get);
}
