import { describe, expect, it } from "vitest";
import { makeXlsx, makeZip } from "./samples.js";
import { textIn } from "./sheet.js";
import { placeOf, readXlsx } from "./xlsx.js";
import { openZip } from "./zip.js";

const read = async (
  file: Uint8Array,
  most?: { rows: number; columns: number; letters: number },
) => (await readXlsx(openZip(file), { locale: "en-US", most })).sheets;

const STYLES = `
  <numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00\\ &quot;€&quot;"/></numFmts>
  <fonts><font/><font><b/></font><font><b val="0"/></font></fonts>
  <cellXfs>
    <xf numFmtId="0" fontId="0"/>
    <xf numFmtId="164" fontId="0"/>
    <xf numFmtId="14" fontId="2"/>
    <xf numFmtId="0" fontId="1"><alignment horizontal="center"/></xf>
    <xf numFmtId="9" fontId="1"/>
  </cellXfs>`;

describe("an Excel file", () => {
  it("shows its cells as Excel does", async () => {
    const [sheet] = await read(
      makeXlsx({
        styles: STYLES,
        strings: [
          "<t>Budget</t>",
          "<r><t>Rent </t></r><r><t>&amp; more</t></r><rPh><t>x</t></rPh>",
        ],
        sheets: {
          Plan: `<cols><col min="1" max="1" width="30.5"/><col min="2" max="16384" width="9"/></cols>
          <sheetData>
            <row r="1"><c r="A1" t="s" s="3"><v>0</v></c></row>
            <row r="3">
              <c r="A3" t="s"><v>1</v></c>
              <c r="C3" s="1"><v>1234.5</v></c>
              <c r="D3" s="2"><v>46024</v></c>
              <c r="E3" s="4"><v>0.5</v></c>
              <c r="F3" t="b"><v>1</v></c>
              <c r="G3" t="e"><v>#REF!</v></c>
              <c r="H3" t="str"><f>A1&amp;"!"</f><v>Budget!</v></c>
              <c r="I3" t="inlineStr"><is><t>typed</t></is></c>
              <c r="J3"><f>SUM(C3:C9)</f></c>
              <c r="K3" s="1"/>
            </row>
          </sheetData>
          <mergeCells count="1"><mergeCell ref="A1:D1"/><mergeCell ref="B5:B5"/></mergeCells>`,
        },
      }),
    );
    expect(sheet.name).toBe("Plan");
    expect(sheet.rows).toEqual([
      [["Budget", "cb"]],
      [],
      [
        "Rent & more",
        "",
        ["1,234.50 €", "n"],
        ["2026-01-02", "n"],
        ["50%", "nb"],
        "TRUE",
        "#REF!",
        "Budget!",
        "typed",
        "=SUM(C3:C9)",
      ],
    ]);
    expect(sheet.widths.slice(0, 3)).toEqual([30.5, 9, 9]);
    expect(sheet.widths).toHaveLength(10);
    expect(sheet.merged).toEqual([[0, 0, 1, 4]]);
    expect(sheet.cut).toBe(false);
  });

  it("leaves a cell empty where Excel's answer to a formula is an empty text", async () => {
    const formula = '<f>IF(A1="","",A1)</f>';
    const [sheet] = await read(
      makeXlsx({
        sheets: {
          A: `<sheetData><row r="1">
            <c r="A1"><v>1</v></c>
            <c r="B1" t="str">${formula}<v></v></c>
            <c r="C1" t="str">${formula}<v/></c>
            <c r="D1" t="str">${formula}<v>yes</v></c>
            <c r="E1" t="str">${formula}</c>
            <c r="F1">${formula}<v></v></c>
          </row></sheetData>`,
        },
      }),
    );
    // Nobody has calculated the last two.
    const written = '=IF(A1="","",A1)';
    expect(sheet.rows).toEqual([[["1", "n"], "", "", "yes", written, written]]);
  });

  it("reads the letters that Excel writes as their numbers", async () => {
    const [sheet] = await read(
      makeXlsx({
        strings: [
          "<t>Line 1_x000D_\nLine 2</t>",
          "<t>a_x005F_x000D_b</t>",
          "<t>_xD83D__xDE00_ my_x_file _x12_</t>",
        ],
        sheets: {
          A: `<sheetData><row r="1">
            <c r="A1" t="s"><v>0</v></c>
            <c r="B1" t="s"><v>1</v></c>
            <c r="C1" t="s"><v>2</v></c>
            <c r="D1" t="str"><f>A1</f><v>Line 1_x000d_\nLine 2</v></c>
            <c r="E1" t="inlineStr"><is><t>a_x0009_b</t></is></c>
          </row></sheetData>`,
        },
      }),
    );
    expect(sheet.rows).toEqual([
      [
        "Line 1\nLine 2",
        "a_x000D_b",
        "😀 my_x_file _x12_",
        "Line 1\nLine 2",
        "a\tb",
      ],
    ]);
  });

  it("has a table for every sheet one can see", async () => {
    const cell = (text: string) =>
      `<sheetData><row><c t="inlineStr"><is><t>${text}</t></is></c></row></sheetData>`;
    const sheets = await read(
      makeXlsx({
        sheets: { One: cell("1"), Secret: cell("2"), Empty: "<sheetData/>" },
        hidden: ["Secret"],
      }),
    );
    expect(sheets.map(({ name, rows }) => [name, rows])).toEqual([
      ["One", [["1"]]],
      ["Empty", []],
    ]);
  });

  it("reads files whose names have a prefix", async () => {
    const file = makeZip({
      "xl/workbook.xml": `<x:workbook xmlns:x="m" xmlns:r="r"><x:sheets><x:sheet name="A" sheetId="1" r:id="q"/></x:sheets></x:workbook>`,
      "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="q" Type="x/worksheet" Target="worksheets/Sheet1.xml"/></Relationships>`,
      "xl/worksheets/sheet1.xml": `<x:worksheet xmlns:x="m"><x:sheetData><x:row r="2"><x:c r="B2"><x:v>5</x:v></x:c></x:row></x:sheetData></x:worksheet>`,
    });
    const [sheet] = await read(file);
    expect(sheet.rows).toEqual([[], ["", ["5", "n"]]]);
  });

  it("knows places", () => {
    expect(placeOf("A1")).toEqual([0, 0]);
    expect(placeOf("$AB$7")).toEqual([6, 27]);
    expect(placeOf("XFD1048576")).toEqual([1_048_575, 16_383]);
    expect(placeOf("A")).toBeNull();
    expect(placeOf(undefined)).toBeNull();
  });
});

