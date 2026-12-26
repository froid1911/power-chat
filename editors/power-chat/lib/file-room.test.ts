import { expect, it } from "vitest";
import type { Attachment } from "./api.js";
import { FILE_FOLDED, isFolded, keepRoom, roomFor } from "./file-room.js";

const file = (fileName: string, sizeBytes: number, ref = fileName) =>
  ({ ref, fileName, mimeType: "", sizeBytes }) as Attachment;

it("guesses the height from the size", () => {
  const texts = [10, 200, 800, 5_000, 500_000].map((n) => file("a.txt", n));
  expect(texts.map(roomFor)).toEqual([68, 128, 208, 300, 300]);
  // Five short rows need more than 58 letters of a text do.
  expect(roomFor(file("a.csv", 58))).toBe(132);
  expect(roomFor(file("a.csv", 5))).toBe(66);
  expect(roomFor(file("a.csv", 5_000))).toBe(FILE_FOLDED);
});

it("knows it once it was seen", () => {
  const small = file("b.csv", 58);
  keepRoom(small.ref, 165);
  expect(roomFor(small)).toBe(165);
  keepRoom(small.ref, 340);
  expect(roomFor(small)).toBe(340);
  keepRoom(small.ref, 4_000);
  expect(roomFor(small)).toBe(FILE_FOLDED);
});

it("doesn't fold a file for a line or two", () => {
  expect([165, 300, 360, 361].map(isFolded)).toEqual([
    false,
    false,
    false,
    true,
  ]);
});
