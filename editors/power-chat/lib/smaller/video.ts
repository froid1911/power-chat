/**
 * Makes a video smaller with what the browser itself can encode, or writes it
 * anew as it is, without its place and device. The worker loads this, and
 * with it the library, only for a video.
 */
import {
  AudioSample,
  BlobSource,
  BufferTarget,
  canEncodeAudio,
  canEncodeVideo,
  Conversion,
  EncodedAudioPacketSource,
  type EncodedPacket,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  MATROSKA,
  MkvOutputFormat,
  MovOutputFormat,
  MP4,
  Mp4OutputFormat,
  Output,
  QTFF,
  Quality,
  WEBM,
  WebMOutputFormat,
} from "mediabunny";
import { descriptionWithoutWords, lengthSize, withoutWords } from "./nal.js";
import type { Job, Measured, TooLarge, VideoOutcome, Watch } from "./types.js";
import {
  encodePictures,
  OverRoom,
  looksStill,
  measure,
  type Pictures,
} from "./video-encode.js";
import {
  aboutSizes,
  planVideo,
  type Sound,
  sizesFor,
  stepsFor,
  surelyFits,
  type VideoFacts,
  type VideoPlan,
} from "./video-plan.js";
import { picturesOf } from "./without-card.js";

const FORMATS = [MP4, QTFF, WEBM, MATROSKA];
/** Two files are as long as each other up to this, in seconds. */
const SAME_LENGTH = 0.35;

/** Opens a file for as long as it is needed. */
async function reading<T>(
  blob: Blob,
  read: (input: Input) => Promise<T>,
): Promise<T> {
  // It reads the file in parts, and keeps 8 MB of it at most.
  const input = new Input({ formats: FORMATS, source: new BlobSource(blob) });
  try {
    return await read(input);
  } finally {
    input.dispose();
  }
}

/** Only the first of each kind is what a player shows. */
async function tracksOf(input: Input) {
  const video = await input.getPrimaryVideoTrack();
  const audio = await input.getPrimaryAudioTrack();
  return { video, audio };
}

async function factsOf(
  input: Input,
  bytes: number,
): Promise<VideoFacts | null> {
  const { video, audio } = await tracksOf(input);
  if (!video) return null;
  const duration = await input.computeDuration([video]);
  const claimed = await input.getDurationFromMetadata([video]);
  const isLess = (there: number) =>
    claimed !== null && claimed > there + Math.max(0.5, there * 0.02);
  // Cut off: only what is left could be sent, and nobody would know. WebM and
  // Matroska claim one length for all, and the sound may be the longest.
  const isForAll = [WEBM, MATROSKA].includes(await input.getFormat());
  if (isLess(duration) && !(isForAll && !isLess(await input.computeDuration())))
    throw new Error("A part of this video is missing.");
  return {
    bytes,
    duration: duration - (await beginOf(input)),
    width: await video.getDisplayWidth(),
    height: await video.getDisplayHeight(),
    codec: await video.getCodec(),
    fps: (await video.computeFrameRateMetrics({ targetPacketCount: 120 }))
      .bestGuessFrameRate,
    audio: audio && {
      codec: await audio.getCodec(),
      rate: (await audio.computePacketStats(200)).averageBitrate,
      channels: await audio.getNumberOfChannels(),
    },
  };
}

const TYPES = {
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mkv: "video/x-matroska",
};
type Container = keyof typeof TYPES;

const formatOf = (container: Container) =>
  container === "mp4"
    ? new Mp4OutputFormat({ fastStart: "in-memory" })
    : container === "mov"
      ? new MovOutputFormat({ fastStart: "in-memory" })
      : container === "webm"
        ? new WebMOutputFormat()
        : new MkvOutputFormat();

async function containerOf(input: Input): Promise<Container> {
  const format = await input.getFormat();
  if (format === QTFF) return "mov";
  if (format === WEBM) return "webm";
  return format === MATROSKA ? "mkv" : "mp4";
}

/**
 * The same pictures and sounds in a new file. Nothing else gets into it: no
 * place, no device, no names of tracks, no tracks of other kinds.
 */
export const repack = (blob: Blob, container?: Container) =>
  reading(blob, (input) => copied(input, container));

