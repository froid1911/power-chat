import { expect, it } from "vitest";
import {
  frameFor,
  planVideo,
  PRESETS,
  sizesFor,
  type VideoFacts,
} from "./video-plan.js";
import { stillTooLarge } from "./words.js";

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
const plan = (
  facts: Partial<VideoFacts>,
  size: "small" | "hd" | "original" = "small",
  limit = 8 * MB,
  canEncode = true,
) => planVideo({ ...phone, ...facts }, size, limit, canEncode);

it("makes a phone's video 720p, or 1080p, at the preset's rate", () => {
  expect(plan({})).toEqual({
    do: "encode",
    width: 1280,
    height: 720,
    video: PRESETS.small.video,
    audio: null,
  });
  expect(plan({}, "hd", 50 * MB)).toMatchObject({
    width: 1920,
    height: 1080,
    video: PRESETS.hd.video,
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
  expect(plan({ width: 640, height: 360 })).toMatchObject({
    width: 640,
    height: 360,
  });
});

it("gives Small at most 30 pictures a second, and HD what it had", () => {
  expect(plan({ fps: 60 })).toMatchObject({ fps: 30 });
  expect(plan({ fps: 29.97 })).not.toHaveProperty("fps");
  expect(plan({ fps: 60 }, "hd", 50 * MB)).not.toHaveProperty("fps");
});

it("takes other sound into AAC, and AAC as it is unless it is large", () => {
  const audio = (codec: string, rate: number, channels = 2) =>
    plan({ audio: { codec, rate, channels } });
  expect(audio("opus", 96_000)).toMatchObject({ audio: 128_000 });
  expect(audio("aac", 320_000)).toMatchObject({ audio: 128_000 });
  expect(audio("opus", 96_000, 1)).toMatchObject({ audio: 64_000 });
  expect(plan({ audio: null })).toMatchObject({ audio: null });
});

it("only writes anew what is small already", () => {
  const small = { bytes: 5 * MB, width: 1280, height: 720 };
  expect(plan(small)).toEqual({ do: "repack" });
  // Of another kind, larger, or with more pictures it isn't.
  expect(plan({ ...small, codec: "vp9" }).do).toBe("encode");
  expect(plan({ ...small, bytes: 7.9 * MB, fps: 60 }).do).toBe("encode");
  expect(plan({ ...small, width: 1920, height: 1080 }).do).toBe("encode");
});

it("lowers the rate a little to fit what the server takes", () => {
  const fitted = plan({ duration: 45 });
  if (fitted.do !== "encode") throw new Error(fitted.do);
  expect(fitted.video).toBeLessThan(PRESETS.small.video);
  expect(((fitted.video + 128_000) * 45) / 8).toBeLessThan(8 * MB);
});

it("says both sizes when even the small one is too large", () => {
  const plan120 = plan({ duration: 120, bytes: 250 * MB });
  expect(plan120).toMatchObject({ do: "no", guessed: true });
  if (plan120.do !== "no") return;
  expect(stillTooLarge(250 * MB, plan120.made ?? 0, 8 * MB, true)).toBe(
    "250 MB, and still about 16 MB made smaller. The most here is 8 MB.",
  );
});

it("sends the original where the browser can't encode, if it fits", () => {
  expect(plan({ bytes: 6 * MB }, "small", 8 * MB, false)).toEqual({
    do: "repack",
  });
  expect(plan({}, "small", 8 * MB, false)).toEqual({ do: "no" });
  expect(plan({}, "original")).toMatchObject({ do: "no" });
  expect(plan({ bytes: 6 * MB }, "original")).toEqual({ do: "repack" });
});

it("offers HD only where that is more", () => {
  expect(sizesFor(phone, true)).toEqual(["small", "hd", "original"]);
  expect(sizesFor({ ...phone, width: 1280, height: 720 }, true)).toEqual([
    "small",
    "original",
  ]);
  expect(sizesFor(phone, false)).toEqual([]);
});
