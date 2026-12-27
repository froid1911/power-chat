/**
 * What to do with a video of this size and rate: plain sums, apart from the
 * library that does it. Only video.ts loads this.
 */
import type { Size } from "./types.js";
import { stillTooLarge, tooLarge } from "./words.js";

export type VideoFacts = {
  bytes: number;
  /** Seconds. */
  duration: number;
  /** As it is shown, turned. */
  width: number;
  height: number;
  codec: string | null;
  /** Pictures a second, about. */
  fps: number;
  audio: { codec: string | null; rate: number; channels: number } | null;
};

/**
 * Bits a second for a full frame at 30 pictures a second. The guide asks
 * x264 for CRF 25 and 23, which comes to about this for what a phone films.
 * A browser's encoder takes a rate, not a CRF.
 */
export const PRESETS = {
  small: { short: 720, long: 1280, video: 2_000_000, audio: 128_000, fps: 30 },
  hd: { short: 1080, long: 1920, video: 4_500_000, audio: 192_000, fps: 60 },
} as const;

/** To fit the server's limit, the rate may go down to this part of it. */
const LEAST = 0.45;
/** What the file has besides, and an encoder that takes a little more. */
const ROOM = 0.93;

export type VideoPlan =
  /** Only written anew, without its place. */
  | { do: "repack" }
  | {
      do: "encode";
      width: number;
      height: number;
      /** Only where the original has more. */
      fps?: number;
      video: number;
      /** Null: the sound is taken as it is. */
      audio: number | null;
    }
  | { do: "no"; why: string };

const even = (length: number) => Math.max(2, Math.round(length / 2) * 2);

/** Fits the frame, lying or standing, and is never larger than it was. */
export function frameFor(
  width: number,
  height: number,
  preset: { short: number; long: number },
) {
  const scale = Math.min(
    1,
    preset.short / Math.min(width, height),
    preset.long / Math.max(width, height),
  );
  return { width: even(width * scale), height: even(height * scale) };
}

/** What can be chosen: HD only where it would be more than the small one. */
export function sizesFor(facts: VideoFacts, canEncode: boolean): Size[] {
  if (!canEncode) return [];
  const { small } = PRESETS;
  const isMore =
    Math.min(facts.width, facts.height) > small.short ||
    Math.max(facts.width, facts.height) > small.long;
  return isMore ? ["small", "hd", "original"] : ["small", "original"];
}

export function planVideo(
  facts: VideoFacts,
  size: Size,
  limit: number,
  canEncode: boolean,
): VideoPlan {
  const { bytes, duration, audio } = facts;
  const asIs: VideoPlan =
    bytes <= limit * 1.02
      ? { do: "repack" }
      : { do: "no", why: tooLarge(bytes, limit) };
  if (size === "original" || !canEncode || !(duration > 0)) return asIs;

  const preset = PRESETS[size];
  const frame = frameFor(facts.width, facts.height, preset);
  const fps = facts.fps > preset.fps * 1.05 ? preset.fps : undefined;
  const area = (frame.width * frame.height) / (preset.short * preset.long);
  // Half the pixels need more than half the bits, twice the pictures less
  // than twice.
  const wanted =
    preset.video *
    Math.min(1, area) ** 0.75 *
    (Math.max(30, fps ?? facts.fps) / 30) ** 0.5;
  const all = (bytes * 8) / duration;
  const sound = audio ? Math.min(audio.rate || preset.audio, all) : 0;
  const has = Math.max(1, all - sound);

  const isFull = frame.width >= facts.width - 1;
  if (
    facts.codec === "avc" &&
    isFull &&
    !fps &&
    has <= wanted * 1.25 &&
    bytes <= limit
  )
    return { do: "repack" };

  const most = audio && audio.channels < 2 ? preset.audio / 2 : preset.audio;
  const keeps = audio?.codec === "aac" && audio.rate <= most * 1.3;
  const soundRate = !audio ? 0 : keeps ? audio.rate : most;
  const best = Math.min(wanted, has);
  const fits = (limit * ROOM * 8) / duration - soundRate;
  const video = Math.round(Math.min(best, fits));
  if (video < Math.min(best, wanted * LEAST)) {
    if (bytes <= limit) return { do: "repack" };
    const least = ((wanted * LEAST + soundRate) * duration) / 8 / ROOM;
    return {
      do: "no",
      why:
        least < bytes
          ? stillTooLarge(bytes, least, limit, true)
          : tooLarge(bytes, limit),
    };
  }
  return {
    do: "encode",
    ...frame,
    ...(fps ? { fps } : {}),
    video,
    audio: !audio || keeps ? null : most,
  };
}
