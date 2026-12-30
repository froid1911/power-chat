/**
 * Excel files as tables. A formula shows the value that Excel saved for it.
 * Charts, pictures and colours are left out, and so are hidden sheets, rows
 * and columns.
 */
import { plainNumber, type Show, showBy } from "./number-format.js";
import {
  type Cell,
  type Limits,
  type Look,
  MOST,
  type Merged,
  type Sheet,
  type Sheets,
  shortened,
  textIn,
  widthsOf,
  withoutHidden,
} from "./sheet.js";
import { BROKEN, Unreadable } from "./unreadable.js";
import {
  childNamed,
  childrenNamed,
  eachNamed,
  firstNamed,
  parseXml,
  targetsOf,
  textOf,
  type XmlElement,
  xmlIn,
} from "./xml.js";
import { partsOf, type Zip } from "./zip.js";

type Style = { show: Show; bold: boolean; middle: boolean };
type Book = {
  strings: string[];
  styles: Style[];
  plain: Style;
  /** What may still be read, of all sheets together. */
  left: { letters: number };
};

/** Phonetic guides repeat the text above them in another script. */
const NOT_TEXT = new Set(["rPh", "phoneticPr"]);
const FORMULA_ONLY = new Set([...NOT_TEXT, "f", "v"]);

/** Excel writes a letter that XML can't hold as its number: `_x000D_`. */
const lettersIn = (text: string): string =>
  text
    .replace(/_x([\da-fA-F]{4})_/g, (_, code: string) =>
      String.fromCharCode(parseInt(code, 16)),
    )
    .replace(/\r\n?/g, "\n");

const isOn = (element: XmlElement | null): boolean =>
  !!element && !/^(0|false)$/.test(element.attributes.val ?? "");

/** How each kind of cell looks, in the order the cells refer to them. */
function stylesOf(xml: string, from1904: boolean, locale?: string): Style[] {
  const root = firstNamed(parseXml(xml), "styleSheet");
  if (!root) return [];
  const list = (name: string, each: string) => {
    const parent = childNamed(root, name);
    return parent ? childrenNamed(parent, each) : [];
  };
  const codes = new Map(
    list("numFmts", "numFmt").map(({ attributes }) => [
      Number(attributes.numFmtId),
      attributes.formatCode,
    ]),
  );
  const bold = list("fonts", "font").map((font) => isOn(childNamed(font, "b")));
  // Many styles share a format, and making one takes a moment.
  const shows = new Map<number, Show>();
  return list("cellXfs", "xf").map((style) => {
    const { numFmtId, fontId } = style.attributes;
    const id = Number(numFmtId ?? 0);
    const show =
      shows.get(id) ?? showBy(id, codes.get(id), from1904, locale).show;
    shows.set(id, show);
    const { horizontal } = childNamed(style, "alignment")?.attributes ?? {};
    return {
      show,
      bold: bold[Number(fontId ?? 0)] ?? false,
      middle: horizontal === "center" || horizontal === "centerContinuous",
    };
  });
}

function cellOf(cell: XmlElement, { strings, styles, plain }: Book): Cell {
  const { t, s } = cell.attributes;
  const style = styles[Number(s ?? 0)] ?? plain;
  const stored = childNamed(cell, "v");
  const value = stored ? textOf(stored) : "";
  const read = (): [text: string, isNumber: boolean] => {
    if (t === "inlineStr")
      return [lettersIn(textOf(cell, FORMULA_ONLY)), false];
    if (value === "") {
      // Excel's answer to the formula, which is an empty text.
      if (t === "str" && stored) return ["", false];
      // A program wrote the formula, and nobody has opened it in Excel since.
      const formula = childNamed(cell, "f");
      const text = formula ? textOf(formula) : "";
      return [text ? `=${text}` : "", false];
    }
    if (t === "s") return [strings[Number(value)] ?? "", false];
    if (t === "b") return [value === "1" ? "TRUE" : "FALSE", false];
    if (t === "str") return [lettersIn(value), false];
    if (t === "e" || t === "d") return [value, false];
    const number = Number(value);
    return Number.isFinite(number)
      ? [style.show(number), true]
      : [value, false];
  };
  const [text, isNumber] = read();
  const short = shortened(text);
  if (short === "") return "";
  const look: Look | "" =
    `${style.middle ? "c" : isNumber ? "n" : ""}${style.bold ? "b" : ""}`;
  return look ? [short, look] : short;
}

/** The place a reference such as `AB7` names, both from 0. */
export function placeOf(
  reference: string | undefined,
): [row: number, column: number] | null {
  const found = /^\$?([a-z]{1,3})\$?(\d{1,7})$/i.exec(reference ?? "");
  if (!found) return null;
  let column = 0;
  for (const letter of found[1].toUpperCase())
    column = column * 26 + letter.charCodeAt(0) - 64;
  return [Number(found[2]) - 1, column - 1];
}

function mergedIn(xml: string, most: Limits): Merged[] {
  const at = xml.search(/<(?:[\w.-]+:)?mergeCells[\s>]/);
  if (at === -1) return [];
  const merged: Merged[] = [];
  for (const { attributes } of eachNamed(xml.slice(at), "mergeCell")) {
    const [from, to] = (attributes.ref ?? "").split(":").map(placeOf);
    if (!from || !to || merged.length >= 2_000) continue;
    const [row, column] = from;
    const rows = Math.min(to[0], most.rows - 1) - row + 1;
    const columns = Math.min(to[1], most.columns - 1) - column + 1;
    if (rows > 0 && columns > 0 && rows * columns > 1)
      merged.push([row, column, rows, columns]);
  }
  return merged;
}