async function copied(
  input: Input,
  container?: Container,
  /** What takes the place of its own pictures and sound. */
  made?: { pictures: Pictures; sound?: Input; from: number },
): Promise<{ blob: Blob; container: Container }> {
  const into = container ?? (await containerOf(input));
  const output = new Output({
    format: formatOf(into),
    target: new BufferTarget(),
  });
  const videos = made ? [] : await input.getVideoTracks();
  const audios = made
    ? [await (made.sound ?? input).getPrimaryAudioTrack()].filter((a) => !!a)
    : await input.getAudioTracks();
  const primary = await tracksOf(input);
  const pumps: Array<{
    packets: { next: () => Promise<IteratorResult<EncodedPacket, unknown>> };
    add: (packet: EncodedPacket) => Promise<void>;
  }> = [];

  if (made) {
    const { packets, config, rotation, flip } = made.pictures;
    const source = new EncodedVideoPacketSource("avc");
    const each = packets.values();
    output.addVideoTrack(source, { rotation, flip });
    pumps.push({
      packets: { next: () => Promise.resolve(each.next()) },
      add: (packet) => source.add(packet, { decoderConfig: config }),
    });
  }
  for (const track of videos) {
    const codec = await track.getCodec();
    if (track !== primary.video) continue;
    if (!codec) throw new Error("Nobody knows this kind of video.");
    const source = new EncodedVideoPacketSource(codec);
    const config = await track.getDecoderConfig();
    const description = descriptionWithoutWords(codec, config?.description);
    const decoderConfig = config ? { ...config, description } : undefined;
    const size = lengthSize(codec, description);
    output.addVideoTrack(source, {
      rotation: await track.getRotation(),
      flip: await track.getFlip(),
    });
    pumps.push({
      packets: new EncodedPacketSink(track).packets(),
      add: (packet) =>
        source.add(
          size && (codec === "avc" || codec === "hevc")
            ? packet.clone({ data: withoutWords(packet.data, codec, size) })
            : packet,
          { decoderConfig },
        ),
    });
  }
  for (const track of audios) {
    const codec = await track.getCodec();
    if (!codec) {
      if (track === primary.audio)
        throw new Error("Nobody knows this kind of sound.");
      continue;
    }
    const source = new EncodedAudioPacketSource(codec);
    const decoderConfig = (await track.getDecoderConfig()) ?? undefined;
    output.addAudioTrack(source);
    // Sound that is taken as it is begins where the pictures do.
    const later = made && !made.sound ? made.from : 0;
    pumps.push({
      packets: new EncodedPacketSink(track).packets(),
      add: async (packet) => {
        const timestamp = packet.timestamp - later;
        if (later > 0 && timestamp < 0) return;
        await source.add(later ? packet.clone({ timestamp }) : packet, {
          decoderConfig,
        });
      },
    });
  }
  if (pumps.length === 0) throw new Error("There is nothing in it.");

  await output.start();
  // Side by side, as a player reads them.
  const waiting: Array<(typeof pumps)[number] & { next: EncodedPacket }> = [];
  for (const pump of pumps) {
    const { value, done } = await pump.packets.next();
    if (!done) waiting.push({ ...pump, next: value });
  }
  while (waiting.length > 0) {
    const first = waiting.reduce((a, b) =>
      a.next.timestamp <= b.next.timestamp ? a : b,
    );
    await first.add(first.next);
    const { value, done } = await first.packets.next();
    if (!done) first.next = value;
    else waiting.splice(waiting.indexOf(first), 1);
  }
  await output.finalize();
  return {
    blob: new Blob([output.target.buffer!], { type: TYPES[into] }),
    container: into,
  };
}

/**
 * What writes AAC where the browser can't: Firefox, and every browser on
 * Linux. The bundler has it import a helper, and under Connect's rules a
 * worker in Firefox may not load that; a page may.
 */
class NeedsPage extends Error {}
let isAacLoaded = false;
async function loadAac(): Promise<void> {
  try {
    (await import("@mediabunny/aac-encoder")).registerAacEncoder();
    isAacLoaded = true;
  } catch (error) {
    if ("WorkerGlobalScope" in globalThis) throw new NeedsPage();
    throw error;
  }
}

