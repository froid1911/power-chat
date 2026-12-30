/**
 * Tables in text files: CSV with commas, semicolons or tabs, whichever the
 * file uses, and quotes around cells that have some in them.
 */
import {
  type Cell,
  type Limits,
  MOST,
  type Sheet,
  shortened,
  widthsOf,
} from "./sheet.js";

/** Of two that fit as well, the first one is meant: a comma is also only a comma. */
const SEPARATORS = ["\t", ";", "|", ","];

/**
 * The separator that splits most of the first lines into as many cells. Above
 * them may be a line or two that isn't part of the table, such as its title.
 */
export function separatorOf(text: string): string {
  const said = /^sep=([^"\r\n])\r?\n/i.exec(text);
  if (said) return said[1];
  const lines = text
    .slice(0, 20_000)
    .replace(/"[^"]*(?:""[^"]*)*"/g, '"')
    .split(/\r?\n|\r/)
    .filter((line) => line.trim())
    .slice(0, 20);
  let best = ",";
  let most = 0;
  for (const separator of SEPARATORS) {
    const linesWith = new Map<number, number>();
    for (const line of lines) {
      // In half of the world, the comma in 1,5 is a point. In 1,2,3 it isn't.
      const plain =
        separator === ","
          ? line.replace(/[\d.,]+/g, (number) =>
              /^[\d.]*\d,\d+$/.test(number) ? "" : number,
            )
          : line;
      const count = plain.split(separator).length - 1;
      if (count > 0) linesWith.set(count, (linesWith.get(count) ?? 0) + 1);
    }
    for (const [count, even] of linesWith) {
      const cells = separator === "\t" ? 999 : Math.min(count, 998);
      const score = even * 1000 + cells;
      if (score > most) {
        most = score;
        best = separator;
      }
    }
  }
  // All commas are in numbers, and none is above them: a single column.
  if (
    most === 0 &&
    !lines[0]?.includes(",") &&
    lines.some((line) => line.includes(","))
  )
    return ";";
  return best;
}

const NUMBER = /^[-+−]?[$€£¥]?\s?\d[\d.,'’\u00a0\u202f ]*\s?[%$€£¥]?$/;

/** The rows of a CSV file. */
export function readCsv(
  text: string,
  name: string,
  most: Limits = MOST,
): Sheet {
  const separator = separatorOf(text);
  const rows: Cell[][] = [];
  let row: Cell[] = [];
  let cut = false;
  let at = /^sep=.\r?\n/i.exec(text)?.[0].length ?? 0;
  let letters = 0;
  const { length } = text;
  const add = (cell: string) => {
    if (row.length >= most.columns) cut = true;
    else {
      const short = shortened(cell);
      letters += short.length;
      row.push(
        rows.length > 0 && NUMBER.test(short.trim()) ? [short, "n"] : short,
      );
    }
  };
  const ends = new RegExp(
    `[\\u{${separator.codePointAt(0)!.toString(16)}}\\r\\n]`,
    "gu",
  );
  while (at < length) {
    if (rows.length >= most.rows || letters > most.letters) {
      cut = true;
      break;
    }
    // One cell, and what comes after it.
    if (text[at] === '"') {
      let end = at + 1;
      for (;;) {
        end = text.indexOf('"', end);
        // It was never closed: then the quote is only a letter in a file that isn't quite CSV.
        if (end === -1) break;
        if (text[end + 1] !== '"') break;
        end += 2;
      }
      if (end !== -1) {
        ends.lastIndex = end;
        const after = ends.exec(text)?.index ?? length;
        const rest = text.slice(end + 1, after);
        add(text.slice(at + 1, end).replaceAll('""', '"') + rest.trimEnd());
        at = after;
      } else {
        ends.lastIndex = at;
        const after = ends.exec(text)?.index ?? length;
        add(text.slice(at, after));
        at = after;
      }
    } else {
      ends.lastIndex = at;
      const after = ends.exec(text)?.index ?? length;
      add(text.slice(at, after));
      at = after;
    }
    if (text[at] === separator) {
      at++;
      // A line that ends with a separator ends with an empty cell.
      if (at >= length || text[at] === "\n" || text[at] === "\r") add("");
      else continue;
    }
    if (text[at] === "\r") at++;
    if (text[at] === "\n") at++;
    rows.push(row);
    row = [];
  }
  if (row.length > 0) rows.push(row);
  return { name, rows, widths: widthsOf(rows), merged: [], cut, titled: true };
}
