/**
 * Has the browser's own encoder make a video's pictures anew. Only video.ts
 * loads this.
 *
 * The encoder gets the decoder's frames as they are and scales them itself:
 * that takes a tenth of the time of drawing each one on a canvas. What isn't
 * needed for the pictures a second goes before that.
 */
import {
  EncodedPacket,
  EncodedPacketSink,
  type InputVideoTrack,
  type VideoSample,
} from "mediabunny";
import type { Step } from "./video-plan.js";
import type { Measured } from "./types.js";
import {
  type Clip,
  createBudget,
  LOWEST,
  spanFor,
  wholeOf,
} from "./video-rate.js";
import { picturesOf, withoutCard } from "./without-card.js";

/**
 * Seconds from one whole picture to the next. On a screen they are most of
 * what it takes, and a player gets from one to the next quickly.
 */
const KEY_EVERY = { still: 30, moving: 5 };
const keyEvery = (isStill: boolean) =>
  isStill ? KEY_EVERY.still : KEY_EVERY.moving;
/** Samples of so many seconds, from so many places: a quarter of it at most. */
const CLIPS = 6;
const CLIP_SECONDS = 4;
const SAMPLED = 0.25;

const swaps = (rotation: number) => rotation % 180 !== 0;

async function configFor(
  step: Step,
  isStill: boolean,
  isTurned: boolean,
): Promise<VideoEncoderConfig> {
  const level = Math.min(step.width, step.height) > 720 ? "2a" : "20";
  const config = {
    width: isTurned ? step.height : step.width,
    height: isTurned ? step.width : step.height,
    framerate: step.pictures,
    bitrate: step.rate,
    bitrateMode: "variable" as const,
    latencyMode: "quality" as const,
    avc: { format: "avc" as const },
    // Chromium's own encoder then looks for what only moved, and for what is
    // the same: text takes half the bytes.
    ...(isStill ? { contentHint: "text" } : {}),
  };
  const profiles = ["6400", "4d00", "42e0"].map((profile) => ({
    ...config,
    codec: `avc1.${profile}${level}`,
  }));
  for (const whole of profiles) {
    const way = await withoutCard(VideoEncoder, whole);
    if (way.hardwareAcceleration) return { ...whole, ...way };
  }
  for (const whole of profiles) {
    const answer = await VideoEncoder.isConfigSupported(whole).catch(
      () => null,
    );
    if (answer?.supported) return whole;
  }
  throw new Error("This browser can't write H.264 of this size.");
}

/** Whether this browser's encoder scales, as it should; once for all. */
let scales: Promise<boolean> | undefined;
async function tryScaling(): Promise<boolean> {
  const canvas = new OffscreenCanvas(256, 256);
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.fillStyle = "#000";
  context.fillRect(0, 0, 128, 256);
  context.fillStyle = "#fff";
  context.fillRect(128, 0, 128, 256);
  let seen = false;
  let way = {};
  const decoder = new VideoDecoder({
    output: (frame) => {
      context.fillStyle = "#f00";
      context.fillRect(0, 0, 256, 256);
      context.drawImage(frame, 0, 0);
      const isWhole = frame.displayWidth === 128;
      frame.close();
      const at = (x: number) => context.getImageData(x, 64, 1, 1).data;
      seen = isWhole && at(20)[1] < 60 && at(108)[1] > 195;
    },
    error: () => undefined,
  });
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (meta?.decoderConfig)
        decoder.configure({ ...meta.decoderConfig, ...way });
      decoder.decode(chunk);
    },
    error: () => undefined,
  });
  const config = {
    codec: "avc1.42e01f",
    width: 128,
    height: 128,
    bitrate: 500_000,
    framerate: 30,
    avc: { format: "avc" as const },
  };
  way = await withoutCard(VideoEncoder, config);
  encoder.configure({ ...config, ...way });
  const frame = new VideoFrame(canvas, { timestamp: 0 });
  encoder.encode(frame, { keyFrame: true });
  frame.close();
  await encoder.flush();
  await decoder.flush();
  encoder.close();
  decoder.close();
  return seen;
}

/**
 * Whether frames can go to the encoder as they are. Others are drawn first:
 * HDR and unusual colours, which would come out wrong.
 */
