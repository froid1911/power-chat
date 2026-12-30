import { describe, expect, it } from "vitest";
import { readCsv, separatorOf } from "./csv.js";
import { textIn, widthsOf } from "./sheet.js";

const rows = (text: string) =>
  readCsv(text, "").rows.map((row) => row.map(textIn));

describe("a CSV file", () => {
  it("reads rows and quoted cells", () => {
    expect(
      rows('name,said\r\nAda,"Hi, ""you"""\r\nBob,"two\nlines"\r\n,\r\n'),
    ).toEqual([
      ["name", "said"],
      ["Ada", 'Hi, "you"'],
      ["Bob", "two\nlines"],
      ["", ""],
    ]);
  });

  it("finds out what separates the cells", () => {
    expect(separatorOf("a;b;c\n1,5;2;3")).toBe(";");
    expect(separatorOf("a\tb\n1\t2")).toBe("\t");
    expect(separatorOf('"a,b";c\n"d,e";f')).toBe(";");
    expect(separatorOf("a|b\n1|2")).toBe("|");
    expect(rows("sep=;\na;b,c")).toEqual([["a", "b,c"]]);
    expect(rows("only\nwords")).toEqual([["only"], ["words"]]);
  });

  it("puts numbers to the right, not the titles above them", () => {
    const { rows: read } = readCsv(
      "2024,2025\n1.5,€ 20\n-3%,1.200,00\n12a,",
      "",
    );
    expect(read).toEqual([
      ["2024", "2025"],
      [
        ["1.5", "n"],
        ["€ 20", "n"],
      ],
      [
        ["-3%", "n"],
        ["1.200", "n"],
        ["00", "n"],
      ],
      ["12a", ""],
    ]);
  });

  it("copes with quotes in the wrong places", () => {
    expect(rows('a,5" pipe,c\n1,"open,2\n3,4')).toEqual([
      ["a", '5" pipe', "c"],
      ["1", '"open', "2"],
      ["3", "4"],
    ]);
    expect(rows('"a" x,b')).toEqual([["a x", "b"]]);
  });

  it("keeps a row's empty cells, and lines that are empty", () => {
    expect(rows("a,,c\n\n,,")).toEqual([["a", "", "c"], [""], ["", "", ""]]);
  });

  it("reads a part of a huge one", () => {
    const wide = readCsv(Array(1000).fill("x").join(","), "");
    expect(wide.rows[0]).toHaveLength(256);
    expect(wide.cut).toBe(true);
    const start = performance.now();
    const long = readCsv("a,b,c\n".repeat(500_000), "");
    expect(long.rows).toHaveLength(20_000);
    expect(long.cut).toBe(true);
    expect(performance.now() - start).toBeLessThan(1_500);
    const [[cell]] = rows("x".repeat(100_000));
    expect(cell).toHaveLength(4_002);
    // Not in the middle of a letter that is made of two.
    const [[smile]] = rows(`${"x".repeat(3_999)}😀 and more`);
    expect(textIn(smile).slice(3_998)).toBe("x …");
    expect(readCsv("a,b\n1,2", "").cut).toBe(false);
  });

  it("takes little time for a million quotes", () => {
    const start = performance.now();
    readCsv('"'.repeat(1_000_001), "");
    readCsv('a,"b\n'.repeat(100_000), "");
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});

it("makes columns as wide as what is in them, within reason", () => {
  expect(
    widthsOf([
      ["a", "x".repeat(20)],
      ["", "", "y".repeat(500)],
    ]),
  ).toEqual([4, 20, 42]);
  expect(widthsOf([["a", "b"]], [undefined as never, 30])).toEqual([4, 30]);
});

it("takes any letter as the separator that a file names", () => {
  for (const separator of ["^", "\\", "]", "-"])
    expect(
      rows(`sep=${separator}\na${separator}b\nr${separator}n`),
      separator,
    ).toEqual([
      ["a", "b"],
      ["r", "n"],
    ]);
});

it("isn't misled by commas in numbers, or by a title above the table", () => {
  const separator = (...lines: string[]) => separatorOf(lines.join("\n"));
  const table = ["Name;Preis;Anzahl", "Apfel;1,50;3", "Birne;2,25;4"];
  expect(separator(...table)).toBe(";");
  expect(separator("Umsatzbericht 2026", "", ...table)).toBe(";");
  expect(separator("Bericht, Stand Mai", "", ...table)).toBe(";");
  expect(separator("1,5;2,5;3,5", "4,5;5,5;6,5")).toBe(";");
  expect(separator("1,5\t2,5", "3,5\t4,5")).toBe("\t");
  expect(separator("1,2,3", "4,5,6")).toBe(",");
  expect(separator("a,b,c", "1,2,3;4", "5,6,7;8")).toBe(",");
  expect(separator("id,note", "1,yes; no", "2,no")).toBe(",");
  expect(separator("City, Country;Sold", "Rom, Italien;3")).toBe(";");
});

it("leaves a single column of numbers with a decimal comma whole", () => {
  for (const title of ["Preis", '"Preis"', '"Preis, netto"'])
    expect(rows(`${title}\n1,50\n2,25`).slice(1), title).toEqual([
      ["1,50"],
      ["2,25"],
    ]);
  // Without a title, these may as well be two columns.
  expect(rows("1,2\n3,4")).toEqual([
    ["1", "2"],
    ["3", "4"],
  ]);
  expect(rows("a,b\n1,2")).toEqual([
    ["a", "b"],
    ["1", "2"],
  ]);
});
