/**
 * Writes videos with a place in them, without a browser: the pictures are no
 * pictures, but the files are real. Encoding, and that the result plays, only
 * a real browser shows.
 */
import {
  BufferSource,
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacket,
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
} from "mediabunny";
import { expect, it, onTestFinished, vi } from "vitest";
import { descriptionWithoutWords, withoutWords } from "./nal.js";
import { check, repack } from "./video.js";
import { work } from "./worker.js";

const latin = (text: string) =>
  Uint8Array.from(text, (letter) => letter.charCodeAt(0));
const PLACE = "+48.8584+002.2945/";
/** A picture, and before it "free words" in which some cars put the place. */
const unit = (...bytes: number[]) => [0, 0, 0, bytes.length, ...bytes];
const WORDS = unit(6, 5, PLACE.length, ...latin(PLACE), 0x80);
const PICTURE = unit(0x65, 1, 2, 3, 4);

const AVC = Uint8Array.from([
  ...[1, 0x42, 0xc0, 0x1e, 0xff, 0xe1, 0, 9],
  ...[0x67, 0x42, 0xc0, 0x1e, 0xd9, 0, 0xa0, 0x47, 0xc0],
  ...[1, 0, 4, 0x68, 0xce, 0x3c, 0x80],
]);

const FORMATS = {
  mp4: () => new Mp4OutputFormat({ fastStart: false }),
  mov: () => new MovOutputFormat({ fastStart: false }),
  mkv: () => new MkvOutputFormat(),
};

async function film({
  kind = "mp4",
  seconds = 4,
  sound = true,
  name = "film",
  extraSound = 0,
  isClear = false,
  from = 0,
  padding = 0,
  width = 640,
}: {
  kind?: keyof typeof FORMATS;
  seconds?: number;
  sound?: boolean;
  name?: string;
  /** Seconds that the sound goes on after the pictures. */
  extraSound?: number;
  /** One can see through it. */
  isClear?: boolean;
  /** The time of the first picture and the first sound, in seconds. */
  from?: number;
  /** Bytes that each picture has more. */
  padding?: number;
  width?: number;
} = {}): Promise<File> {
  const output = new Output({
    format: FORMATS[kind](),
    target: new BufferTarget(),
  });
  output.setMetadataTags({
    title: PLACE,
    comment: PLACE,
    ...(kind === "mkv"
      ? {}
      : { raw: { "©xyz": PLACE, "©mod": "Pixel 9", "©mak": "Google" } }),
  });
  const video = new EncodedVideoPacketSource("avc");
  const audio = new EncodedAudioPacketSource("aac");
  output.addVideoTrack(video, {
    rotation: 90,
    name: "Pixel 9",
    canBeTransparent: isClear,
  });
  if (sound) output.addAudioTrack(audio, { name: "Pixel 9" });
  await output.start();
  for (let i = 0; i < seconds * 10; i++) {
    const more = unit(0x65, ...new Array<number>(padding).fill(1));
    const data = Uint8Array.from([
      ...WORDS,
      ...PICTURE,
      ...(padding ? more : []),
    ]);
    const at = from + i / 10;
    await video.add(new EncodedPacket(data, "key", at, 0.1), {
      decoderConfig: {
        codec: "avc1.42c01e",
        codedWidth: width,
        codedHeight: (width / 16) * 9,
        description: AVC,
      },
    });
    if (sound)
      await audio.add(new EncodedPacket(latin("sound"), "key", at, 0.1), {
        decoderConfig: {
          codec: "mp4a.40.2",
          numberOfChannels: 2,
          sampleRate: 48_000,
          description: Uint8Array.from([0x11, 0x90]),
        },
      });
  }
  for (let i = 0; i < extraSound * 10; i++)
    await audio.add(
      new EncodedPacket(latin("sound"), "key", from + seconds + i / 10, 0.1),
    );
  await output.finalize();
  const type = { mp4: "video/mp4", mov: "video/quicktime", mkv: "" }[kind];
  return new File([output.target.buffer!], `${name}.${kind}`, { type });
}

const textOf = async (blob: Blob) =>
  new TextDecoder("latin1").decode(await blob.arrayBuffer());
const open = async (blob: Blob) =>
  new Input({
    formats: [MP4, QTFF, MATROSKA],
    source: new BufferSource(await blob.arrayBuffer()),
  });
const job = (file: File, limit = 8_000_000) => ({
  file,
  size: "small" as const,
  limit,
  blocked: [],
});

