/**
 * Makes a video smaller with what the browser itself can encode, or writes it
 * anew as it is, without its place and device. The worker loads this, and
 * with it the library, only for a video.
 */
import {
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
  VideoSampleSink,
  WEBM,
  WebMOutputFormat,
} from "mediabunny";
import { lengthSize, withoutWords } from "./nal.js";
import type { Job, Outcome } from "./types.js";
import {
  planVideo,
  sizesFor,
  type VideoFacts,
  type VideoPlan,
} from "./video-plan.js";
import { NOT_SMALLER, renamed, stillTooLarge, tooLarge } from "./words.js";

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
  // Cut off: only what is left could be sent, and nobody would know.
  if (claimed !== null && claimed > duration + Math.max(0.5, duration * 0.02))
    throw new Error("A part of this video is missing.");
  return {
    bytes,
    duration,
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
): Promise<{ blob: Blob; container: Container }> {
  const into = container ?? (await containerOf(input));
  const output = new Output({
    format: formatOf(into),
    target: new BufferTarget(),
  });
  const videos = await input.getVideoTracks();
  const audios = await input.getAudioTracks();
  const primary = await tracksOf(input);
  const pumps: Array<{
    packets: AsyncGenerator<EncodedPacket, void>;
    add: (packet: EncodedPacket) => Promise<void>;
  }> = [];

  for (const track of videos) {
    const codec = await track.getCodec();
    if (track !== primary.video) continue;
    if (!codec) throw new Error("Nobody knows this kind of video.");
    const source = new EncodedVideoPacketSource(codec);
    const decoderConfig = (await track.getDecoderConfig()) ?? undefined;
    const size = lengthSize(codec, decoderConfig?.description);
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
    pumps.push({
      packets: new EncodedPacketSink(track).packets(),
      add: (packet) => source.add(packet, { decoderConfig }),
    });
  }
  if (pumps.length === 0) throw new Error("There is nothing in it.");

  await output.start();
  // Side by side, as a player reads them.
  const waiting: Array<(typeof pumps)[number] & { next: EncodedPacket }> = [];
  for (const pump of pumps) {
    const { value } = await pump.packets.next();
    if (value) waiting.push({ ...pump, next: value });
  }
  while (waiting.length > 0) {
    const first = waiting.reduce((a, b) =>
      a.next.timestamp <= b.next.timestamp ? a : b,
    );
    await first.add(first.next);
    const { value } = await first.packets.next();
    if (value) first.next = value;
    else waiting.splice(waiting.indexOf(first), 1);
  }
  await output.finalize();
  return {
    blob: new Blob([output.target.buffer!], { type: TYPES[into] }),
    container: into,
  };
}

const canDecode = (track: { canDecode(): Promise<boolean> }) =>
  track.canDecode().catch(() => false);

/** Throws unless the file opens, is as long as the original and has its sound. */
export const check = (made: Blob, was: Blob): Promise<void> =>
  reading(was, (before) => reading(made, (after) => compare(before, after)));

