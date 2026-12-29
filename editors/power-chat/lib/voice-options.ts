/** How the microphone is treated on this device; kept in this browser. */
import type { Background } from "./background.js";
import { type Choice, LAYOUTS, tileCounts } from "./call-layout.js";
import { useSyncExternalStore } from "react";

export type VoiceOptions = { guard: boolean; denoise: boolean };

export type CallOptions = VoiceOptions &
  Choice & {
    microphone: string;
    speaker: string;
    volume: number;
    echo: boolean;
    gain: boolean;
    noise: boolean;
    camera: string;
    mirror: boolean;
    quality: "auto" | "1080" | "720" | "480" | "240";
    background: Background;
    joinMic: boolean;
    joinCamera: boolean;
    receive: "auto" | "small" | "sound";
    smooth: boolean;
    space: boolean;
  };

const KEY = "power-chat:voice-options";

/** A phone or tablet: its loudspeaker sits next to its microphone. */
export const isPhone = (
  nav:
    | Pick<Navigator, "userAgent" | "maxTouchPoints">
    | undefined = globalThis.navigator,
): boolean =>
  !!nav &&
  (/Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent) ||
    // An iPad says it is a Mac.
    (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1));

type Keep = Pick<Storage, "getItem" | "setItem">;

export function createVoiceOptions(phone: boolean, storage?: Keep) {
  let chosen: Partial<CallOptions> = {};
  try {
    const kept: unknown = JSON.parse(storage?.getItem(KEY) ?? "{}");
    if (kept && typeof kept === "object") {
      chosen = { ...kept };
      Reflect.deleteProperty(chosen, "route");
    }
  } catch {
    // Without storage, or with a broken entry: the defaults.
  }
  // Each is offered only where it helps; see docs/power-chat.md.
  const read = (): CallOptions => ({
    microphone: typeof chosen.microphone === "string" ? chosen.microphone : "",
    speaker: typeof chosen.speaker === "string" ? chosen.speaker : "",
    volume:
      typeof chosen.volume === "number" &&
      chosen.volume >= 0 &&
      chosen.volume <= 1
        ? chosen.volume
        : 1,
    echo: chosen.echo !== false,
    gain: chosen.gain !== false,
    noise: phone ? chosen.noise !== false : chosen.denoise !== false,
    camera: typeof chosen.camera === "string" ? chosen.camera : "",
    mirror: chosen.mirror !== false,
    quality:
      chosen.quality && ["1080", "720", "480", "240"].includes(chosen.quality)
        ? chosen.quality
        : "auto",
    background:
      typeof chosen.background === "string" ? chosen.background : "none",
    joinMic: chosen.joinMic === true,
    joinCamera: chosen.joinCamera === true,
    receive:
      chosen.receive === "sound" || chosen.receive === "small"
        ? chosen.receive
        : "auto",
    smooth: chosen.smooth === true,
    space: chosen.space === true,
    layout: LAYOUTS.find(({ id }) => id === chosen.layout)?.id ?? "auto",
    tiles:
      tileCounts(phone).find((count) => count === chosen.tiles) ??
      (phone ? 6 : 9),
    hideEmpty: chosen.hideEmpty === true,
    guard: phone && chosen.guard !== false,
    denoise: !phone && chosen.denoise !== false,
  });
  let value = read();
  const listeners = new Set<() => void>();
  return {
    phone,
    get: () => value,
    set(change: Partial<CallOptions>): void {
      chosen = { ...chosen, ...change };
      value = read();
      try {
        storage?.setItem(KEY, JSON.stringify(chosen));
      } catch {
        // Then it holds for this visit.
      }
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

const storage = (() => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
})();
export const voiceOptions = createVoiceOptions(isPhone(), storage);

export function useVoiceOptions(): CallOptions {
  return useSyncExternalStore(
    (listener) => voiceOptions.subscribe(listener),
    voiceOptions.get,
  );
}
