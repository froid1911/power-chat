/** Which cells of a large table are on the screen, and what its columns are called. */
import type { Cell } from "./readers/sheet.js";

export const textIn = (cell: Cell | undefined): string =>
  typeof cell === "object" ? cell[0] : (cell ?? "");
/** A letter for each way in which it isn't plain. */
export const lookOf = (cell: Cell | undefined): string =>
  typeof cell === "object" ? cell[1] : "";

/** Where each column begins, and where the last one ends. */
export function lefts(widths: number[]): number[] {
  const at = [0];
  for (const width of widths) at.push(at[at.length - 1] + width);
  return at;
}

export type Range = { from: number; to: number };

/** The rows that a screen shows, with some to spare; `to` isn't among them. */
export const within = (
  top: number,
  height: number,
  each: number,
  count: number,
  spare: number,
): Range => {
  const from = Math.max(0, Math.floor(top / each) - spare);
  return {
    from: Math.min(from, count),
    to: Math.min(count, Math.ceil((top + height) / each) + spare),
  };
};

/** The columns that a screen shows. They differ in width, so it looks for them. */
export function drawnCells(
  at: number[],
  left: number,
  width: number,
  spare: number,
): Range {
  const count = at.length - 1;
  const first = at.findLastIndex((begins) => begins <= left);
  const after = at.findIndex((begins) => begins >= left + width);
  return {
    from: Math.max(0, first - spare),
    to: after === -1 ? count : Math.min(count, after + spare),
  };
}

/** The name of a column in Excel: A to Z, then AA. */
export function columnName(column: number): string {
  let name = "";
  for (let rest = column + 1; rest > 0; rest = Math.floor((rest - 1) / 26))
    name = String.fromCharCode(65 + ((rest - 1) % 26)) + name;
  return name;
}