const isYes = (value: string | undefined) => /^(1|true)$/.test(value ?? "");

/** What Excel sets as the width of columns, in letters, and which are hidden. */
function columnsSet(
  xml: string,
  most: Limits,
): { widths: number[]; hidden: Set<number> } {
  const widths: number[] = [];
  const hidden = new Set<number>();
  const [cols] = eachNamed(
    xml.slice(0, xml.search(/<(?:[\w.-]+:)?sheetData/)),
    "cols",
  );
  for (const { attributes } of cols ? childrenNamed(cols, "col") : []) {
    const width = Number(attributes.width);
    const last = Math.min(Number(attributes.max), most.columns);
    const isHidden = isYes(attributes.hidden) || width === 0;
    for (let i = Number(attributes.min); i >= 1 && i <= last; i++) {
      if (isHidden) hidden.add(i - 1);
      else if (width > 0) widths[i - 1] = width;
    }
  }
  return { widths, hidden };
}

function sheetOf(name: string, xml: string, book: Book, most: Limits): Sheet {
  const rows: Cell[][] = [];
  const hidden = new Set<number>();
  // Of a very large sheet only the beginning was unpacked: its end is missing.
  let cut = xml !== "" && !/worksheet\s*>\s*$/.test(xml.slice(-100));
  let next = 0;
  for (const element of eachNamed(xml, "row")) {
    const row = Number(element.attributes.r ?? next + 1) - 1;
    next = row + 1;
    if (!(row >= 0)) continue;
    // By hand, in a folded group, or by a filter. What is in it may still
    // belong to cells below, if they are one.
    if (isYes(element.attributes.hidden) || element.attributes.ht === "0")
      hidden.add(row);
    const cells: Cell[] = [];
    let column = 0;
    for (const each of childrenNamed(element, "c")) {
      column = placeOf(each.attributes.r)?.[1] ?? column;
      const cell = cellOf(each, book);
      if (cell !== "") {
        if (column >= most.columns) cut = true;
        else {
          while (cells.length < column) cells.push("");
          cells[column] = cell;
          book.left.letters -= textIn(cell).length + 1;
        }
      }
      column++;
    }
    if (cells.length === 0) continue;
    if (row >= most.rows || book.left.letters < 0) {
      cut = true;
      break;
    }
    // Rows that are empty aren't in the file.
    while (rows.length < row) rows.push([]);
    rows[row] = cells;
  }
  const columns = columnsSet(xml, most);
  const sheet: Sheet = {
    name,
    rows,
    widths: widthsOf(rows, columns.widths),
    merged: mergedIn(xml, most),
    cut,
    titled: false,
  };
  return withoutHidden(sheet, hidden, columns.hidden);
}

const LEFT_OUT =
  /(^|\/)(media|drawings|charts|theme|printersettings|embeddings|externallinks|customxml|docprops|pivotcache|pivottables|ctrlprops|activex)\//;

export async function readXlsx(
  zip: Zip,
  { most = MOST, locale }: { most?: Limits; locale?: string } = {},
): Promise<Sheets> {
  const parts = await partsOf(
    zip,
    (path) => /\.(xml|rels)$/.test(path) && !LEFT_OUT.test(path),
    (path) => /worksheets\//.test(path),
  );
  const main =
    [...targetsOf(parts, "").values()].find(
      ({ type }) => type === "officeDocument",
    )?.path ?? "xl/workbook.xml";
  const workbook = firstNamed(parseXml(xmlIn(parts.get(main))), "workbook");
  const list = childNamed(workbook, "sheets");
  if (!workbook || !list) throw new Unreadable(BROKEN);
  const targets = targetsOf(parts, main);
  const partFor = (type: string) =>
    xmlIn(
      parts.get(
        [...targets.values()].find((each) => each.type === type)?.path ?? "",
      ),
    );
  const from1904 = /^(1|true)$/.test(
    childNamed(workbook, "workbookPr")?.attributes.date1904 ?? "",
  );
  const book: Book = {
    strings: Array.from(eachNamed(partFor("sharedStrings"), "si"), (each) =>
      lettersIn(textOf(each, NOT_TEXT)),
    ),
    styles: stylesOf(partFor("styles"), from1904, locale),
    plain: { show: plainNumber(locale), bold: false, middle: false },
    left: { letters: most.letters },
  };
  const sheets = childrenNamed(list, "sheet").flatMap(
    ({ attributes }): Sheet[] => {
      // A hidden sheet isn't something a person sees when they open the file.
      if ((attributes.state ?? "visible") !== "visible") return [];
      const target = targets.get(attributes["r:id"] ?? attributes.id ?? "");
      const isSheet = target?.type === "worksheet";
      return isSheet
        ? [
            sheetOf(
              attributes.name ?? "",
              xmlIn(parts.get(target.path)),
              book,
              most,
            ),
          ]
        : [];
    },
  );
  return { is: "sheets", sheets };
}
