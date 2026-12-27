import { expect, it } from "vitest";
import type { Attachment } from "./api.js";
import {
  foldOf,
  heightOf,
  isFolded,
  keepHeight,
  roomFor,
} from "./file-room.js";

const file = (fileName: string, sizeBytes: number, ref = fileName) =>
  ({ ref, fileName, mimeType: "", sizeBytes }) as Attachment;

it("shows more where the window has room for it", () => {
  const [page, text] = [file("a.html", 1), file("a.txt", 1)];
  expect([foldOf(page, false), foldOf(page, true)]).toEqual([480, 640]);
  expect([foldOf(text, false), foldOf(text, true)]).toEqual([300, 420]);
});

it("guesses the height from the size", () => {
  const texts = [10, 200, 800, 1_200, 500_000].map((n) => file("a.txt", n));
  expect(texts.map((one) => roomFor(one, 420))).toEqual([
    68, 128, 208, 300, 420,
  ]);
  // Five short rows need more than 58 letters of a text do.
  expect(roomFor(file("a.csv", 58), 300)).toBe(132);
  expect(roomFor(file("a.csv", 5), 300)).toBe(66);
  expect(roomFor(file("a.csv", 5_000), 300)).toBe(300);
  // A chart is lower than an overview.
  expect(roomFor(file("a.html", 2_500), 640)).toBe(300);
  expect(roomFor(file("a.html", 14_000), 640)).toBe(640);
});

it("knows it once it was seen, wherever it is folded then", () => {
  const small = file("b.csv", 58);
  keepHeight(small.ref, 165);
  expect(roomFor(small, 300)).toBe(165);
  keepHeight(small.ref, 340);
  expect(roomFor(small, 300)).toBe(340);
  keepHeight(small.ref, 400);
  expect(roomFor(small, 300)).toBe(300);
  expect(roomFor(small, 420)).toBe(400);
  expect(heightOf(small.ref)).toBe(400);
});

it("doesn't fold a file for a line or two", () => {
  expect([165, 300, 360, 361].map((n) => isFolded(n, 300))).toEqual([
    false,
    false,
    false,
    true,
  ]);
});
