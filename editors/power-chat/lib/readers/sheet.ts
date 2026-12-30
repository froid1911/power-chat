/** A table, as CSV and Excel files have them. */
import { HALF } from "./text.js";

/** The text of a cell, and how it looks where that isn't plain. */
export type Cell = string | [text: string, look: Look];
/** `n` is a number and goes to the right, `b` is bold, `c` in the middle. */
export type Look = "n" | "b" | "c" | "nb" | "cb";

/** Cells that are one: where it begins, and over how many it goes. */
export type Merged = [
  row: number,
  column: number,
  rows: number,
  columns: number,
];

export type Sheet = {
  name: string;
  rows: Cell[][];
  /** How wide each column is, in letters. */
  widths: number[];
  merged: Merged[];
  /** There are more rows or columns than are here. */
  cut: boolean;
  /**
   * Its author has hidden some, which are left out. These are the places that
   * the others have in the file, for their names.
   */
  hidden?: { rows: number[]; columns: number[] };
  /** The first row says what the columns are, as in most CSV files. */
  titled: boolean;
};
export type Sheets = { is: "sheets"; sheets: Sheet[] };

export type Limits = { rows: number; columns: number; letters: number };
/** What is read of a table: enough to work through, not for a database. */
export const MOST: Limits = { rows: 20_000, columns: 256, letters: 6_000_000 };
const LONGEST_CELL = 4_000;

export const textIn = (cell: Cell): string =>
  typeof cell === "string" ? cell : cell[0];

export const shortened = (text: string): string =>
  text.length <= LONGEST_CELL
    ? text
    : `${text.slice(0, LONGEST_CELL).replace(HALF, "")} …`;

/** Leaves out rows and columns that someone has hidden. */
export function withoutHidden(
  sheet: Sheet,
  rows: ReadonlySet<number>,
  columns: ReadonlySet<number>,
): Sheet {
  if (rows.size === 0 && columns.size === 0) return sheet;
  const placesOf = (count: number, hidden: ReadonlySet<number>) =>
    Array.from({ length: count }, (_, i) => i).filter((i) => !hidden.has(i));
  const kept = {
    rows: placesOf(sheet.rows.length, rows),
    columns: placesOf(sheet.widths.length, columns),
  };
  /** Where a place is now, or the next one that is still there. */
  const now = (places: number[], place: number): number => {
    const at = places.findIndex((each) => each >= place);
    return at === -1 ? places.length : at;
  };
  const left = kept.rows.map((row) =>
    kept.columns.map((column) => sheet.rows[row][column] ?? ""),
  );
  const merged = sheet.merged.flatMap(
    ([row, column, down, across]): Merged[] => {
      const top = now(kept.rows, row);
      const first = now(kept.columns, column);
      const [high, wide] = [
        now(kept.rows, row + down) - top,
        now(kept.columns, column + across) - first,
      ];
      if (high < 1 || wide < 1) return [];
      // What is in it stands in its first cell, which may be hidden.
      left[top][first] = sheet.rows[row]?.[column] ?? "";
      return high * wide > 1 ? [[top, first, high, wide]] : [];
    },
  );
  return {
    ...sheet,
    rows: left,
    widths: kept.columns.map((column) => sheet.widths[column]),
    merged,
    hidden: kept,
  };
}

const NARROWEST = 4;
const WIDEST = 42;

/** Column widths by what is in the first rows. */
export function widthsOf(rows: Cell[][], set: number[] = []): number[] {
  const widths: number[] = [];
  for (const row of rows.slice(0, 200)) {
    row.forEach((cell, column) => {
      const text = textIn(cell);
      const first = text.indexOf("\n");
      const length = first === -1 ? text.length : first;
      widths[column] = Math.max(widths[column] ?? 0, Math.min(length, WIDEST));
    });
  }
  const count = Math.max(widths.length, ...rows.map((row) => row.length), 0);
  return Array.from({ length: count }, (_, column) =>
    Math.min(120, Math.max(NARROWEST, set[column] ?? widths[column] ?? 0)),
  );
}
