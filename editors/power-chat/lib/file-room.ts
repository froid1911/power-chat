/**
 * How high the beginning of a file is in a message: as high as what is in it,
 * up to where it is folded. Until it is there, its size gives a guess, so that
 * little moves when it comes.
 */
import type { Attachment } from "./api.js";
import { kindOf } from "./file-kinds.js";

/** No more is shown of a long file until someone unfolds it. */
export const FILE_FOLDED = 300;
/** It isn't folded for so little. */
const SPARE = 60;
/** A row of a table, about, and how much of a file it takes. */
const ROW = 33;
const ROW_BYTES = 14;

export const isFolded = (height: number): boolean =>
  height > FILE_FOLDED + SPARE;

function guess(file: Attachment): number {
  const { sizeBytes } = file;
  if (kindOf(file) === "table") {
    const rows = Math.max(2, Math.round(sizeBytes / ROW_BYTES));
    return Math.min(FILE_FOLDED, rows * ROW);
  }
  if (sizeBytes <= 80) return 68;
  if (sizeBytes <= 320) return 128;
  if (sizeBytes <= 900) return 208;
  return FILE_FOLDED;
}

/** Of the last files on the screen, which take the same room when they return. */
const rooms = new Map<string, number>();
const MOST_KEPT = 300;

export const roomFor = (file: Attachment): number =>
  rooms.get(file.ref) ?? guess(file);

/** It turned out to be so high, all of it. */
export function keepRoom(ref: string, height: number): void {
  rooms.delete(ref);
  rooms.set(ref, isFolded(height) ? FILE_FOLDED : height);
  const [oldest] = rooms.keys();
  if (rooms.size > MOST_KEPT) rooms.delete(oldest);
}