const canDecode = (track: { canDecode(): Promise<boolean> }) =>
  track.canDecode().catch(() => false);

/**
 * Throws unless the file opens, is as long as the original and has its sound.
 * One that was encoded begins at zero, whenever the original does.
 */
export const check = (
  made: Blob,
  was: Blob,
  isEncoded = false,
): Promise<void> =>
  reading(was, (before) =>
    reading(made, async (after) =>
      compare(before, after, isEncoded ? await beginOf(before) : 0),
    ),
  );

async function compare(
  before: Input,
  after: Input,
  from: number,
): Promise<void> {
  const [old, now] = [await tracksOf(before), await tracksOf(after)];
  const sameLength = async (
    a: typeof old.video | typeof old.audio,
    b: typeof old.video | typeof old.audio,
  ) => {
    if (!a !== !b) throw new Error("A part of it is missing.");
    if (!a || !b) return;
    const [long, short] = [
      (await before.computeDuration([a])) - from,
      await after.computeDuration([b]),
    ];
    if (!(Math.abs(long - short) <= SAME_LENGTH))
      throw new Error("It isn't as long as it was.");
  };
  await sameLength(old.video, now.video);
  await sameLength(old.audio, now.audio);
  if (!now.video || !(await canDecode(now.video))) return;
  // One picture from the beginning, and one from the end.
  const sink = await picturesOf(now.video);
  const [start, end] = [
    await now.video.getFirstTimestamp(),
    await after.computeDuration([now.video]),
  ];
  for (const at of [start, Math.max(start, end - 0.2)]) {
    const sample = await sink.getSample(at);
    if (!sample) throw new Error("It doesn't show anything.");
    sample.close();
  }
}

type Encode = Extract<VideoPlan, { do: "encode" }>;

/** The first moment that is shown; what has a time before zero isn't. */
const beginOf = async (input: Input) => {
  const { video, audio } = await tracksOf(input);
  return Math.max(
    0,
    await input.getFirstTimestamp([video, audio].filter((track) => !!track)),
  );
};

/**
 * Noise that nobody hears, 100 dB down. The AAC encoder that comes along never
 * comes back from some sounds whose high tones are missing, as in what a
 * browser tab played; with it there is a little of every tone.
 */
function withNoise(sample: AudioSample): AudioSample {
  const { numberOfChannels, sampleRate, timestamp } = sample;
  const format = { format: "f32", planeIndex: 0 } as const;
  const data = new Float32Array(sample.allocationSize(format) / 4);
  sample.copyTo(data, format);
  for (let i = 0; i < data.length; i++) data[i] += (Math.random() - 0.5) * 2e-5;
  return new AudioSample({
    data,
    format: "f32",
    numberOfChannels,
    sampleRate,
    timestamp,
  });
}
/** Milliseconds after which sound that gets no further is given up. */
const STUCK_MS = 20_000;

/** The sound anew, in a file of its own; null: it is taken as it is. */
const soundOf = (file: File, wanted: Sound, signal?: AbortSignal) =>
  reading(file, async (input): Promise<Blob | null> => {
    const { audio } = await tracksOf(input);
    if (!audio) return null;
    const isAac = (await audio.getCodec()) === "aac";
    // What can't be read can still be taken as it is.
    if (isAac && (!wanted || !(await canDecode(audio)))) return null;
    const numberOfChannels = wanted?.isMono
      ? 1
      : Math.min(2, await audio.getNumberOfChannels());
    const sampleRate = Math.min(48_000, await audio.getSampleRate());
    const quality = new Quality({ bitrate: wanted?.rate ?? 128_000 });
    const config = { numberOfChannels, sampleRate, quality };
    if (!isAacLoaded && !(await canEncodeAudio("aac", config))) await loadAac();
    const output = new Output({
      format: formatOf("mp4"),
      target: new BufferTarget(),
    });
    const conversion = await Conversion.init({
      input,
      output,
      tracks: "primary",
      video: { discard: true },
      audio: {
        codec: "aac",
        ...config,
        forceTranscode: true,
        ...(isAacLoaded ? { process: withNoise } : {}),
      },
      trim: { start: await beginOf(input) },
      tags: {},
      showWarnings: false,
    });
    if (!conversion.isValid)
      throw new Error("This browser can't read all of it.");
    const stop = () => void conversion.cancel();
    signal?.addEventListener("abort", stop);
    const sound = { isStuck: false };
    const giveUp = () => {
      sound.isStuck = true;
      stop();
    };
    let timer = setTimeout(giveUp, STUCK_MS);
    conversion.onProgress = () => {
      clearTimeout(timer);
      timer = setTimeout(giveUp, STUCK_MS);
    };
    try {
      signal?.throwIfAborted();
      await conversion.execute();
    } catch (error) {
      if (!sound.isStuck || !isAac) throw error;
      return null;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
    }
    return new Blob([output.target.buffer!], { type: TYPES.mp4 });
  });

