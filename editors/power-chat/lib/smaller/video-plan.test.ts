import { describe, expect, it } from "vitest";
import {
  aboutSizes,
  frameFor,
  planVideo,
  PRESETS,
  sizesFor,
  stepsFor,
  surelyFits,
  type VideoFacts,
} from "./video-plan.js";
import { helpWith, loweredTo } from "./words.js";

const MB = 1024 * 1024;
/** 20 seconds from a phone: 1080p, 17 MBit a second. */
const phone: VideoFacts = {
  bytes: 42 * MB,
  duration: 20,
  width: 1920,
  height: 1080,
  codec: "avc",
  fps: 30,
  audio: { codec: "aac", rate: 128_000, channels: 2 },
};
/** 11 minutes of a screen. */
const screen: VideoFacts = {
  ...phone,
  bytes: 40 * MB,
  duration: 657,
  width: 1842,
  fps: 60,
  audio: { codec: "aac", rate: 190_000, channels: 2 },
};
/** Bytes of its pictures, as Chromium really makes them. */
const samples = {
  least: { "818x480@15": 2.2 * MB, "818x480@10": 2.1 * MB },
  natural: {
    "1842x1080@30": 16.1 * MB,
    "1842x1080@15": 13.5 * MB,
    "1228x720@30": 10.5 * MB,
    "1228x720@15": 9.1 * MB,
    "818x480@15": 4.6 * MB,
    "818x480@10": 3.9 * MB,
  },
};
type Asked = "smallest" | "small" | "hd" | "original";
const plan = (
  facts: Partial<VideoFacts>,
  size: Asked = "small",
  limit = 8 * MB,
  canEncode = true,
) => planVideo({ ...phone, ...facts }, size, limit, canEncode);
const encodes = (made: ReturnType<typeof planVideo>) => {
  if (made.do !== "encode") throw new Error(made.do);
  return made;
};

it("makes a phone's video 720p, 1080p or 480p, at most at the preset's rate", () => {
  const small = encodes(plan({}));
  expect(small).toMatchObject({ sound: null, lowered: {} });
  expect(small.step).toMatchObject({
    width: 1280,
    height: 720,
    rate: PRESETS.small.video,
  });
  expect(encodes(plan({}, "hd", 50 * MB)).step).toMatchObject({
    width: 1920,
    height: 1080,
    rate: PRESETS.hd.video,
  });
  expect(encodes(plan({}, "smallest")).step).toMatchObject({
    width: 854,
    height: 480,
  });
});

it("measures a standing video by its shorter side", () => {
  expect(frameFor(1080, 1920, PRESETS.small)).toEqual({
    width: 720,
    height: 1280,
  });
  expect(frameFor(2560, 1080, PRESETS.small)).toEqual({
    width: 1280,
    height: 540,
  });
});

it("never makes it larger than it is, and only even sides", () => {
  expect(frameFor(640, 361, PRESETS.hd)).toEqual({ width: 640, height: 362 });
  expect(encodes(plan({ width: 640, height: 360 })).step).toMatchObject({
    width: 640,
    height: 360,
  });
});

it("gives Small at most 30 pictures a second, and HD what it had", () => {
  expect(encodes(plan({ fps: 60 })).step).toMatchObject({ fps: 30 });
  expect(encodes(plan({ fps: 29.97 })).step).not.toHaveProperty("fps");
  expect(encodes(plan({ fps: 60 }, "hd", 50 * MB)).step).not.toHaveProperty(
    "fps",
  );
});

it("takes other sound into AAC, and AAC as it is unless it is large", () => {
  const audio = (codec: string, rate: number, channels = 2) =>
    encodes(plan({ audio: { codec, rate, channels } }, "small", 50 * MB)).sound;
  expect(audio("opus", 96_000)).toEqual({ rate: 128_000, isMono: false });
  expect(audio("aac", 320_000)).toEqual({ rate: 128_000, isMono: false });
  expect(audio("opus", 96_000, 1)).toEqual({ rate: 64_000, isMono: true });
  expect(audio("aac", 128_000)).toBeNull();
  expect(encodes(plan({ audio: null })).sound).toBeNull();
});