describe("a hostile or huge Excel file", () => {
  it("reads only the beginning of too many rows and columns", async () => {
    const row = (r: number) =>
      `<row r="${r}">${Array.from({ length: 12 }, (_, i) => `<c><v>${i}</v></c>`).join("")}</row>`;
    const [sheet] = await read(
      makeXlsx({
        sheets: {
          A: `<sheetData>${Array.from({ length: 300 }, (_, i) => row(i + 1)).join("")}</sheetData>`,
        },
      }),
      { rows: 100, columns: 10, letters: 1e6 },
    );
    expect(sheet.rows).toHaveLength(100);
    expect(sheet.rows[99]).toHaveLength(10);
    expect(sheet.cut).toBe(true);
  });

  it("shows the beginning of several sheets that are too large together", async () => {
    // Blanks take the place of a million rows.
    const large = (text: string) =>
      `<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>${text}</t></is></c></row>${" ".repeat(70 * 1024 * 1024)}</sheetData>`;
    const sheets = await read(
      makeXlsx({
        strings: ["<t>Shared</t>"],
        sheets: {
          A: large("a"),
          B: large("b"),
          C: '<sheetData><row r="1"><c r="A1"><v>3</v></c></row></sheetData>',
        },
      }),
    );
    expect(
      sheets.map(({ name, rows, cut }) => [name, rows[0].map(textIn), cut]),
    ).toEqual([
      ["A", ["Shared", "a"], true],
      ["B", ["Shared", "b"], true],
      ["C", ["3"], false],
    ]);
  });

  it("makes no room for rows far away, or merged over everything", async () => {
    const [sheet] = await read(
      makeXlsx({
        sheets: {
          A: `<cols><col min="1" max="999999999" width="5"/></cols><sheetData><row r="1"><c r="A1"><v>1</v></c></row><row r="1048576"><c r="XFD1048576"><v>2</v></c></row></sheetData><mergeCells><mergeCell ref="A1:XFD1048576"/></mergeCells>`,
        },
      }),
    );
    expect(sheet.rows).toHaveLength(1);
    expect(sheet.widths).toHaveLength(1);
    expect(sheet.cut).toBe(true);
    expect(sheet.merged).toEqual([[0, 0, 20_000, 256]]);
  });

  it("reads 20,000 rows in a moment", async () => {
    const row = (r: number) =>
      `<row r="${r}">${Array.from({ length: 10 }, (_, i) => `<c r="${"ABCDEFGHIJ"[i]}${r}"><v>${r * i}.25</v></c>`).join("")}</row>`;
    const file = makeXlsx({
      sheets: {
        A: `<sheetData>${Array.from({ length: 30_000 }, (_, i) => row(i + 1)).join("")}</sheetData>`,
      },
    });
    const start = performance.now();
    const [sheet] = await read(file);
    expect(performance.now() - start).toBeLessThan(4_000);
    expect(sheet.rows).toHaveLength(20_000);
    expect(textIn(sheet.rows[19_999][9])).toBe("180000.25");
  });

  it("says that a file is damaged", async () => {
    await expect(read(makeZip({ "a.txt": "a" }))).rejects.toThrow(/damaged/);
    await expect(
      read(makeZip({ "xl/workbook.xml": "<html>no</html>" })),
    ).rejects.toThrow(/damaged/);
  });
});

