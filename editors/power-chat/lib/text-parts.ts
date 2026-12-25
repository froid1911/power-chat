/** Long texts in parts, so that the browser lays out only those on the screen. */
import type { Piece } from "./readers/highlight.js";

export type Part = {
  pieces: Piece[];
  lines: number;
  /** The number of its first line. */
  from: number;
};

/** Cuts a text into parts of so many lines. A piece may go over several lines. */
export function partsOf(pieces: Piece[], size: number): Part[] {
  const parts: Part[] = [];
  let part: Part = { pieces: [], lines: 1, from: 1 };
  for (const piece of pieces) {
    const text = typeof piece === "string" ? piece : piece[1];
    let at = 0;
    for (;;) {
      const end = text.indexOf("\n", at);
      if (end === -1) break;
      if (part.lines === size) {
        const rest = text.slice(at, end);
        if (rest)
          part.pieces.push(typeof piece === "string" ? rest : [piece[0], rest]);
        parts.push(part);
        part = { pieces: [], lines: 1, from: part.from + size };
        at = end + 1;
        continue;
      }
      // As many lines at once as fit into this part.
      let last = end;
      part.lines++;
      while (part.lines < size) {
        const next = text.indexOf("\n", last + 1);
        if (next === -1) break;
        last = next;
        part.lines++;
      }
      const lines = text.slice(at, last + 1);
      part.pieces.push(typeof piece === "string" ? lines : [piece[0], lines]);
      at = last + 1;
    }
    const rest = text.slice(at);
    if (rest)
      part.pieces.push(typeof piece === "string" ? rest : [piece[0], rest]);
  }
  return [...parts, part];
}

/** Letters that take the room of two, as in Chinese and Japanese, and emoji. */
const WIDE =
  /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|[\ud83c-\ud83e]/g;

/** How many letters wide the longest line is. A tab takes up to four. */
export function longestLine(parts: Part[]): number {
  let longest = 0;
  let line = 0;
  for (const { pieces } of parts) {
    line = 0;
    for (const piece of pieces) {
      const text = typeof piece === "string" ? piece : piece[1];
      let at = 0;
      for (;;) {
        const end = text.indexOf("\n", at);
        const words = text.slice(at, end === -1 ? text.length : end);
        line += words.length + 3 * (words.split("\t").length - 1);
        line += words.match(WIDE)?.length ?? 0;
        longest = Math.max(longest, line);
        if (end === -1) break;
        line = 0;
        at = end + 1;
      }
    }
  }
  return longest;
}