async function compare(before: Input, after: Input): Promise<void> {
  const [old, now] = [await tracksOf(before), await tracksOf(after)];
  const sameLength = async (
    a: typeof old.video | typeof old.audio,
    b: typeof old.video | typeof old.audio,
  ) => {
    if (!a !== !b) throw new Error("A part of it is missing.");
    if (!a || !b) return;
    const [long, short] = [
      await before.computeDuration([a]),
      await after.computeDuration([b]),
    ];
    if (!(Math.abs(long - short) <= SAME_LENGTH))
      throw new Error("It isn't as long as it was.");
  };
  await sameLength(old.video, now.video);
  await sameLength(old.audio, now.audio);
  if (!now.video || !(await canDecode(now.video))) return;
  // One picture from the beginning, and one from the end.
  const sink = new VideoSampleSink(now.video);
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
const encode = (file: File, plan: Encode, onProgress: (part: number) => void) =>
  reading(file, (input) => encoded(input, plan, onProgress));

async function encoded(
  input: Input,
  plan: Encode,
  onProgress: (part: number) => void,
): Promise<Blob> {
  const { audio } = await tracksOf(input);
  let sound = plan.audio;
  // What can't be read can still be taken as it is.
  if (audio && sound && (await audio.getCodec()) === "aac")
    if (!(await canDecode(audio))) sound = null;
  const channels = Math.min(2, (await audio?.getNumberOfChannels()) ?? 2);
  const sampleRate = Math.min(48_000, (await audio?.getSampleRate()) ?? 48_000);
  if (
    audio &&
    (sound || (await audio.getCodec()) !== "aac") &&
    !(await canEncodeAudio("aac", {
      numberOfChannels: channels,
      sampleRate,
      quality: new Quality({ bitrate: sound ?? 128_000 }),
    }))
  ) {
    // Firefox, and every browser on Linux, can't write AAC themselves.
    const { registerAacEncoder } = await import("@mediabunny/aac-encoder");
    registerAacEncoder();
  }
  const output = new Output({
    format: formatOf("mp4"),
    target: new BufferTarget(),
  });
  const conversion = await Conversion.init({
    input,
    output,
    tracks: "primary",
    video: {
      codec: "avc",
      width: plan.width,
      height: plan.height,
      fit: "fill",
      ...(plan.fps ? { frameRate: plan.fps } : {}),
      quality: new Quality({ bitrate: plan.video }),
      forceTranscode: true,
    },
    audio: sound
      ? {
          codec: "aac",
          numberOfChannels: channels,
          sampleRate,
          quality: new Quality({ bitrate: sound }),
          forceTranscode: true,
        }
      : { codec: "aac" },
    // Sound may begin a moment before the picture.
    copy: { shiftTolerance: 0.1 },
    tags: {},
    showWarnings: false,
  });
  if (!conversion.isValid || conversion.discardedTracks.length > 0)
    throw new Error("This browser can't read all of it.");
  conversion.onProgress = onProgress;
  await conversion.execute();
  return new Blob([output.target.buffer!], { type: TYPES.mp4 });
}

export async function makeVideo(
  job: Job,
  onProgress: (part: number) => void,
): Promise<Outcome> {
  const { file, limit } = job;
  let facts: VideoFacts | null;
  let isMov = false;
  try {
    [facts, isMov] = await reading(file, async (input) => [
      await factsOf(input, file.size),
      (await containerOf(input)) === "mov",
    ]);
  } catch (error) {
    console.warn("[power-chat] A video can't be read:", error);
    return { as: "asks" };
  }

  const goesAsMp4 = !job.blocked.includes("mp4");
  let canEncode = false;
  if (facts && goesAsMp4 && typeof VideoEncoder !== "undefined")
    canEncode = await canEncodeVideo("avc", {
      width: 1280,
      height: 720,
      quality: new Quality({ bitrate: 2_000_000 }),
    }).catch(() => false);
  const sizes = facts ? sizesFor(facts, canEncode) : [];
  const no = (why: string): Outcome => ({ as: "no", why, sizes });

  let note = job.note;
  let plan: VideoPlan =
    facts && !note
      ? planVideo(facts, job.size, limit, canEncode)
      : { do: "repack" };
  if (plan.do === "no") return no(plan.why);

  if (plan.do === "encode" && facts) {
    try {
      let made = await encode(file, plan, onProgress);
      if (made.size > limit) {
        // The encoder took more than it was given: once more, with less.
        plan = {
          ...plan,
          video: Math.round(plan.video * 0.9 * (limit / made.size)),
        };
        made = await encode(file, plan, onProgress);
      }
      if (made.size < file.size * 0.95) {
        // The library writes the tracks' names, which can name the device.
        made = (await repack(made, "mp4")).blob;
        await check(made, file);
        if (made.size > limit)
          return no(stillTooLarge(file.size, made.size, limit));
        return {
          as: "ready",
          file: new File([made], renamed(file.name, "mp4"), {
            type: TYPES.mp4,
          }),
          sizes,
        };
      }
    } catch (error) {
      console.warn("[power-chat] A video wasn't made smaller:", error);
      note = NOT_SMALLER;
    }
  }

  // More than this, and only smaller it could have been sent.
  if (file.size > limit * 1.02) return no(tooLarge(file.size, limit));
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
    if (packed.blob.size > limit) return no(tooLarge(packed.blob.size, limit));
    return {
      as: "ready",
      file: new File(
        [packed.blob],
        intoMp4 ? renamed(file.name, "mp4") : file.name,
        // As the browser named it, so it is shown as it was before.
        { type: intoMp4 ? TYPES.mp4 : file.type || TYPES[packed.container] },
      ),
      sizes,
      note,
    };
  } catch (error) {
    console.warn("[power-chat] A video can't be written anew:", error);
    return { as: "asks" };
  }
}
