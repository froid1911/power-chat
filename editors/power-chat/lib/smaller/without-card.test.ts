import { afterEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { withoutCard } from "./without-card.js";
import { notHere } from "./words.js";

afterEach(() => vi.unstubAllGlobals());
const says = (supported: boolean | Error) => {
  const asked: unknown[] = [];
  return {
    asked,
    isConfigSupported: (config: object) => {
      asked.push(config);
      return supported instanceof Error
        ? Promise.reject(supported)
        : Promise.resolve({ supported });
    },
  };
};
const on = (userAgent: string) => vi.stubGlobal("navigator", { userAgent });
const SOFTWARE = { hardwareAcceleration: "prefer-software" };

it("leaves the graphics card alone on a computer", async () => {
  on("Mozilla/5.0 (X11; Linux x86_64) Chrome/159.0.0.0 Safari/537.36");
  const coder = says(true);
  expect(await withoutCard(coder, { codec: "avc1.640033" })).toEqual(SOFTWARE);
  expect(coder.asked).toEqual([{ codec: "avc1.640033", ...SOFTWARE }]);
});

it("takes what there is where a browser has no other way", async () => {
  on("Mozilla/5.0 (Macintosh) Version/20.0 Safari/605.1.15");
  expect(await withoutCard(says(false), {})).toEqual({});
  expect(await withoutCard(says(new TypeError("What?")), {})).toEqual({});
});

it("lets a phone do it as it is made for", async () => {
  on("Mozilla/5.0 (Linux; Android 17) Chrome/159.0.0.0 Mobile Safari/537.36");
  const coder = says(true);
  expect(await withoutCard(coder, {})).toEqual({});
  expect(coder.asked).toEqual([]);
});

it("is the only way to the pictures of a video", () => {
  for (const file of ["video.ts", "video-encode.ts"])
    expect(readFileSync(new URL(file, import.meta.url), "utf8")).not.toContain(
      "new VideoSampleSink(",
    );
});

it("doesn't blame the size when the browser couldn't do it", () => {
  const said = notHere(126 * 1024 ** 2, 50 * 1024 ** 2);
  expect(said).toContain("This browser couldn't make it smaller");
  expect(said).not.toContain("too large");
});