it.each(["mp4", "mov", "mkv"] as const)(
  "writes a video of kind %s anew without place, device and names",
  async (kind) => {
    const file = await film({ kind });
    expect(await textOf(file)).toContain("48.8584");
    expect(await textOf(file)).toContain("Pixel 9");
    const made = await repack(file);
    expect(made.container).toBe(kind);
    const text = await textOf(made.blob);
    expect(text).not.toContain("48.8584");
    expect(text).not.toContain("Pixel 9");
    expect(text).not.toContain("Google");
    await check(made.blob, file);

    const input = await open(made.blob);
    const video = (await input.getPrimaryVideoTrack())!;
    expect(await video.getRotation()).toBe(90);
    expect(await input.getPrimaryAudioTrack()).not.toBeNull();
    const first = await new EncodedPacketSink(video).getFirstPacket();
    expect([...first!.data]).toEqual(PICTURE);
  },
);

it("puts the index at the front, so it plays while it loads", async () => {
  const file = await film();
  const before = await textOf(file);
  expect(before.indexOf("moov")).toBeGreaterThan(before.indexOf("mdat"));
  const after = await textOf((await repack(file)).blob);
  expect(after.indexOf("moov")).toBeLessThan(after.indexOf("mdat"));
});

it("doesn't take a result that is shorter, or has lost its sound", async () => {
  const file = await film();
  await expect(check(await film({ seconds: 3 }), file)).rejects.toThrow();
  await expect(check(await film({ sound: false }), file)).rejects.toThrow();
  await expect(check(await film(), file)).resolves.toBeUndefined();
});

it("makes a video smaller whose first picture has a later time", async () => {
  vi.stubGlobal(
    "VideoEncoder",
    class {
      static isConfigSupported = (config: unknown) =>
        Promise.resolve({ supported: true, config });
    },
  );
  const lengths: number[] = [];
  let seconds = 4;
  vi.resetModules();
  vi.doMock("./video-encode.js", () => ({
    OverRoom: class extends Error {},
    looksStill: (_: unknown, _from: number, duration: number) => {
      lengths.push(duration);
      return Promise.resolve(false);
    },
    measure: () => Promise.resolve({ natural: {}, least: {} }),
    // As the real one does, it begins at zero.
    encodePictures: (_: unknown, _from: number, duration: number) => {
      lengths.push(duration);
      return Promise.resolve({
        packets: Array.from(
          { length: seconds * 10 },
          (_, i) =>
            new EncodedPacket(Uint8Array.from(PICTURE), "key", i / 10, 0.1),
        ),
        config: {
          codec: "avc1.42c01e",
          codedWidth: 640,
          codedHeight: 360,
          description: AVC,
        },
        rotation: 0,
        flip: false,
      });
    },
  }));
  onTestFinished(() => {
    vi.unstubAllGlobals();
    vi.doUnmock("./video-encode.js");
    vi.resetModules();
  });
  const { makeVideo } = await import("./video.js");
  for (const from of [0, 5]) {
    const file = await film({ from, padding: 200, width: 1920 });
    const outcome = await makeVideo(job(file), { onProgress: () => undefined });
    expect(outcome).toMatchObject({ as: "ready", isMp4: true, failed: false });
  }
  expect(lengths.map((length) => Math.round(length * 10) / 10)).toEqual([
    4, 4, 4, 4,
  ]);
  // One that lacks its end still isn't taken.
  seconds = 3;
  const file = await film({ from: 5, padding: 200, width: 1920 });
  const outcome = await makeVideo(job(file), { onProgress: () => undefined });
  expect(outcome).toMatchObject({ as: "ready", failed: true });
});

it("sends a video that fits as it is when it only gets larger", async () => {
  vi.stubGlobal(
    "VideoEncoder",
    class {
      static isConfigSupported = (config: unknown) =>
        Promise.resolve({ supported: true, config });
    },
  );
  class OverRoom extends Error {}
  const encodePictures = vi.fn(() => Promise.reject(new OverRoom()));
  vi.resetModules();
  vi.doMock("./video-encode.js", () => ({
    OverRoom,
    looksStill: () => Promise.resolve(false),
    measure: () => Promise.resolve({ natural: {}, least: {} }),
    encodePictures,
  }));
  onTestFinished(() => {
    vi.unstubAllGlobals();
    vi.doUnmock("./video-encode.js");
    vi.resetModules();
  });
  const { makeVideo } = await import("./video.js");
  const file = await film({ padding: 200, width: 1920 });
  const watch = { onProgress: () => undefined };
  const outcome = await makeVideo(job(file), watch);
  expect(encodePictures).toHaveBeenCalledTimes(2);
  if (outcome.as !== "ready") throw new Error(outcome.as);
  expect(outcome.isMp4).toBe(false);
  expect(await textOf(outcome.blob)).not.toContain("48.8584");
});