/** Tells how far it is, and from that how long it still takes. */
function telling({ onProgress }: Watch) {
  const began = performance.now();
  return (part: number) => {
    const seconds = (performance.now() - began) / 1000;
    const isKnown = part > 0.01 && seconds > 2;
    onProgress({
      part,
      ...(isKnown ? { left: (seconds / part) * (1 - part) } : {}),
    });
  };
}

async function encode(
  file: File,
  { duration }: VideoFacts,
  plan: Encode,
  isStill: boolean,
  watch: Watch,
): Promise<Blob> {
  // One that fails ends the other.
  const both = new AbortController();
  const { signal } = both;
  const stop = () => both.abort();
  watch.signal?.addEventListener("abort", stop);
  try {
    watch.signal?.throwIfAborted();
    const tell = telling(watch);
    const pictures = reading(file, async (input) => {
      const { video } = await tracksOf(input);
      const from = await beginOf(input);
      const end = (await input.computeDuration([video!])) - from;
      return {
        from,
        pictures: await encodePictures(video!, from, end, plan, isStill, {
          signal,
          onPart: (part) => tell(part * 0.99),
        }),
      };
    });
    const [sound, made] = await Promise.all([
      soundOf(file, plan.sound, signal),
      pictures,
    ]);
    if (!(duration > 0)) throw new Error("It has no length.");
    return await reading(file, async (input) => {
      if (!sound) return (await copied(input, "mp4", made)).blob;
      return reading(
        sound,
        async (other) =>
          (await copied(input, "mp4", { ...made, sound: other })).blob,
      );
    });
  } finally {
    watch.signal?.removeEventListener("abort", stop);
    stop();
  }
}

const NOTHING: Measured = { isStill: false, natural: {}, least: {} };

/** What samples of it say; nothing where that isn't needed. */
const look = (
  file: File,
  facts: VideoFacts,
  { size, limit }: Job,
  hasHd: boolean,
  watch: Watch,
): Promise<Measured> =>
  reading(file, async (input) => {
    const { video } = await tracksOf(input);
    const from = await beginOf(input);
    const { signal } = watch;
    const tell = (part: number) => watch.onProgress({ part, doing: "looks" });
    tell(0);
    const isStill = await looksStill(video!, from, facts.duration);
    tell(0.2);
    if (size === "original") return { ...NOTHING, isStill };
    const [first] = stepsFor(facts, size, isStill);
    if (surelyFits(facts, first, limit)) return { ...NOTHING, isStill };
    const steps = stepsFor(facts, hasHd ? "hd" : "small", isStill);
    const samples = await measure(
      video!,
      from,
      facts.duration,
      steps,
      isStill,
      {
        signal,
        onPart: (part) => tell(0.2 + part * 0.8),
      },
    );
    return { isStill, ...samples };
  });