it("only writes anew what is small already", () => {
  const small = { bytes: 5 * MB, width: 1280, height: 720 };
  expect(plan(small)).toEqual({ do: "repack" });
  // Of another kind, larger, or with more pictures it isn't.
  expect(plan({ ...small, codec: "vp9" }).do).toBe("encode");
  expect(plan({ ...small, bytes: 7.9 * MB, fps: 60 }).do).toBe("encode");
  expect(plan({ ...small, width: 1920, height: 1080 }).do).toBe("encode");
});

describe("where the limit is tight", () => {
  it("lowers the rate of what a camera filmed a little, then the frame", () => {
    const fitted = encodes(plan({ duration: 45 }));
    expect(fitted.step.height).toBe(720);
    expect(fitted.room).toBeLessThan(fitted.natural);
    expect(fitted.lowered).not.toHaveProperty("lines");
    const longer = encodes(plan({ duration: 90, bytes: 190 * MB }));
    expect(longer.step).toMatchObject({ height: 480, pictures: 30 });
    expect(longer.lowered).toMatchObject({ lines: 480 });
    expect(longer.lowered).not.toHaveProperty("pictures");
  });

  it("gives a screen fewer pictures before it gets smaller", () => {
    const steps = stepsFor(screen, "small", true).map((step) => step.id);
    expect(steps).toEqual([
      "1228x720@30",
      "1228x720@15",
      "818x480@15",
      "818x480@10",
    ]);
    const made = (mb: number) =>
      encodes(planVideo(screen, "small", mb * MB, true, true, samples));
    expect(made(50)).toMatchObject({
      step: { id: "1228x720@30" },
      lowered: {},
    });
    expect(made(12)).toMatchObject({
      step: { id: "1228x720@15" },
      lowered: { pictures: 15, mono: true },
    });
    expect(made(8)).toMatchObject({
      step: { id: "818x480@15" },
      lowered: { pictures: 15, lines: 480, mono: true },
    });
  });

  it("says that a screen's smallest size has fewer pictures, too", () => {
    const { lowered } = encodes(
      planVideo(screen, "smallest", 50 * MB, true, true, samples),
    );
    expect(lowered).toEqual({ pictures: 15 });
  });

  it("goes by what samples say, not by the most it might take", () => {
    expect(planVideo(screen, "small", 8 * MB, true, true)).toMatchObject({
      do: "no",
    });
    expect(planVideo(screen, "small", 8 * MB, true, true, samples).do).toBe(
      "encode",
    );
  });

  it("takes less sound before it takes less of the picture", () => {
    const { sound } = encodes(
      planVideo(screen, "small", 20 * MB, true, true, samples),
    );
    expect(sound).toEqual({ rate: 96_000, isMono: false });
  });

  it("keeps room for the sound and what else is in the file", () => {
    const { room, sound } = encodes(
      planVideo(screen, "small", 8 * MB, true, true, samples),
    );
    const all = room + ((sound?.rate ?? 0) / 8) * screen.duration;
    expect(all).toBeLessThan(8 * MB);
    expect(all).toBeGreaterThan(7.5 * MB);
  });

  it("refuses only what doesn't fit in the smallest way, and says what would", () => {
    const longer = { ...screen, duration: 1156, bytes: 204 * MB };
    const no = planVideo(longer, "hd", 8 * MB, true, true, samples);
    if (no.do !== "no") throw new Error(no.do);
    expect(no.made).toBeGreaterThan(8 * MB);
    expect(no.fits).toBeLessThan(1156);
    expect(
      helpWith({ ...no, made: 12 * MB, fits: 750, duration: 1156 }, 8 * MB),
    ).toBe(
      "Made as small as it can be here, it would still have about 12 MB. About 12 of its 19 minutes would fit. Whoever runs this server can allow more than 8 MB (POWER_CHAT_MAX_FILE_MB).",
    );
  });

  it("doesn't ask an encoder for less than it can", () => {
    const stiff = { ...samples, least: { "818x480@15": 4.5 * MB } };
    expect(planVideo(screen, "small", 8 * MB, true, true, stiff)).toMatchObject(
      {
        step: { id: "818x480@10" },
      },
    );
  });

  it("doesn't say that it would have what the limit is", () => {
    const words = helpWith(
      { made: 8.1 * MB, guessed: true, fits: 860, duration: 891 },
      8.1 * MB,
    );
    expect(words).toContain(
      "still have a little more than 8.1 MB. About 14 of",
    );
  });

  it("doesn't promise a minute where only seconds would fit", () => {
    const no = { made: 12 * MB, duration: 1156 };
    expect(helpWith({ ...no, fits: 20.6 }, MB)).toContain(
      "About 20 seconds of its 19 minutes would fit.",
    );
    expect(helpWith({ ...no, fits: 60 }, MB)).toContain(
      "About 1 of its 19 minutes would fit.",
    );
  });

  it("says plainly what was lowered", () => {
    expect(loweredTo({ pictures: 15 })).toBe("15 pictures a second");
    expect(loweredTo({ pictures: 15, lines: 480, mono: true })).toBe(
      "480p, 15 pictures a second, sound in mono",
    );
    expect(loweredTo({})).toBe("");
  });
});