it("sends the original without its place where nothing can be encoded", async () => {
  const outcome = await work(job(await film({ kind: "mov" })));
  if (outcome.as !== "ready") throw new Error(outcome.as);
  expect(outcome.file.name).toBe("film.mp4");
  expect(outcome.file.type).toBe("video/mp4");
  expect(outcome.sizes).toEqual([]);
  expect(await textOf(outcome.file)).not.toContain("48.8584");
});

it("asks before it sends a video that nobody can read or write anew", async () => {
  const whole = await film();
  const cut = new File([whole.slice(0, whole.size / 2)], "cut.mp4", {
    type: "video/mp4",
  });
  expect(await work(job(cut))).toEqual({ as: "asks" });
  // Its index is whole, and tells of pictures that aren't there any more.
  const front = (await repack(await film({ seconds: 20 }))).blob;
  for (const part of [0.5, 0.7, 0.9]) {
    const some = new File([front.slice(0, front.size * part)], "some.mp4", {
      type: "video/mp4",
    });
    expect(await work(job(some))).toEqual({ as: "asks" });
  }
});

it("takes no video for cut off whose sound goes on after its pictures", async () => {
  for (const kind of ["mp4", "mkv"] as const) {
    const file = await film({ kind, extraSound: 3 });
    expect((await work(job(file))).as).toBe("ready");
  }
  const whole = await film({ kind: "mkv", seconds: 20, extraSound: 3 });
  const cut = new File([whole.slice(0, whole.size / 2)], "cut.mkv");
  expect(await work(job(cut))).toEqual({ as: "asks" });
});

it("leaves a video that one can see through as it is, if that can be sent", async () => {
  vi.stubGlobal(
    "VideoEncoder",
    class {
      static isConfigSupported = (config: unknown) =>
        Promise.resolve({ supported: true, config });
    },
  );
  onTestFinished(() => void vi.unstubAllGlobals());
  const sizesOf = async (isClear: boolean) => {
    const outcome = await work(job(await film({ kind: "mkv", isClear })));
    return outcome.as === "ready" && outcome.sizes;
  };
  expect(await sizesOf(false)).toEqual(["small", "original"]);
  expect(await sizesOf(true)).toEqual([]);
});

it("says how large it is when it doesn't fit", async () => {
  const file = await film();
  const outcome = await work(job(file, 1000));
  expect(outcome).toEqual({
    as: "no",
    sizes: [],
    why: "3 KB is too large. The most here is 1 KB.",
    help: "Whoever runs this server can allow more than 1 KB (POWER_CHAT_MAX_FILE_MB).",
  });
});

it("keeps what a video needs, and takes only free words out", () => {
  const timing = unit(6, 1, 1, 9, 0x80);
  const data = Uint8Array.from([...timing, ...WORDS, ...PICTURE]);
  expect([...withoutWords(data, "avc", 4)]).toEqual([...timing, ...PICTURE]);
  const same = Uint8Array.from(PICTURE);
  expect(withoutWords(same, "avc", 4)).toBe(same);
  // HEVC has a longer head, and other numbers.
  const hevc = [...unit(0x4e, 1, 5, 2, 7, 7, 0x80), ...unit(0x26, 1, 9)];
  expect([...withoutWords(Uint8Array.from(hevc), "hevc", 4)]).toEqual(
    unit(0x26, 1, 9),
  );
});

it("finds free words behind others that had to be written longer", () => {
  // Three bytes that say 0 0 1 are written 0 0 3 1, and counted as three.
  const mixed = unit(6, 1, 3, 0, 0, 3, 1, 5, 2, 7, 7, 0x80);
  const data = Uint8Array.from([...mixed, ...PICTURE]);
  expect([...withoutWords(data, "avc", 4)]).toEqual(PICTURE);
  // Nothing but such words is no picture, and they don't stay for that.
  expect(() => withoutWords(Uint8Array.from(WORDS), "avc", 4)).toThrow();
});

it("takes free words out of what stands before an HEVC video, too", () => {
  const list = (type: number, ...body: number[]) => [
    ...[0x80 | type, 0, 1],
    ...[0, body.length, ...body],
  ];
  const head = [...new Array<number>(21).fill(1), 3];
  const sets = [...list(32, 0x40, 1, 9), ...list(33, 0x42, 1, 9)];
  const words = list(39, 0x4e, 1, 5, PLACE.length, ...latin(PLACE), 0x80);
  const whole = Uint8Array.from([...head, 3, ...sets, ...words]);
  const clean = descriptionWithoutWords("hevc", whole) as Uint8Array;
  expect([...clean]).toEqual([...head, 2, ...sets]);
  expect(descriptionWithoutWords("avc", AVC)).toBe(AVC);
  expect(descriptionWithoutWords("hevc", undefined)).toBeUndefined();
});