export async function makeVideo(job: Job, watch: Watch): Promise<VideoOutcome> {
  const { file, limit } = job;
  let facts: VideoFacts | null;
  let isMov = false;
  let isClear = false;
  try {
    [facts, isMov, isClear] = await reading(file, async (input) => [
      await factsOf(input, file.size),
      (await containerOf(input)) === "mov",
      (await (await tracksOf(input)).video?.canBeTransparent()) ?? false,
    ]);
  } catch (error) {
    console.warn("[power-chat] A video can't be read:", error);
    return { as: "asks" };
  }

  const goesAsMp4 = !job.blocked.includes("mp4");
  // H.264 would paint black what one can see through.
  const keepsKind = isClear && file.size <= limit;
  let canEncode = false;
  if (facts && goesAsMp4 && !keepsKind && typeof VideoEncoder !== "undefined")
    canEncode = await canEncodeVideo("avc", {
      width: 1280,
      height: 720,
      quality: new Quality({ bitrate: 2_000_000 }),
    }).catch(() => false);
  const sizes = facts ? sizesFor(facts, canEncode) : [];
  const willEncode = canEncode && job.size !== "original" && !job.note;
  let failed = false;
  let measured = NOTHING;
  if (facts && willEncode && facts.duration > 0)
    try {
      const known = job.measured;
      const { isStill } = known ?? measured;
      const [first] = stepsFor(facts, job.size as "small", isStill);
      const isKnown =
        known && (first.id in known.natural || surelyFits(facts, first, limit));
      measured = isKnown
        ? known
        : await look(file, facts, job, sizes.includes("hd"), watch);
    } catch (error) {
      watch.signal?.throwIfAborted();
      console.warn("[power-chat] No samples of a video could be made:", error);
    }
  const isKnown = measured !== NOTHING;
  const about =
    facts && Object.keys(measured.natural).length > 0
      ? aboutSizes(facts, measured.isStill, measured, limit)
      : undefined;
  const more = { sizes, about, measured: isKnown ? measured : undefined };
  const no = (why: TooLarge = {}): VideoOutcome => ({
    as: "no",
    ...more,
    failed: failed || job.note !== undefined,
    ...why,
  });

  const planWith = (samples: Measured): VideoPlan =>
    facts && !job.note
      ? planVideo(facts, job.size, limit, canEncode, samples.isStill, samples)
      : { do: "repack" };
  let plan = planWith(measured);
  if (plan.do === "no") {
    const { made, guessed, fits } = plan;
    return no({ made, guessed, fits, duration: facts?.duration });
  }

  if (plan.do === "encode" && facts) {
    watch.onProgress({ part: 0, sizes, about });
    try {
      const { isStill } = measured;
      const attempt = (how: Encode) =>
        encode(file, facts, how, isStill, watch).catch((error: unknown) => {
          if (error instanceof OverRoom) return null;
          throw error;
        });
      let made = await attempt(plan);
      if (!made || made.size > limit) {
        // The encoder took more than it was given: once more, the next way
        // down, or with less where there is none.
        const next = planWith({
          ...measured,
          natural: { ...measured.natural, [plan.step.id]: Infinity },
        });
        plan = next.do === "encode" ? next : { ...plan, room: plan.room * 0.9 };
        made = await attempt(plan);
        if (!made && file.size > limit) {
          const { duration } = facts;
          return no({ made: limit * 1.01, fits: duration * 0.9, duration });
        }
      }
      if (made && made.size < file.size * 0.95) {
        await check(made, file, true);
        if (made.size > limit) return no({ made: made.size });
        const { lowered } = plan;
        return {
          as: "ready",
          blob: made,
          isMp4: true,
          ...more,
          failed,
          lowered,
        };
      }
    } catch (error) {
      if (error instanceof NeedsPage) return { as: "page", measured };
      watch.signal?.throwIfAborted();
      console.warn("[power-chat] A video wasn't made smaller:", error);
      failed = true;
    }
  }

  // More than this, and only smaller it could have been sent.
  if (file.size > limit * 1.02) return no();
  // What only plays on some devices as MOV plays on all as MP4.
  const intoMp4 =
    isMov &&
    goesAsMp4 &&
    job.size !== "original" &&
    facts?.codec === "avc" &&
    (!facts.audio || facts.audio.codec === "aac");
  try {
    const packed = await repack(file, intoMp4 ? "mp4" : undefined);
    await check(packed.blob, file);
    if (packed.blob.size > limit) return no();
    return {
      as: "ready",
      blob: packed.blob,
      isMp4: intoMp4,
      ...more,
      failed,
    };
  } catch (error) {
    console.warn("[power-chat] A video can't be written anew:", error);
    return { as: "asks" };
  }
}
