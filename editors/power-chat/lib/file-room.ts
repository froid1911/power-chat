/**
 * How high a file or a page is in a message: as high as what is in it, up to
 * where it is folded. Until it is there, its size gives a guess, so that
 * little moves when it comes.
 */
import type { Attachment } from "./api.js";
import { kindOf } from "./file-kinds.js";
import { useTall } from "./narrow.js";

/** No more is shown of a long one until someone unfolds it. */
export const foldOf = (file: Attachment, tall: boolean): number =>
  kindOf(file) === "page" ? (tall ? 640 : 480) : tall ? 420 : 300;
export const useFold = (file: Attachment): number => foldOf(file, useTall());

/** It isn't folded for so little. */
const SPARE = 60;
/** A row of a table, about, and how much of a file it takes. */
const ROW = 33;
const ROW_BYTES = 14;

export const isFolded = (height: number, fold: number): boolean =>
  height > fold + SPARE;

function guess(file: Attachment): number {
  const { sizeBytes } = file;
  const kind = kindOf(file);
  // A chart or a few numbers; more than that is mostly higher than the fold.
  if (kind === "page") return sizeBytes <= 3_000 ? 300 : Infinity;
  if (kind === "table")
    return Math.max(2, Math.round(sizeBytes / ROW_BYTES)) * ROW;
  if (sizeBytes <= 80) return 68;
  if (sizeBytes <= 320) return 128;
  if (sizeBytes <= 900) return 208;
  return sizeBytes <= 1_500 ? 300 : Infinity;
}

/**
 * All of the last ones on the screen, by content. With another width they may
 * have become higher or lower: this is still the best guess until they say so.
 */
const heights = new Map<string, number>();
const MOST_KEPT = 300;

export const heightOf = (ref: string): number | undefined => heights.get(ref);

/** It turned out to be so high, all of it. */
export function keepHeight(ref: string, height: number): void {
  heights.delete(ref);
  heights.set(ref, height);
  const [oldest] = heights.keys();
  if (heights.size > MOST_KEPT) heights.delete(oldest);
}

/** The room that it takes, folded. */
export function roomFor(file: Attachment, fold: number): number {
  const height = heights.get(file.ref);
  if (height === undefined) return Math.min(fold, guess(file));
  return isFolded(height, fold) ? fold : height;
}