async function goesAsIs(sample: VideoSample): Promise<boolean> {
  const { primaries, transfer, matrix, fullRange } = sample.colorSpace;
  if (
    (sample.format !== "I420" && sample.format !== "NV12") ||
    matrix !== "bt709" ||
    (primaries !== null && primaries !== "bt709") ||
    (transfer !== null && transfer !== "bt709") ||
    fullRange === true
  )
    return false;
  scales ??= tryScaling().catch(() => false);
  return scales;
}

/** Draws a frame in the size of a step, upright. */
const draw = async (
  sample: VideoSample,
  { width, height }: Step,
): Promise<VideoSample> => {
  const { timestamp, duration } = sample;
  const drawn = await sample.transform({ width, height, fit: "fill" });
  drawn.setTimestamp(timestamp);
  drawn.setDuration(duration);
  return drawn;
};

/** One encoder. What it writes goes to `onPacket`. */
async function start(
  step: Step,
  isStill: boolean,
  how: { asIs: boolean; rotation: number },
  onPacket: (packet: EncodedPacket, meta?: EncodedVideoChunkMetadata) => void,
) {
  const config = await configFor(
    step,
    isStill,
    how.asIs && swaps(how.rotation),
  );
  const state: { error?: Error } = {};
  const encoder = new VideoEncoder({
    output: (chunk, meta) =>
      onPacket(EncodedPacket.fromEncodedChunk(chunk), meta),
    error: (error) => {
      state.error = error;
    },
  });
  encoder.configure(config);
  let rate = step.rate;
  return {
    async take(sample: VideoSample, keyFrame: boolean) {
      if (state.error) throw state.error;
      const frame = sample.toVideoFrame();
      encoder.encode(frame, { keyFrame });
      frame.close();
      while (encoder.encodeQueueSize > 4 && encoder.state === "configured")
        await new Promise((resolve) => {
          encoder.addEventListener("dequeue", resolve, { once: true });
          setTimeout(resolve, 200);
        });
    },
    /** Small changes aren't worth a new start. */
    setRate(next: number) {
      if (Math.abs(next / rate - 1) < 0.1) return;
      rate = next;
      encoder.configure({ ...config, bitrate: rate });
    },
    async finish() {
      if (!state.error) await encoder.flush();
      this.close();
      if (state.error) throw state.error;
    },
    close() {
      if (encoder.state !== "closed") encoder.close();
    },
  };
}

/**
 * Of the pictures in each slot only the last one, so that what a screen shows
 * after a change isn't lost; the first of all at once. Each keeps its time.
 */
export async function* thinned<
  T extends { timestamp: number; close: () => void },
>(samples: AsyncIterable<T>, fps: number | undefined): AsyncGenerator<T> {
  if (!fps) {
    yield* samples;
    return;
  }
  let held: T | null = null;
  let slot: number | null = null;
  try {
    for await (const sample of samples) {
      const next = Math.floor(sample.timestamp * fps + 1e-3);
      if (slot === null) {
        slot = next;
        yield sample;
        continue;
      }
      const before: T | null = held;
      held = sample;
      if (next > slot) {
        slot = next;
        if (before) yield before;
      } else before?.close();
    }
    if (held) {
      const last: T = held;
      held = null;
      yield last;
    }
  } finally {
    held?.close();
  }
}

/** Bytes of each span of seconds in the original; that reads no pictures. */
async function weights(track: InputVideoTrack, from: number, span: number) {
  const spans: Array<number | undefined> = [];
  const sink = new EncodedPacketSink(track);
  for await (const packet of sink.packets(undefined, undefined, {
    metadataOnly: true,
  })) {
    const i = Math.max(0, Math.floor((packet.timestamp - from) / span));
    spans[i] = (spans[i] ?? 0) + packet.byteLength;
  }
  return Array.from(spans, (bytes) => bytes ?? 0);
}

const places = (duration: number) => {
  const seconds = Math.min(
    CLIP_SECONDS,
    duration / CLIPS,
    Math.max(1, (duration * SAMPLED) / CLIPS),
  );
  return Array.from({ length: CLIPS }, (_, i) => ({
    at: (duration * (i + 0.5)) / CLIPS - seconds / 2,
    seconds,
  }));
};