it("measures nothing where even the most bits would fit", () => {
  const [step] = stepsFor(phone, "small", false);
  expect(surelyFits(phone, step, 8 * MB)).toBe(true);
  expect(surelyFits({ ...phone, duration: 60 }, step, 8 * MB)).toBe(false);
});

it("says how large each size gets, and which is too large", () => {
  const about = aboutSizes(screen, true, samples, 10 * MB);
  expect(about.hd).toBeNull();
  expect(about.small).toBeGreaterThan(9 * MB);
  expect(about.smallest).toBeLessThan(10 * MB);
  expect(aboutSizes(screen, true, { natural: {}, least: {} }, 14 * MB)).toEqual(
    {},
  );
});

it("says it of each size that is offered, also where two come out alike", () => {
  const camera = { ...phone, width: 1280, height: 720, duration: 60 };
  const natural = { "1280x720@30": 12 * MB, "854x480@30": 5 * MB };
  const of = (limit: number) =>
    aboutSizes(camera, false, { natural, least: {} }, limit);
  expect(sizesFor(camera, true)).toEqual(["smallest", "small", "original"]);
  expect(of(20 * MB).small).toBeGreaterThan(12 * MB);
  expect(of(20 * MB).smallest).toBeLessThan(7 * MB);
  expect(of(4 * MB).small).toBeNull();
});

it("sends the original where the browser can't encode, if it fits", () => {
  expect(plan({ bytes: 6 * MB }, "small", 8 * MB, false)).toEqual({
    do: "repack",
  });
  expect(plan({}, "small", 8 * MB, false)).toEqual({ do: "no" });
  expect(plan({}, "original")).toMatchObject({ do: "no" });
  expect(plan({ bytes: 6 * MB }, "original")).toEqual({ do: "repack" });
});

it("offers HD and 480p only where they are something else", () => {
  expect(sizesFor(phone, true)).toEqual([
    "smallest",
    "small",
    "hd",
    "original",
  ]);
  expect(sizesFor({ ...phone, width: 1280, height: 720 }, true)).toEqual([
    "smallest",
    "small",
    "original",
  ]);
  expect(sizesFor({ ...phone, width: 854, height: 480 }, true)).toEqual([
    "small",
    "original",
  ]);
  expect(sizesFor(phone, false)).toEqual([]);
});
