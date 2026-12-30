import { expect, it, onTestFinished, vi } from "vitest";
import {
  bestDrawing,
  drawnSize,
  drawsAnew,
  type Facts,
  isDrawn,
  isLossless,
  isWorthIt,
  makePicture,
} from "./picture.js";

const facts = (change: Partial<Facts>): Facts => ({
  kind: "jpeg",
  bytes: 4_000_000,
  width: 4000,
  height: 3000,
  moving: false,
  ...change,
});

it("draws a photo at most 2048 pixels long, and never larger than it is", () => {
  expect(drawnSize(4000, 3000)).toEqual({ width: 2048, height: 1536 });
  expect(drawnSize(3000, 4000)).toEqual({ width: 1536, height: 2048 });
  expect(drawnSize(800, 600)).toEqual({ width: 800, height: 600 });
});

it("leaves alone what moves, what is small, and what no phone could unfold", () => {
  expect(drawsAnew(facts({}))).toBe(true);
  expect(drawsAnew(facts({ kind: "gif" }))).toBe(false);
  expect(drawsAnew(facts({ kind: "webp", moving: true }))).toBe(false);
  expect(drawsAnew(facts({ width: 1600, height: 1200, bytes: 200_000 }))).toBe(
    false,
  );
  expect(drawsAnew(facts({ width: 1600, height: 1200, bytes: 900_000 }))).toBe(
    true,
  );
  expect(drawsAnew(facts({ width: 3000, height: 200, bytes: 90_000 }))).toBe(
    true,
  );
  expect(drawsAnew(facts({ width: 16_000, height: 12_000 }))).toBe(false);
});

it("tells a screenshot from a photo by its even areas", () => {
  const side = 40;
  const pixels = (value: (x: number, y: number) => number) =>
    new Uint8ClampedArray(
      Array.from({ length: side * side }, (_, i) => {
        const v = value(i % side, Math.floor(i / side));
        return [v, v, v, 255];
      }).flat(),
    );
  expect(
    isDrawn(
      pixels((x) => (x % 10 ? 250 : 20)),
      side,
    ),
  ).toBe(true);
  expect(
    isDrawn(
      pixels((x, y) => (x * 37 + y * 91) % 251),
      side,
    ),
  ).toBe(false);
});

it("lets a screenshot keep its pixels unless they cost too much", () => {
  const [small, large, less] = [
    { size: 700_000 },
    { size: 4_000_000 },
    { size: 500_000 },
  ];
  expect(bestDrawing(small, less)).toBe(small);
  expect(bestDrawing(large, less)).toBe(less);
  expect(bestDrawing(large, { size: 3_500_000 })).toBe(large);
  expect(bestDrawing(large, null)).toBe(large);
});

it("keeps the original unless the new file gains something", () => {
  expect(isWorthIt({ size: 990 }, { size: 1000 })).toBe(false);
  expect(isWorthIt({ size: 500 }, { size: 1000 })).toBe(true);
});

it("sees whether a WebP has lost anything, whatever stands before its pixels", () => {
  const webp = (...parts: Array<[string, number]>) =>
    Uint8Array.from([
      ...new Uint8Array(12),
      ...parts.flatMap(([name, length]) => [
        ...new TextEncoder().encode(name),
        ...[length & 255, length >> 8, 0, 0],
        ...new Uint8Array(length + (length % 2)),
      ]),
    ]);
  expect(isLossless(webp(["VP8X", 10], ["ICCP", 455], ["VP8L", 9]))).toBe(true);
  expect(isLossless(webp(["VP8X", 10], ["ICCP", 456], ["VP8 ", 9]))).toBe(
    false,
  );
});

it("keeps every row of a narrow screenshot that is a little too tall", async () => {
  const [width, height] = [1000, 2049];
  const written: Array<{ height: number; quality: number }> = [];
  vi.stubGlobal("createImageBitmap", () =>
    Promise.resolve({ width, height, close: () => undefined }),
  );
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      constructor(
        readonly width: number,
        readonly height: number,
      ) {}
      getContext = () => ({
        save: () => undefined,
        restore: () => undefined,
        beginPath: () => undefined,
        rect: () => undefined,
        clip: () => undefined,
        drawImage: () => undefined,
        getImageData: (_x: number, _y: number, w: number, h: number) => ({
          data: new Uint8ClampedArray(w * h * 4),
        }),
      });
      convertToBlob = ({ quality }: { quality: number }) => {
        written.push({ height: this.height, quality });
        const webp = new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8L\0\0\0\0");
        return Promise.resolve(new Blob([webp], { type: "image/webp" }));
      };
    },
  );
  onTestFinished(() => void vi.unstubAllGlobals());
  const file = new File([new Uint8Array(400_000)], "a.png");
  const job = { file, size: "small" as const, limit: 8_000_000, blocked: [] };
  expect((await makePicture(job, "png")).as).toBe("ready");
  // What loses nothing is written from all rows, the other from fewer.
  expect(written).toEqual([
    { height: 2049, quality: 1 },
    { height: 2048, quality: 0.92 },
  ]);
});