/** The part of a picture that is just the same a quarter of a second later. */
const SAME = 0.6;

/**
 * Whether little moves, as on a screen: most of it doesn't change at all. A
 * camera's picture always does a little.
 */
export async function looksStill(
  track: InputVideoTrack,
  from: number,
  duration: number,
): Promise<boolean> {
  const canvas = new OffscreenCanvas(320, 180);
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.imageSmoothingEnabled = false;
  const pixels = async (at: number) => {
    const sample = await (await picturesOf(track)).getSample(from + at);
    if (!sample) return null;
    sample.draw(context, 0, 0, 320, 180);
    sample.close();
    return new Uint32Array(context.getImageData(0, 0, 320, 180).data.buffer);
  };
  const parts: number[] = [];
  for (const { at } of places(duration)) {
    const [a, b] = [await pixels(at), await pixels(at + 0.25)];
    if (!a || !b) continue;
    let same = 0;
    for (let i = 0; i < a.length; i++) if (a[i] === b[i]) same++;
    parts.push(same / a.length);
  }
  parts.sort((a, b) => a - b);
  return (parts[Math.floor(parts.length / 2)] ?? 0) >= SAME;
}

type Watching = { signal?: AbortSignal; onPart: (part: number) => void };

/** Makes a few seconds from several places in every way there is. */
export async function measure(
  track: InputVideoTrack,
  from: number,
  duration: number,
  steps: Step[],
  isStill: boolean,
  { signal, onPart }: Watching,
): Promise<Pick<Measured, "natural" | "least">> {
  const was = await weights(track, from, 1);
  const between = (at: number, seconds: number) =>
    was
      .slice(
        Math.floor(at),
        Math.max(Math.floor(at) + 1, Math.round(at + seconds)),
      )
      .reduce((a, b) => a + b, 0);
  const all = was.reduce((a, b) => a + b, 0);
  // The last ways are tried with next to nothing, too: under what an encoder
  // takes then it can't go.
  const tight = steps
    .filter(({ size }) => size === "smallest")
    .map((step) => ({ ...step, rate: LOWEST }));
  const clips = new Map<Step, Clip[]>(
    [...steps, ...tight].map((step) => [step, []]),
  );
  const rotation = await track.getRotation();
  for (const [i, { at, seconds }] of places(duration).entries()) {
    const ways = [];
    try {
      const start0 = from + at;
      const samples = (await picturesOf(track)).samples(
        start0,
        start0 + seconds,
      );
      let isFirst = true;
      let asIs = false;
      for await (const sample of samples) {
        // Several ways have the same frame; drawing it takes the most time.
        const drawn = new Map<number, VideoSample>();
        try {
          signal?.throwIfAborted();
          if (isFirst) {
            isFirst = false;
            asIs = await goesAsIs(sample);
            const how = { asIs, rotation };
            for (const [step, own] of clips) {
              const clip = {
                seconds,
                was: between(at, seconds),
                bytes: 0,
                key: 0,
              };
              own.push(clip);
              const encoder = await start(step, isStill, how, (packet) => {
                if (clip.key) clip.bytes += packet.byteLength;
                else clip.key = packet.byteLength;
              });
              ways.push({ step, encoder, slot: -1 });
            }
          }
          for (const way of ways) {
            const slot = Math.floor(
              (sample.timestamp - start0) * (way.step.fps ?? 1000) + 1e-3,
            );
            if (slot <= way.slot && way.slot >= 0) continue;
            const { width } = way.step;
            if (!asIs && !drawn.has(width))
              drawn.set(width, await draw(sample, way.step));
            await way.encoder.take(drawn.get(width) ?? sample, way.slot < 0);
            way.slot = Math.max(0, slot);
          }
        } finally {
          sample.close();
          for (const each of drawn.values()) each.close();
        }
      }
      for (const { encoder } of ways) await encoder.finish();
    } finally {
      for (const { encoder } of ways) encoder.close();
    }
    onPart((i + 1) / CLIPS);
  }
  const wholes = (list: Step[]) =>
    Object.fromEntries(
      list.map((step) => [
        step.id,
        wholeOf(clips.get(step)!, duration, all, keyEvery(isStill)),
      ]),
    );
  return { natural: wholes(steps), least: wholes(tight) };
}