describe("what the author of an Excel file has hidden", () => {
  const cell = (at: string) =>
    `<c r="${at}" t="inlineStr"><is><t>${at}</t></is></c>`;
  const row = (number: number, look = "") =>
    `<row r="${number}" ${look}>${["A", "B", "C", "D"].map((column) => cell(`${column}${number}`)).join("")}</row>`;
  const made = async (inside: string, merges = "") => {
    const [sheet] = await read(
      makeXlsx({
        sheets: {
          One: `<cols><col min="2" max="2" width="9" hidden="1"/><col min="3" max="3" width="20"/></cols><sheetData>${inside}</sheetData>${merges}`,
        },
      }),
    );
    return sheet;
  };

  it("leaves out rows and columns, and keeps the names of the others", async () => {
    const sheet = await made(
      `${row(1)}${row(2, 'hidden="1"')}${row(3)}${row(4, 'hidden="true"')}${row(6)}`,
    );
    expect(sheet.rows).toEqual([
      ["A1", "C1", "D1"],
      ["A3", "C3", "D3"],
      ["", "", ""],
      ["A6", "C6", "D6"],
    ]);
    expect(sheet.hidden).toEqual({ rows: [0, 2, 4, 5], columns: [0, 2, 3] });
    expect(sheet.widths[1]).toBe(20);
    expect(JSON.stringify(sheet)).not.toMatch(/B\d|A2|A4/);
  });

  it("keeps cells together that are one, also over hidden ones", async () => {
    const sheet = await made(
      `${row(1, 'hidden="1"')}${row(2)}${row(3)}`,
      `<mergeCells><mergeCell ref="A1:A3"/><mergeCell ref="B2:D2"/><mergeCell ref="B3:C3"/></mergeCells>`,
    );
    expect(sheet.merged).toEqual([
      [0, 0, 2, 1],
      [0, 1, 1, 2],
    ]);
    // What is written in the first cell of each, which one doesn't see.
    expect(sheet.rows[0].slice(0, 2)).toEqual(["A1", "B2"]);
    expect(sheet.rows[1][1]).toBe("B3");
  });

  it("says nothing where nothing is hidden", async () => {
    const [sheet] = await read(
      makeXlsx({ sheets: { One: `<sheetData>${row(1)}</sheetData>` } }),
    );
    expect(sheet).not.toHaveProperty("hidden");
  });
});