/** It already takes more than there is room for, and isn't done. */
export class OverRoom extends Error {}

export type Pictures = {
  packets: EncodedPacket[];
  config: VideoDecoderConfig;
  /** How they have to be turned to be shown. */
  rotation: 0 | 90 | 180 | 270;
  flip: boolean;
};

/** Makes all pictures anew, in step with the time they had. */
export async function encodePictures(
  track: InputVideoTrack,
  from: number,
  duration: number,
  plan: { step: Step; room: number; natural: number },
  isStill: boolean,
  { signal, onPart }: Watching,
): Promise<Pictures> {
  const { step } = plan;
  const seconds = spanFor(duration);
  const was = await weights(track, from, seconds);
  const budget = createBudget(was, {
    ...plan,
    most: step.rate,
    span: seconds,
  });
  const [rotation, flip] = [await track.getRotation(), await track.getFlip()];
  const packets: EncodedPacket[] = [];
  let bytes = 0;
  let config: VideoDecoderConfig | undefined;
  const stream = { isAnother: false };
  const onPacket = (
    packet: EncodedPacket,
    meta?: EncodedVideoChunkMetadata,
  ) => {
    const now = meta?.decoderConfig;
    if (now && !config) config = now;
    else if (now && !sameBytes(now.description, config?.description))
      stream.isAnother = true;
    packets.push(packet);
    bytes += packet.byteLength;
  };
  let encoder: Awaited<ReturnType<typeof start>> | undefined;
  let asIs = false;
  let mayRestart = false;
  let rate = step.rate;
  let span = -1;
  let key = -Infinity;
  const samples = (await picturesOf(track)).samples(from);
  try {
    for await (const sample of thinned(samples, step.fps)) {
      try {
        signal?.throwIfAborted();
        if (stream.isAnother)
          throw new Error("The encoder began another stream.");
        sample.setTimestamp(Math.max(0, sample.timestamp - from));
        const at = sample.timestamp;
        const begin = (rate: number) =>
          start({ ...step, rate }, isStill, { asIs, rotation }, onPacket);
        const now = Math.floor(at / seconds);
        if (now > span) {
          span = now;
          // The file may still fit by a hair, but not with much left to do.
          if (bytes > plan.room * 1.02) throw new OverRoom();
          rate = budget.rateFor(span, bytes);
          mayRestart ||= budget.isIgnored;
          encoder?.setRate(rate);
        }
        const isKey = at - key >= keyEvery(isStill) - 1e-3;
        if (isKey) {
          key = at;
          // Firefox doesn't take another rate while it runs, only at a start.
          if (encoder && mayRestart) {
            await encoder.finish();
            encoder = await begin(rate);
            mayRestart = false;
          }
        }
        if (!encoder) {
          asIs = await goesAsIs(sample);
          encoder = await begin(rate);
        }
        if (asIs) await encoder.take(sample, isKey);
        else {
          const drawn = await draw(sample, step);
          try {
            await encoder.take(drawn, isKey);
          } finally {
            drawn.close();
          }
        }
        onPart(Math.min(1, at / duration));
      } finally {
        sample.close();
      }
    }
    if (!encoder) throw new Error("It has no pictures.");
    await encoder.finish();
  } finally {
    encoder?.close();
  }
  if (!config || stream.isAnother)
    throw new Error("The encoder wrote nothing whole.");
  return {
    packets,
    config,
    // What was drawn is upright already.
    rotation: asIs ? rotation : 0,
    flip: asIs && flip,
  };
}

function sameBytes(
  a?: AllowSharedBufferSource,
  b?: AllowSharedBufferSource,
): boolean {
  const bytes = (it?: AllowSharedBufferSource) =>
    !it
      ? new Uint8Array()
      : ArrayBuffer.isView(it)
        ? new Uint8Array(it.buffer, it.byteOffset, it.byteLength)
        : new Uint8Array(it);
  const [one, other] = [bytes(a), bytes(b)];
  return (
    one.length === other.length && one.every((byte, i) => byte === other[i])
  );
}
