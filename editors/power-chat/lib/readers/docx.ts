/**
 * A Word file laid out for the screen: its pages of blocks and the pictures
 * they show. It is built from the XML inside the file and never from HTML,
 * and the app draws it as React elements, so nothing in a file runs or
 * reaches the app. Every colour, size and address in it has been checked.
 *
 * Carried over from grant-management (lib/docx-view.ts).
 */
import {
  asLetters,
  asRoman,
  isSymbolFont,
  lettersAsSymbols,
  signsIn,
} from "./lists.js";
import { safeLink } from "./links.js";
import { Unreadable } from "./unreadable.js";
import {
  childNamed,
  childrenNamed,
  elementsOf,
  firstNamed,
  parseXml,
  targetsOf,
  textOf,
  type XmlElement,
  xmlIn,
} from "./xml.js";
import { partsOf, type Zip } from "./zip.js";

export type DocxAlign = "left" | "center" | "right" | "justify";

export type DocxRunStyle = {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  /** Raised or lowered, as for a footnote mark or a chemical formula. */
  position: "baseline" | "super" | "sub";
  /** Font size in points, or null for the document's base size. */
  sizePt: number | null;
  /** Text colour as six hex digits without "#", or null. */
  color: string | null;
  /** Background from shading or highlighting, as six hex digits without "#", or null. */
  background: string | null;
  caps: "none" | "all" | "small";
  /** A content control that still shows its prompt: shown dimmed, as Word does. */
  prompt: boolean;
};

export type DocxInline =
  | {
      kind: "TEXT";
      text: string;
      style: DocxRunStyle;
      /** An http, https or mailto address the text links to, or null. */
      href: string | null;
    }
  | { kind: "BREAK" }
  | { kind: "TAB" }
  | {
      kind: "PICTURE";
      /** The key of the picture in `DocxLayout.pictures`, or "" for one that can't be shown. */
      picture: string;
      widthPx: number | null;
      heightPx: number | null;
      /** The picture's description in the file, or "". */
      alt: string;
    }
  /** The mark of a footnote or endnote, such as "3", whose text is in `DocxLayout.notes`. */
  | { kind: "NOTE"; label: string };

export type DocxParagraph = {
  kind: "PARAGRAPH";
  inlines: DocxInline[];
  align: DocxAlign;
  /** In Arabic or Hebrew: it begins on the right, and so do its indents. */
  rtl: boolean;
  /** 1 to 6 for a heading, from its style's outline level or name; else null. */
  heading: number | null;
  /** A list item's number or bullet as Word shows it, such as "1.", "a)" or "•"; else null. */
  label: string | null;
  /** Left indent in points. */
  indentPt: number;
  /** First-line indent in points; negative for a hanging indent. */
  firstLinePt: number;
  spaceBeforePt: number;
  spaceAfterPt: number;
  /** Paragraph shading as six hex digits without "#", or null. */
  background: string | null;
  /** Text boxes anchored in the paragraph, each shown after it as a framed box. */
  boxes: DocxBlock[][];
};

export type DocxBorder = "none" | "thin" | "thick";

export type DocxCell = {
  blocks: DocxBlock[];
  colSpan: number;
  rowSpan: number;
  /** Cell shading as six hex digits without "#", or null. */
  background: string | null;
  borders: {
    top: DocxBorder;
    right: DocxBorder;
    bottom: DocxBorder;
    left: DocxBorder;
  };
  verticalAlign: "top" | "middle" | "bottom";
};

export type DocxTable = {
  kind: "TABLE";
  /** In Arabic or Hebrew: its first column is on the right. */
  rtl: boolean;
  /** Each grid column's share of the table's width in percent; together 100. */
  columns: number[];
  /** Rows of cells. A cell covered by a rowSpan from above is left out. */
  rows: DocxCell[][];
};

export type DocxBlock = DocxParagraph | DocxTable;

export type DocxPage = { blocks: DocxBlock[] };

export type DocxLayout = {
  is: "word";
  /** The pages, split where the file breaks a page or starts a section on a new page. */
  pages: DocxPage[];
  /** The default header and footer of the first section, shown on every page, or []. */
  header: DocxBlock[];
  footer: DocxBlock[];
  /** Footnotes, then endnotes, in the order their marks appear: shown after the last page. */
  notes: { label: string; blocks: DocxBlock[] }[];
  /** Page size and margins in points, from the first section; A4 with 2.5 cm margins when the file gives none. */
  page: {
    widthPt: number;
    heightPt: number;
    marginTopPt: number;
    marginRightPt: number;
    marginBottomPt: number;
    marginLeftPt: number;
  };
  /** The base font size in points, from the document's defaults, or 11. */
  baseSizePt: number;
  /** The base font's name, letters, digits, spaces and hyphens only, or null. */
  font: string | null;
  /** The raster pictures the blocks show, by key: png, jpeg, gif, webp or bmp. */
  pictures: Record<string, Blob>;
  /** True when the file holds more than DOCX_MOST_BLOCKS or DOCX_MOST_PARTS, and the rest is left out. */
  cut: boolean;
};

/** The most blocks a preview lays out, counting those in tables, so a huge file doesn't stall the page. */
export const DOCX_MOST_BLOCKS = 4000;
/** The same for what is in them: columns, rows, cells, text boxes, and pieces of a line such as a tab. */
export const DOCX_MOST_PARTS = 45_000;

/** The most parts and blocks that a header and a footer come to on all pages together. */
const MOST_REPEATED = 200_000;

/** The most columns of a table. Word itself has at most 63, other programs may write more. */
const MOST_COLUMNS = 500;

/** Said of a ZIP that isn't a Word file. */
const NOT_WORD_FILE = "This isn't a Word file, whatever its name says.";

const DEFAULT_PAGE = {
  widthPt: 595.3,
  heightPt: 841.9,
  marginTopPt: 70.9,
  marginRightPt: 70.9,
  marginBottomPt: 70.9,
  marginLeftPt: 70.9,
};

const SKIPPED = new Set([
  "pPr",
  "rPr",
  "tblPr",
  "tblGrid",
  "trPr",
  "tcPr",
  "sectPr",
  "sdtPr",
  "del",
  "moveFrom",
  "delText",
  "instrText",
  "delInstrText",
  "Fallback",
]);

const BLOCK_WRAPPERS = new Set([
  "sdtContent",
  "ins",
  "moveTo",
  "smartTag",
  "customXml",
  "fldSimple",
  "AlternateContent",
  "Choice",
  "dir",
  "bdo",
]);

function attrValue(element: XmlElement, name: string): string | undefined {
  return element.attributes[name];
}

function elementValue(element: XmlElement, name: string): string | undefined {
  const child = childrenNamed(element, name).at(0);
  return child ? attrValue(child, "val") : undefined;
}

function parseNumber(value: string | undefined): number | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const number = Number(trimmed);
  return Number.isFinite(number) ? number : null;
}

/** A size a file gives, kept within what a page can show. */
function clamp(value: number, least: number, most: number): number {
  return Math.min(Math.max(value, least), most);
}

function parseInteger(value: string | undefined): number | null {
  const number = parseNumber(value);
  return number !== null && Number.isInteger(number) ? number : null;
}

function parseColor(value: string | undefined): string | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  return /^[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed : null;
}

function toggleOn(element: XmlElement): boolean {
  const value = attrValue(element, "val");
  if (value === undefined) return true;
  const trimmed = value.trim().toLowerCase();
  return trimmed !== "0" && trimmed !== "false" && trimmed !== "off";
}

const HIGHLIGHT_COLORS: Partial<Record<string, string>> = {
  yellow: "FFFF00",
  green: "00FF00",
  cyan: "00FFFF",
  magenta: "FF00FF",
  blue: "0000FF",
  red: "FF0000",
  darkblue: "000080",
  darkcyan: "008080",
  darkgreen: "008000",
  darkmagenta: "800080",
  darkred: "800000",
  darkyellow: "808000",
  darkgray: "808080",
  lightgray: "C0C0C0",
  black: "000000",
  white: "FFFFFF",
};

function highlightColor(value: string | undefined): string | null {
  if (value === undefined) return null;
  const name = value.trim().toLowerCase();
  return (
    (Object.hasOwn(HIGHLIGHT_COLORS, name) && HIGHLIGHT_COLORS[name]) || null
  );
}

function mapSymbolElement(element: XmlElement): string {
  const raw = attrValue(element, "char");
  if (raw === undefined) return "";
  const codePoint = Number.parseInt(raw.trim(), 16);
  if (!Number.isInteger(codePoint) || codePoint <= 0 || codePoint > 0x10ffff)
    return "";
  const sign = String.fromCodePoint(codePoint);
  const font = attrValue(element, "font") ?? null;
  // In a text, a usual letter in this font can be a plain word. Here it is a sign.
  return font?.trim().toLowerCase() === "symbol"
    ? lettersAsSymbols(sign, font)
    : signsIn(sign, font);
}

type RunProps = {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  doubleStrike: boolean;
  position: "baseline" | "super" | "sub";
  sizePt: number | null;
  color: string | null;
  background: string | null;
  highlight: string | null;
  allCaps: boolean;
  smallCaps: boolean;
  vanish: boolean;
  font: string | null;
};

function defaultRunProps(): RunProps {
  return {
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    doubleStrike: false,
    position: "baseline",
    sizePt: null,
    color: null,
    background: null,
    highlight: null,
    allCaps: false,
    smallCaps: false,
    vanish: false,
    font: null,
  };
}

function applyRPr(props: RunProps, rPr: XmlElement): void {
  for (const child of rPr.children) {
    if (typeof child === "string") continue;
    const value = attrValue(child, "val");
    switch (child.name) {
      case "b":
        props.bold = toggleOn(child);
        break;
      case "i":
        props.italic = toggleOn(child);
        break;
      case "u":
        props.underline = value?.trim().toLowerCase() !== "none";
        break;
      case "strike":
        props.strike = toggleOn(child);
        break;
      case "dstrike":
        props.doubleStrike = toggleOn(child);
        break;
      case "vertAlign": {
        const align = value?.trim().toLowerCase();
        props.position =
          align === "superscript"
            ? "super"
            : align === "subscript"
              ? "sub"
              : "baseline";
        break;
      }
      case "sz": {
        const size = parseNumber(value);
        if (size !== null && size > 0) props.sizePt = clamp(size / 2, 1, 144);
        break;
      }
      case "color":
        props.color = parseColor(value);
        break;
      case "shd":
        props.background = parseColor(attrValue(child, "fill"));
        break;
      case "highlight":
        props.highlight = highlightColor(value);
        break;
      case "caps":
        props.allCaps = toggleOn(child);
        break;
      case "smallCaps":
        props.smallCaps = toggleOn(child);
        break;
      case "vanish":
        props.vanish = toggleOn(child);
        break;
      case "rFonts": {
        const font = attrValue(child, "ascii") ?? attrValue(child, "hAnsi");
        if (attrValue(child, "asciiTheme") !== undefined) props.font = null;
        else if (font !== undefined) props.font = font;
        break;
      }
      default:
        break;
    }
  }
}

function runStyle(props: RunProps, prompt: boolean): DocxRunStyle {
  return {
    bold: props.bold,
    italic: props.italic,
    underline: props.underline,
    strike: props.strike || props.doubleStrike,
    position: props.position,
    sizePt: props.sizePt,
    color: props.color,
    background: props.highlight ?? props.background,
    caps: props.smallCaps ? "small" : props.allCaps ? "all" : "none",
    prompt,
  };
}

type StyleDef = {
  id: string;
  type: string;
  name: string;
  basedOn: string | null;
  pPr: XmlElement | null;
  rPr: XmlElement | null;
  tblPr: XmlElement | null;
  tcPr: XmlElement | null;
};

type StyleSheet = {
  docRPr: XmlElement | null;
  docPPr: XmlElement | null;
  byId: Map<string, StyleDef>;
  defaultParagraphId: string | null;
};

function emptyStyles(): StyleSheet {
  return {
    docRPr: null,
    docPPr: null,
    byId: new Map(),
    defaultParagraphId: null,
  };
}

function parseStyles(xml: string | null): StyleSheet {
  if (xml === null) return emptyStyles();
  const styles = emptyStyles();
  const root = parseXml(xml);
  const stylesElement = firstNamed(root, "styles") ?? root;
  const defaults = childrenNamed(stylesElement, "docDefaults").at(0);
  if (defaults) {
    const rDefault = childrenNamed(defaults, "rPrDefault").at(0);
    if (rDefault) styles.docRPr = childrenNamed(rDefault, "rPr").at(0) ?? null;
    const pDefault = childrenNamed(defaults, "pPrDefault").at(0);
    if (pDefault) styles.docPPr = childrenNamed(pDefault, "pPr").at(0) ?? null;
  }
  for (const style of childrenNamed(stylesElement, "style")) {
    const id = attrValue(style, "styleId");
    if (id === undefined) continue;
    const basedOn = elementValue(style, "basedOn");
    const def: StyleDef = {
      id,
      type: attrValue(style, "type") ?? "",
      name: elementValue(style, "name") ?? "",
      basedOn:
        basedOn !== undefined && basedOn.trim() !== "" ? basedOn.trim() : null,
      pPr: childrenNamed(style, "pPr").at(0) ?? null,
      rPr: childrenNamed(style, "rPr").at(0) ?? null,
      tblPr: childrenNamed(style, "tblPr").at(0) ?? null,
      tcPr: childrenNamed(style, "tcPr").at(0) ?? null,
    };
    styles.byId.set(id, def);
    const isDefault = attrValue(style, "default");
    if (
      def.type === "paragraph" &&
      styles.defaultParagraphId === null &&
      isDefault !== undefined &&
      toggleOn({ name: "flag", attributes: { val: isDefault }, children: [] })
    ) {
      styles.defaultParagraphId = id;
    }
  }
  return styles;
}

function styleChain(styles: StyleSheet, id: string | null): StyleDef[] {
  if (id === null) return [];
  const chain: StyleDef[] = [];
  const seen = new Set<string>();
  let current: string | null = id;
  while (current !== null && !seen.has(current)) {
    seen.add(current);
    const def = styles.byId.get(current);
    if (!def) break;
    chain.push(def);
    current = def.basedOn;
  }
  return chain.reverse();
}

function documentBase(styles: StyleSheet): {
  baseSizePt: number;
  font: string | null;
} {
  let baseSizePt = 11;
  let font: string | null = null;
  if (styles.docRPr) {
    const sz = childrenNamed(styles.docRPr, "sz").at(0);
    const halfPoints = sz ? parseNumber(attrValue(sz, "val")) : null;
    if (halfPoints !== null && halfPoints > 0) {
      baseSizePt = clamp(halfPoints / 2, 4, 72);
    }
    const rFonts = childrenNamed(styles.docRPr, "rFonts").at(0);
    const ascii = rFonts ? attrValue(rFonts, "ascii") : undefined;
    if (ascii !== undefined) {
      const cleaned = ascii.replace(/[^\p{L}\p{N} -]/gu, "").trim();
      font = cleaned === "" ? null : cleaned;
    }
  }
  return { baseSizePt, font };
}

type ParagraphProps = {
  align: DocxAlign;
  indentPt: number;
  firstLinePt: number;
  spaceBeforePt: number;
  spaceAfterPt: number;
  background: string | null;
  outlineLvl: number | null;
  numId: string | null;
  ilvl: number;
  rtl: boolean;
  newPage: boolean;
};

function defaultParagraphProps(): ParagraphProps {
  return {
    align: "left",
    indentPt: 0,
    firstLinePt: 0,
    spaceBeforePt: 0,
    spaceAfterPt: 0,
    background: null,
    outlineLvl: null,
    numId: null,
    ilvl: 0,
    rtl: false,
    newPage: false,
  };
}

function alignValue(value: string | undefined): DocxAlign | null {
  switch (value?.trim().toLowerCase()) {
    case "left":
    case "start":
      return "left";
    case "center":
      return "center";
    case "right":
    case "end":
      return "right";
    case "both":
    case "distribute":
      return "justify";
    default:
      return null;
  }
}

/** Which list a paragraph is in, if these settings say so. */
function applyNumPr(props: ParagraphProps, pPr: XmlElement): boolean {
  const [numPr] = childrenNamed(pPr, "numPr");
  if (!numPr) return false;
  const numId = elementValue(numPr, "numId");
  if (numId !== undefined) props.numId = numId.trim();
  const level = parseInteger(elementValue(numPr, "ilvl"));
  if (level !== null && level >= 0) props.ilvl = level;
  return true;
}

function applyPPr(props: ParagraphProps, pPr: XmlElement): void {
  for (const child of pPr.children) {
    if (typeof child === "string") continue;
    switch (child.name) {
      case "bidi":
        props.rtl = toggleOn(child);
        break;
      case "pageBreakBefore":
        props.newPage = toggleOn(child);
        break;
      case "jc": {
        const align = alignValue(attrValue(child, "val"));
        if (align !== null) props.align = align;
        break;
      }
      case "ind": {
        const left = parseNumber(
          attrValue(child, "left") ?? attrValue(child, "start"),
        );
        if (left !== null) props.indentPt = clamp(left / 20, -144, 432);
        const hanging = parseNumber(attrValue(child, "hanging"));
        const firstLine = parseNumber(attrValue(child, "firstLine"));
        if (hanging !== null) props.firstLinePt = clamp(-hanging / 20, -216, 0);
        else if (firstLine !== null) {
          props.firstLinePt = clamp(firstLine / 20, -216, 216);
        }
        break;
      }
      case "spacing": {
        const before = parseNumber(attrValue(child, "before"));
        if (before !== null) props.spaceBeforePt = clamp(before / 20, 0, 144);
        const after = parseNumber(attrValue(child, "after"));
        if (after !== null) props.spaceAfterPt = clamp(after / 20, 0, 144);
        break;
      }
      case "shd":
        props.background = parseColor(attrValue(child, "fill"));
        break;
      case "outlineLvl": {
        const level = parseInteger(attrValue(child, "val"));
        if (level !== null) props.outlineLvl = level;
        break;
      }
      default:
        break;
    }
  }
}

function headingFromStyleName(chain: StyleDef[]): number | null {
  for (const style of [...chain].reverse()) {
    const name = style.name.trim();
    if (/^title$/i.test(name)) return 1;
    const match = /^heading\s*([1-6])$/i.exec(name);
    if (match) return Number(match[1]);
  }
  return null;
}

function headingOf(
  outlineLvl: number | null,
  chain: StyleDef[],
): number | null {
  if (outlineLvl !== null)
    return outlineLvl >= 0 && outlineLvl <= 5 ? outlineLvl + 1 : null;
  return headingFromStyleName(chain);
}

function resolveParagraph(
  paragraph: XmlElement,
  styles: StyleSheet,
  numbering: Numbering,
): { props: ParagraphProps; heading: number | null; baseRun: RunProps } {
  const pPr = childrenNamed(paragraph, "pPr").at(0) ?? null;
  const explicitStyle = pPr ? elementValue(pPr, "pStyle") : undefined;
  const styleId = explicitStyle?.trim()
    ? explicitStyle.trim()
    : styles.defaultParagraphId;
  const chain = styleChain(styles, styleId);
  const props = defaultParagraphProps();
  const sources = [styles.docPPr, ...chain.map((style) => style.pPr), pPr];
  for (const source of sources) {
    if (!source) continue;
    // A list has indents of its own, unless what puts the paragraph into it says others.
    if (applyNumPr(props, source)) {
      const { pPr: own } = levelOf(numbering, props) ?? {};
      if (own) applyPPr(props, own);
    }
    applyPPr(props, source);
  }
  const baseRun = defaultRunProps();
  if (styles.docRPr) applyRPr(baseRun, styles.docRPr);
  for (const style of chain) if (style.rPr) applyRPr(baseRun, style.rPr);
  return { props, heading: headingOf(props.outlineLvl, chain), baseRun };
}

type NumberingLevel = {
  start: number;
  format: string;
  text: string;
  font: string | null;
  pPr: XmlElement | null;
};

type Numbering = {
  abstracts: Map<string, Map<number, NumberingLevel>>;
  nums: Map<
    string,
    {
      abstractId: string;
      starts: Map<number, number>;
      /** Those it has instead of the shared ones. */
      levels: Map<number, NumberingLevel>;
      begun: boolean;
    }
  >;
  /** By abstract list: those that share one go on counting where the last stopped. */
  counters: Map<string, (number | undefined)[]>;
};

const levelOf = (
  { abstracts, nums }: Numbering,
  { numId, ilvl }: Pick<ParagraphProps, "numId" | "ilvl">,
): NumberingLevel | undefined => {
  const num = nums.get(numId ?? "");
  return (
    num?.levels.get(ilvl) ?? abstracts.get(num?.abstractId ?? "")?.get(ilvl)
  );
};

/** The levels in `parent`. What one doesn't say is as in `shared`. */
function levelsIn(
  parent: XmlElement,
  shared?: Map<number, NumberingLevel>,
): Map<number, NumberingLevel> {
  const levels = new Map<number, NumberingLevel>();
  for (const level of childrenNamed(parent, "lvl")) {
    const index = parseInteger(attrValue(level, "ilvl"));
    if (index === null || index < 0) continue;
    const usual = shared?.get(index);
    const start = parseInteger(elementValue(level, "start"));
    const pPr = childrenNamed(level, "pPr").at(0);
    const rPr = childrenNamed(level, "rPr").at(0);
    const rFonts = rPr ? childrenNamed(rPr, "rFonts").at(0) : undefined;
    levels.set(index, {
      start: start ?? usual?.start ?? 1,
      format: (elementValue(level, "numFmt") ?? usual?.format ?? "decimal")
        .trim()
        .toLowerCase(),
      text: elementValue(level, "lvlText") ?? usual?.text ?? "",
      font: rFonts
        ? (attrValue(rFonts, "ascii") ?? attrValue(rFonts, "hAnsi") ?? null)
        : (usual?.font ?? null),
      pPr:
        pPr && usual?.pPr
          ? { ...pPr, children: [...usual.pPr.children, ...pPr.children] }
          : (pPr ?? usual?.pPr ?? null),
    });
  }
  return levels;
}

function parseNumbering(xml: string | null): Numbering {
  const numbering: Numbering = {
    abstracts: new Map(),
    nums: new Map(),
    counters: new Map(),
  };
  if (xml === null) return numbering;
  const root = parseXml(xml);
  const parent = firstNamed(root, "numbering") ?? root;
  const abstracts = childrenNamed(parent, "abstractNum");
  const byStyle = new Map<string, Map<number, NumberingLevel>>();
  for (const abstract of abstracts) {
    const id = attrValue(abstract, "abstractNumId");
    if (id === undefined) continue;
    const levels = levelsIn(abstract);
    numbering.abstracts.set(id, levels);
    const style = elementValue(abstract, "styleLink");
    if (style !== undefined) byStyle.set(style, levels);
  }
  // A list with a list style only names it: the levels are in another one.
  for (const abstract of abstracts) {
    const id = attrValue(abstract, "abstractNumId") ?? "";
    const levels = byStyle.get(elementValue(abstract, "numStyleLink") ?? "");
    if (levels && numbering.abstracts.get(id)?.size === 0)
      numbering.abstracts.set(id, levels);
  }
  for (const num of childrenNamed(parent, "num")) {
    const id = attrValue(num, "numId");
    if (id === undefined) continue;
    const abstractId = elementValue(num, "abstractNumId") ?? "";
    const shared = numbering.abstracts.get(abstractId);
    const starts = new Map<number, number>();
    const levels = new Map<number, NumberingLevel>();
    for (const override of childrenNamed(num, "lvlOverride")) {
      const index = parseInteger(attrValue(override, "ilvl"));
      const start = parseInteger(elementValue(override, "startOverride"));
      if (index !== null && index >= 0 && start !== null)
        starts.set(index, start);
      for (const [at, level] of levelsIn(override, shared))
        levels.set(at, level);
    }
    numbering.nums.set(id, {
      abstractId,
      starts,
      levels,
      begun: false,
    });
  }
  return numbering;
}

function formatNumber(value: number, format: string): string {
  switch (format) {
    case "decimal":
      return String(value);
    case "decimalzero":
      return String(value).padStart(2, "0");
    case "lowerletter":
      return asLetters(value).toLowerCase();
    case "upperletter":
      return asLetters(value).toUpperCase();
    case "lowerroman":
      return asRoman(value).toLowerCase();
    case "upperroman":
      return asRoman(value).toUpperCase();
    case "none":
      return "";
    default:
      return String(value);
  }
}

function listLabel(
  numbering: Numbering,
  numId: string,
  ilvl: number,
): string | null {
  if (numId === "0" || numId === "") return null;
  const num = numbering.nums.get(numId);
  if (!num) return null;
  const level = levelOf(numbering, { numId, ilvl });
  if (!level) return null;

  let counters = numbering.counters.get(num.abstractId);
  if (!counters) {
    counters = [];
    numbering.counters.set(num.abstractId, counters);
  }
  // Only a list that says so starts anew.
  if (!num.begun) for (const at of num.starts.keys()) counters[at] = undefined;
  num.begun = true;
  const startFor = (index: number, fallback: NumberingLevel): number =>
    num.starts.get(index) ?? fallback.start;
  const next = (counters[ilvl] ?? startFor(ilvl, level) - 1) + 1;
  counters[ilvl] = next;
  // Advancing a level resets every deeper level.
  counters.length = ilvl + 1;

  if (level.format === "none") return null;
  if (level.format === "bullet") {
    const sign = signsIn(level.text === "" ? "•" : level.text, level.font);
    // The font Symbol has "-" and "*" where every font has them.
    return isSymbolFont(level.font) && !/^symbol/i.test(level.font.trim())
      ? lettersAsSymbols(sign, level.font)
      : sign;
  }
  return level.text.replace(/%([1-9])/g, (whole, digit: string) => {
    const index = Number(digit) - 1;
    const target = levelOf(numbering, { numId, ilvl: index });
    if (!target) return whole;
    const count =
      index === ilvl ? next : (counters[index] ?? startFor(index, target));
    return formatNumber(count, target.format);
  });
}

type Relationships = ReturnType<typeof targetsOf>;

function hyperlinkHref(
  element: XmlElement,
  rels: Relationships,
): string | null {
  const link = safeLink(rels.get(attrValue(element, "id") ?? "")?.outside);
  return link?.startsWith("#") ? null : link;
}

const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  jfif: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
};

function imageType(path: string): string | null {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  if (dot < 0) return null;
  return IMAGE_TYPES[base.slice(dot + 1).toLowerCase()] ?? null;
}

function emuToPx(value: string | undefined, scale = 1): number | null {
  const emu = parseNumber(value);
  return emu === null || emu <= 0
    ? null
    : clamp(Math.round((emu * scale) / 9525), 1, 4000);
}

function findFirst(
  parent: XmlElement,
  name: string,
  skip: ReadonlySet<string>,
): XmlElement | null {
  for (const child of parent.children) {
    if (typeof child === "string" || skip.has(child.name)) continue;
    if (child.name === name) return child;
    const found = findFirst(child, name, skip);
    if (found) return found;
  }
  return null;
}

function findAll(
  parent: XmlElement,
  name: string,
  skip: ReadonlySet<string>,
): XmlElement[] {
  return elementsOf(parent).flatMap((child) =>
    skip.has(child.name)
      ? []
      : child.name === name
        ? [child]
        : findAll(child, name, skip),
  );
}

function altText(docPr: XmlElement | null): string {
  if (!docPr) return "";
  const description = attrValue(docPr, "descr");
  if (description !== undefined && description !== "") return description;
  return attrValue(docPr, "title") ?? "";
}

type NoteReference = {
  kind: "footnote" | "endnote";
  element: XmlElement;
  inline: { kind: "NOTE"; label: string };
  blocks: DocxBlock[];
};

type BorderSides = {
  top?: DocxBorder;
  right?: DocxBorder;
  bottom?: DocxBorder;
  left?: DocxBorder;
  insideH?: DocxBorder;
  insideV?: DocxBorder;
};

function parseBorder(element: XmlElement): DocxBorder {
  const value = attrValue(element, "val")?.trim().toLowerCase();
  if (value === "none" || value === "nil") return "none";
  const size = parseNumber(attrValue(element, "sz"));
  return size !== null && size >= 12 ? "thick" : "thin";
}

function borderSide(name: string): keyof BorderSides | null {
  switch (name) {
    case "top":
    case "right":
    case "bottom":
    case "left":
    case "insideH":
    case "insideV":
      return name;
    case "start":
      return "left";
    case "end":
      return "right";
    default:
      return null;
  }
}

function parseBorders(parent: XmlElement): BorderSides {
  const borders: BorderSides = {};
  for (const child of parent.children) {
    if (typeof child === "string") continue;
    const side = borderSide(child.name);
    if (side) borders[side] = parseBorder(child);
  }
  return borders;
}

function mergeBorders(target: BorderSides, source: BorderSides): void {
  for (const key of [
    "top",
    "right",
    "bottom",
    "left",
    "insideH",
    "insideV",
  ] as const) {
    const value = source[key];
    if (value !== undefined) target[key] = value;
  }
}

function tableStyleBorders(
  styles: StyleSheet,
  styleId: string | undefined,
): BorderSides {
  const borders: BorderSides = {};
  if (styleId === undefined) return borders;
  for (const style of styleChain(styles, styleId)) {
    if (style.tblPr) {
      const tblBorders = childrenNamed(style.tblPr, "tblBorders").at(0);
      if (tblBorders) mergeBorders(borders, parseBorders(tblBorders));
    }
    if (style.tcPr) {
      const tcBorders = childrenNamed(style.tcPr, "tcBorders").at(0);
      if (tcBorders) mergeBorders(borders, parseBorders(tcBorders));
    }
  }
  return borders;
}

function verticalAlignValue(
  value: string | undefined,
): DocxCell["verticalAlign"] {
  switch (value?.trim().toLowerCase()) {
    case "center":
    case "middle":
      return "middle";
    case "bottom":
      return "bottom";
    default:
      return "top";
  }
}

function gridSpanValue(value: string | undefined): number {
  const span = parseInteger(value);
  return span !== null && span > 0 ? span : 1;
}

function equalColumns(count: number): number[] {
  const shares = Array.from({ length: count }, () => 100 / count);
  if (count > 1) {
    const before = shares.slice(0, -1).reduce((sum, share) => sum + share, 0);
    shares[count - 1] = 100 - before;
  }
  return shares;
}

function tableColumns(widths: number[], rowColumns: number): number[] {
  if (widths.length > 0 && widths.every((width) => width > 0)) {
    const total = widths.reduce((sum, width) => sum + width, 0);
    const shares = widths.map((width) => (width / total) * 100);
    if (shares.length > 1) {
      const before = shares.slice(0, -1).reduce((sum, share) => sum + share, 0);
      shares[shares.length - 1] = 100 - before;
    }
    return shares;
  }
  return equalColumns(widths.length > 0 ? widths.length : rowColumns);
}

/**
 * A field the reader is inside. Fields nest, and their markers sit in
 * separate runs, so the open ones are kept as a stack. Only a legacy form
 * field changes what shows: Word shades its text grey and draws its
 * checkbox or chosen list entry, which has no text of its own.
 */
type OpenField = {
  form: "TEXT" | "CHECKBOX" | "DROPDOWN" | null;
  checked: boolean;
  choice: string;
  showingResult: boolean;
};

/** Word's grey for form fields, unless the file turns the shading off. */
const FORM_FIELD_SHADING = "D9D9D9";

type LayoutRun = {
  parts: Map<string, Uint8Array<ArrayBuffer>>;
  styles: StyleSheet;
  numbering: Numbering;
  rels: Relationships;
  footnotes: Map<string, XmlElement>;
  endnotes: Map<string, XmlElement>;
  /** The parts that the notes are in. */
  notePaths: Record<NoteReference["kind"], string>;
  sections: XmlElement[];
  sectionIndex: Map<XmlElement, number>;
  bodySectPr: XmlElement | null;
  pages: DocxPage[];
  header: DocxBlock[];
  footer: DocxBlock[];
  pictures: Record<string, Blob>;
  noteRefs: NoteReference[];
  state: { count: number; parts: number; cut: boolean };
  pendingPageBreak: boolean;
  page: DocxLayout["page"];
  baseSizePt: number;
  font: string | null;
  fields: OpenField[];
  shadeForms: boolean;
};

function takeBlock(run: LayoutRun): boolean {
  if (run.state.count >= DOCX_MOST_BLOCKS) {
    run.state.cut = true;
    return false;
  }
  run.state.count += 1;
  return true;
}

function takePart(run: LayoutRun): boolean {
  if (run.state.parts >= DOCX_MOST_PARTS) {
    run.state.cut = true;
    return false;
  }
  run.state.parts += 1;
  return true;
}

function addBodyBlock(run: LayoutRun, block: DocxBlock): void {
  if (run.pendingPageBreak) {
    run.pages.push({ blocks: [] });
    run.pendingPageBreak = false;
  }
  run.pages[run.pages.length - 1].blocks.push(block);
}

function showsPrompt(control: XmlElement): boolean {
  return childrenNamed(control, "sdtPr").some(
    (settings) => childrenNamed(settings, "showingPlcHdr").length > 0,
  );
}

function pictureKeyForRel(
  id: string | undefined,
  run: LayoutRun,
): string | null {
  const rel = run.rels.get(id ?? "");
  if (!rel || rel.outside !== null) return null;
  const { path } = rel;
  const type = imageType(path);
  const bytes = run.parts.get(path);
  if (type === null || bytes === undefined) return null;
  run.pictures[path] ??= new Blob([bytes], { type });
  return path;
}

function collectTextBoxes(
  element: XmlElement,
  prompt: boolean,
  run: LayoutRun,
  boxes: DocxBlock[][],
): void {
  for (const child of element.children) {
    if (typeof child === "string") continue;
    if (
      child.name === "Fallback" ||
      child.name === "del" ||
      child.name === "moveFrom"
    )
      continue;
    if (child.name === "txbxContent") {
      if (!takePart(run)) continue;
      const blocks: DocxBlock[] = [];
      layoutContainer(child, prompt, run, (block) => blocks.push(block));
      boxes.push(blocks);
      continue;
    }
    collectTextBoxes(child, prompt, run, boxes);
  }
}

/** What isn't drawn here, and only named. */
const OTHERS = [
  ["chart", "Chart"],
  ["relIds", "Diagram"],
] as const;

/** What a formula says, on one line: `(a+b)/c`, with raised and lowered letters. */
function readFormula(
  element: XmlElement,
  position: DocxRunStyle["position"],
  say: (text: string, position: DocxRunStyle["position"]) => void,
): void {
  const part = (name: string, at = position) => {
    for (const each of childrenNamed(element, name)) readFormula(each, at, say);
  };
  /** In brackets, unless it is a single number or name. */
  const whole = (name: string) => {
    const pieces: Parameters<typeof say>[] = [];
    for (const each of childrenNamed(element, name))
      readFormula(each, position, (...piece) => pieces.push(piece));
    const short = pieces.every(([text]) => /^[\p{L}\p{N}.,]*$/u.test(text));
    if (!short) say("(", position);
    for (const piece of pieces) say(...piece);
    if (!short) say(")", position);
  };
  const sign = (name: string, usual: string) => {
    const [settings] = childrenNamed(element, `${element.name}Pr`);
    return (settings && elementValue(settings, name)) ?? usual;
  };
  switch (element.name) {
    case "t":
      say(textOf(element), position);
      return;
    case "f":
      whole("num");
      say("/", position);
      whole("den");
      return;
    case "sSup":
    case "sSub":
    case "sSubSup":
      part("e");
      part("sub", "sub");
      part("sup", "super");
      return;
    case "sPre":
      part("sup", "super");
      part("sub", "sub");
      part("e");
      return;
    case "rad":
      part("deg", "super");
      say("√", position);
      whole("e");
      return;
    case "nary":
      say(sign("chr", "∫"), position);
      part("sub", "sub");
      part("sup", "super");
      say("\u2009", position);
      part("e");
      return;
    case "d":
      say(sign("begChr", "("), position);
      childrenNamed(element, "e").forEach((each, i) => {
        if (i > 0) say(sign("sepChr", "|"), position);
        readFormula(each, position, say);
      });
      say(sign("endChr", ")"), position);
      return;
    case "m":
      childrenNamed(element, "mr").forEach((row, r) => {
        if (r > 0) say("; ", position);
        childrenNamed(row, "e").forEach((each, i) => {
          if (i > 0) say(", ", position);
          readFormula(each, position, say);
        });
      });
      return;
    case "eqArr":
      childrenNamed(element, "e").forEach((each, i) => {
        if (i > 0) say("; ", position);
        // Each "&" only lines the equations up: one marks the place, the next leaves room.
        let marks = 0;
        readFormula(each, position, (text, at) =>
          say(
            text.replace(/&/g, () => (++marks % 2 === 1 ? "" : " ")),
            at,
          ),
        );
      });
      return;
    default:
      for (const child of element.children)
        if (typeof child !== "string" && !/Pr$/.test(child.name))
          readFormula(child, position, say);
  }
}

type DrawnPicture = {
  blip: XmlElement;
  /** What has its size and description. */
  holder: XmlElement | null;
  /** How much larger or smaller the groups around it draw it. */
  across: number;
  down: number;
};

function picturesIn(
  parent: XmlElement,
  skip: ReadonlySet<string>,
  around: Omit<DrawnPicture, "blip"> = { holder: null, across: 1, down: 1 },
): DrawnPicture[] {
  const [group] = childrenNamed(parent, "grpSpPr");
  const frame = childNamed(group, "xfrm");
  const scale = (side: "cx" | "cy") => {
    const outside = parseNumber(childNamed(frame, "ext")?.attributes[side]);
    const inside = parseNumber(childNamed(frame, "chExt")?.attributes[side]);
    return outside && inside ? outside / inside : 1;
  };
  const here = {
    holder: ["pic", "wsp"].includes(parent.name) ? parent : around.holder,
    across: around.across * scale("cx"),
    down: around.down * scale("cy"),
  };
  return elementsOf(parent).flatMap((child) =>
    skip.has(child.name)
      ? []
      : child.name === "blip"
        ? [{ blip: child, ...here }]
        : picturesIn(child, skip, here),
  );
}

function readDrawing(
  drawing: XmlElement,
  prompt: boolean,
  run: LayoutRun,
  boxes: DocxBlock[][],
  push: (inline: DocxInline) => void,
): void {
  const skip = new Set(["Fallback", "del", "moveFrom", "txbxContent"]);
  const pictures = picturesIn(drawing, skip);
  const extent = findFirst(drawing, "extent", skip);
  const about = altText(findFirst(drawing, "docPr", skip));
  const add = (
    key: string | null,
    size: XmlElement | null,
    alt: string,
    { across, down } = { across: 1, down: 1 },
  ) =>
    push({
      kind: "PICTURE",
      picture: key ?? "",
      widthPx: emuToPx(size?.attributes.cx, across),
      heightPx: emuToPx(size?.attributes.cy, down),
      alt,
    });
  let unsaid = about;
  for (const picture of pictures) {
    const { blip, holder } = picture;
    const id = attrValue(blip, "embed") ?? attrValue(blip, "link");
    const key = pictureKeyForRel(id, run);
    // One from elsewhere, or in a format that only Windows draws, says that it is there.
    if (key === null && !run.rels.has(id ?? "")) continue;
    if (pictures.length === 1) {
      add(key, extent, about);
      continue;
    }
    // The size and the words of the drawing are those of the whole group. The
    // words go before those of its first picture.
    const frame = childNamed(childNamed(holder, "spPr"), "xfrm");
    const own = altText(holder && findFirst(holder, "cNvPr", skip));
    const alt = [...new Set([unsaid, own])].filter(Boolean).join(": ");
    unsaid = "";
    add(key, childNamed(frame, "ext"), alt, picture);
  }
  const other = OTHERS.find(
    ([name]) => pictures.length === 0 && findFirst(drawing, name, skip),
  );
  if (other) add(null, extent, [other[1], about].filter(Boolean).join(": "));
  collectTextBoxes(drawing, prompt, run, boxes);
}

function readPict(
  pict: XmlElement,
  prompt: boolean,
  run: LayoutRun,
  boxes: DocxBlock[][],
  push: (inline: DocxInline) => void,
): void {
  const skip = new Set(["Fallback", "del", "moveFrom", "txbxContent"]);
  for (const imageData of findAll(pict, "imagedata", skip)) {
    const id = attrValue(imageData, "id");
    const key = pictureKeyForRel(id, run);
    if (key === null && !run.rels.has(id ?? "")) continue;
    push({
      kind: "PICTURE",
      picture: key ?? "",
      widthPx: null,
      heightPx: null,
      alt: "",
    });
  }
  collectTextBoxes(pict, prompt, run, boxes);
}

function noteMark(
  kind: "footnote" | "endnote",
  id: string,
  run: LayoutRun,
): DocxInline | null {
  const element =
    kind === "footnote" ? run.footnotes.get(id) : run.endnotes.get(id);
  if (!element) return null;
  // A mark that finds no room in the text has no note either.
  if (
    run.noteRefs.length >= DOCX_MOST_BLOCKS ||
    run.state.parts >= DOCX_MOST_PARTS
  ) {
    run.state.cut = true;
    return null;
  }
  const inline: DocxInline = { kind: "NOTE", label: "" };
  run.noteRefs.push({ kind, element, inline, blocks: [] });
  return inline;
}

function openField(fldChar: XmlElement): OpenField {
  const field: OpenField = {
    form: null,
    checked: false,
    choice: "",
    showingResult: false,
  };
  const data = childrenNamed(fldChar, "ffData").at(0);
  if (!data) return field;
  const checkBox = childrenNamed(data, "checkBox").at(0);
  const list = childrenNamed(data, "ddList").at(0);
  if (checkBox) {
    const checked = childrenNamed(checkBox, "checked").at(0);
    const byDefault = childrenNamed(checkBox, "default").at(0);
    field.form = "CHECKBOX";
    if (checked) field.checked = toggleOn(checked);
    else if (byDefault) field.checked = toggleOn(byDefault);
  } else if (list) {
    const entries = childrenNamed(list, "listEntry").map(
      (entry) => attrValue(entry, "val") ?? "",
    );
    const at =
      parseInteger(elementValue(list, "result")) ??
      parseInteger(elementValue(list, "default")) ??
      0;
    field.form = "DROPDOWN";
    field.choice = entries.at(at >= 0 ? at : 0) ?? entries.at(0) ?? "";
  } else if (childrenNamed(data, "textInput").length > 0) {
    field.form = "TEXT";
  }
  return field;
}

function inFormText(run: LayoutRun): boolean {
  return run.fields.some((field) => field.form !== null && field.showingResult);
}

function readRun(
  element: XmlElement,
  href: string | null,
  prompt: boolean,
  run: LayoutRun,
  baseRun: RunProps,
  boxes: DocxBlock[][],
  push: (inline: DocxInline) => void,
  onPageBreak: () => void,
): void {
  const directRPr = childrenNamed(element, "rPr").at(0) ?? null;
  const props = { ...baseRun };
  if (directRPr) {
    const styleId = elementValue(directRPr, "rStyle");
    if (styleId !== undefined && styleId.trim() !== "") {
      for (const style of styleChain(run.styles, styleId.trim()))
        if (style.rPr) applyRPr(props, style.rPr);
    }
    applyRPr(props, directRPr);
  }
  if (props.vanish) return;
  const plain = runStyle(props, prompt);
  const shaded: DocxRunStyle = {
    ...plain,
    background: plain.background ?? FORM_FIELD_SHADING,
  };
  const formStyle = () => (run.shadeForms ? shaded : plain);
  const text = (value: string) => {
    if (value === "") return;
    const style = inFormText(run) ? formStyle() : plain;
    push({ kind: "TEXT", text: value, style, href });
  };
  const fieldMark = (fldChar: XmlElement) => {
    const type = attrValue(fldChar, "fldCharType")?.trim().toLowerCase();
    if (type === "begin") run.fields.push(openField(fldChar));
    else if (type === "separate") {
      const field = run.fields.at(-1);
      if (field) field.showingResult = true;
    } else if (type === "end") {
      const field = run.fields.pop();
      if (!field || field.showingResult) return;
      // A checkbox or list has no result text, so Word draws it from its data.
      const shown =
        field.form === "CHECKBOX"
          ? field.checked
            ? "\u2612"
            : "\u2610"
          : field.form === "DROPDOWN"
            ? field.choice
            : "";
      if (shown !== "")
        push({ kind: "TEXT", text: shown, style: formStyle(), href });
    }
  };
  const children = (parent: XmlElement) => {
    for (const child of parent.children) {
      if (typeof child === "string" || SKIPPED.has(child.name)) continue;
      switch (child.name) {
        case "t": {
          const content = textOf(child);
          text(
            isSymbolFont(props.font) ? signsIn(content, props.font) : content,
          );
          break;
        }
        case "tab":
        case "ptab":
          push({ kind: "TAB" });
          break;
        case "fldChar":
          fieldMark(child);
          break;
        case "br":
        case "cr":
          if (
            child.name === "br" &&
            attrValue(child, "type")?.trim().toLowerCase() === "page"
          )
            onPageBreak();
          else push({ kind: "BREAK" });
          break;
        case "noBreakHyphen":
          text("-");
          break;
        case "softHyphen":
          break;
        case "sym":
          text(mapSymbolElement(child));
          break;
        case "footnoteReference":
        case "endnoteReference": {
          const id = attrValue(child, "id");
          if (id !== undefined) {
            const mark = noteMark(
              child.name === "footnoteReference" ? "footnote" : "endnote",
              id,
              run,
            );
            if (mark) push(mark);
          }
          break;
        }
        case "drawing":
          readDrawing(child, prompt, run, boxes, push);
          break;
        case "pict":
        case "object":
          readPict(child, prompt, run, boxes, push);
          break;
        // Small letters over a word say how it is read.
        case "ruby": {
          const [above] = childrenNamed(child, "rt");
          for (const base of childrenNamed(child, "rubyBase"))
            readInline(
              ...([base, href, prompt, run, baseRun, boxes, push] as const),
              onPageBreak,
            );
          if (above && textOf(above)) text(` (${textOf(above)})`);
          break;
        }
        case "txbxContent": {
          if (!takePart(run)) break;
          const blocks: DocxBlock[] = [];
          layoutContainer(child, prompt, run, (block) => blocks.push(block));
          boxes.push(blocks);
          break;
        }
        default:
          if (BLOCK_WRAPPERS.has(child.name)) children(child);
          break;
      }
    }
  };
  children(element);
}

function readInline(
  element: XmlElement,
  href: string | null,
  prompt: boolean,
  run: LayoutRun,
  baseRun: RunProps,
  boxes: DocxBlock[][],
  push: (inline: DocxInline) => void,
  onPageBreak: () => void,
): void {
  for (const child of element.children) {
    if (typeof child === "string" || SKIPPED.has(child.name)) continue;
    if (child.name === "r") {
      readRun(child, href, prompt, run, baseRun, boxes, push, onPageBreak);
    } else if (child.name === "hyperlink") {
      readInline(
        child,
        hyperlinkHref(child, run.rels),
        prompt,
        run,
        baseRun,
        boxes,
        push,
        onPageBreak,
      );
    } else if (child.name === "sdt") {
      const content = childrenNamed(child, "sdtContent").at(0);
      if (content)
        readInline(
          content,
          href,
          prompt || showsPrompt(child),
          run,
          baseRun,
          boxes,
          push,
          onPageBreak,
        );
    } else if (child.name === "txbxContent") {
      if (!takePart(run)) continue;
      const blocks: DocxBlock[] = [];
      layoutContainer(child, prompt, run, (block) => blocks.push(block));
      boxes.push(blocks);
    } else if (child.name === "oMath" || child.name === "oMathPara") {
      const style = runStyle(baseRun, prompt);
      readFormula(child, "baseline", (text, position) => {
        if (text)
          push({ kind: "TEXT", text, style: { ...style, position }, href });
      });
    } else if (BLOCK_WRAPPERS.has(child.name)) {
      readInline(child, href, prompt, run, baseRun, boxes, push, onPageBreak);
    }
  }
}

function sameStyle(a: DocxRunStyle, b: DocxRunStyle): boolean {
  return (Object.keys(a) as (keyof DocxRunStyle)[]).every(
    (key) => a[key] === b[key],
  );
}

/**
 * Adds an inline, joining text to the text before it when both look the
 * same. Word splits a line into many runs as it is edited; joined, a blank
 * form field is one grey box rather than a row of them.
 */
function addInline(inlines: DocxInline[], inline: DocxInline): void {
  const last = inlines.at(-1);
  if (
    inline.kind === "TEXT" &&
    last?.kind === "TEXT" &&
    last.href === inline.href &&
    sameStyle(last.style, inline.style)
  ) {
    inlines[inlines.length - 1] = { ...last, text: last.text + inline.text };
    return;
  }
  inlines.push(inline);
}

function parseParagraph(
  paragraph: XmlElement,
  prompt: boolean,
  run: LayoutRun,
): { newPage: boolean; segments: DocxParagraph[] } {
  const { props, heading, baseRun } = resolveParagraph(
    paragraph,
    run.styles,
    run.numbering,
  );
  const parts: DocxInline[][] = [];
  let current: DocxInline[] = [];
  const boxes: DocxBlock[][] = [];
  const onPageBreak = () => {
    parts.push(current);
    current = [];
  };
  // A form field lives in one paragraph. Starting each paragraph with no
  // open fields keeps a field a file never ends from shading what follows.
  const outerFields = run.fields;
  run.fields = [];
  try {
    readInline(
      paragraph,
      null,
      prompt,
      run,
      baseRun,
      boxes,
      (inline) => {
        if (takePart(run)) addInline(current, inline);
      },
      onPageBreak,
    );
  } finally {
    run.fields = outerFields;
  }
  parts.push(current);
  const label = listLabel(run.numbering, props.numId ?? "0", props.ilvl);
  // One number for an item, where its text begins. What follows a page break is
  // in line with that text.
  const begins = Math.max(
    parts.findIndex((inlines) =>
      inlines.some((each) => each.kind !== "TEXT" || each.text.trim() !== ""),
    ),
    0,
  );
  const segments = parts.map((inlines, index): DocxParagraph => ({
    kind: "PARAGRAPH",
    inlines,
    align: props.align,
    rtl: props.rtl,
    heading,
    label: index === begins ? label : null,
    indentPt: props.indentPt,
    firstLinePt: index <= begins || label === null ? props.firstLinePt : 0,
    spaceBeforePt: props.spaceBeforePt,
    spaceAfterPt: props.spaceAfterPt,
    background: props.background,
    boxes: index === 0 ? boxes : [],
  }));
  return { newPage: props.newPage, segments };
}

type CellWork = {
  cell: DocxCell;
  startCol: number;
  startRow: number;
  /** Whether its row begins with it. */
  first: boolean;
  ownBorders: BorderSides;
};

/** The rows of a table or the cells of a row, also those in a content control. */
function tableParts(
  parent: XmlElement,
  name: "tr" | "tc",
  prompt: boolean,
): { element: XmlElement; prompt: boolean }[] {
  return parent.children.flatMap((child) => {
    if (typeof child === "string" || SKIPPED.has(child.name)) return [];
    if (child.name === name) return [{ element: child, prompt }];
    if (child.name === "sdt")
      return tableParts(child, name, prompt || showsPrompt(child));
    return BLOCK_WRAPPERS.has(child.name)
      ? tableParts(child, name, prompt)
      : [];
  });
}

function parseTable(
  table: XmlElement,
  prompt: boolean,
  run: LayoutRun,
): DocxTable {
  const tblPr = childrenNamed(table, "tblPr").at(0) ?? null;
  const styleId = tblPr ? elementValue(tblPr, "tblStyle") : undefined;
  const tableBorders = tableStyleBorders(run.styles, styleId);
  if (tblPr) {
    const borders = childrenNamed(tblPr, "tblBorders").at(0);
    if (borders) mergeBorders(tableBorders, parseBorders(borders));
  }
  let rtl = false;
  const chain = styleChain(run.styles, styleId ?? null);
  for (const settings of [...chain.map((style) => style.tblPr), tblPr]) {
    const bidi = settings && childrenNamed(settings, "bidiVisual").at(0);
    if (bidi) rtl = toggleOn(bidi);
  }
  const widths: number[] = [];
  const grid = childrenNamed(table, "tblGrid").at(0);
  if (grid) {
    for (const column of childrenNamed(grid, "gridCol").slice(
      0,
      MOST_COLUMNS,
    )) {
      if (!takePart(run)) break;
      widths.push(parseNumber(attrValue(column, "w")) ?? 0);
    }
  }
  const rowElements = tableParts(table, "tr", prompt);
  const openMerges = new Map<number, DocxCell>();
  const workRows: CellWork[][] = [];
  let rowColumns = 0;
  for (let rowIndex = 0; rowIndex < rowElements.length; rowIndex += 1) {
    if (!takePart(run)) break;
    const workRow: CellWork[] = [];
    const continued = new Set<number>();
    const activeBefore = new Map(openMerges);
    const row = rowElements[rowIndex];
    const trPr = childrenNamed(row.element, "trPr").at(0);
    // Columns that the row leaves free before its first cell. Word has at most 63.
    const free = clamp(
      parseInteger(trPr && elementValue(trPr, "gridBefore")) ?? 0,
      0,
      (widths.length || 63) - 1,
    );
    if (free > 0 && takePart(run))
      workRow.push({
        cell: {
          blocks: [],
          colSpan: free,
          rowSpan: 1,
          background: null,
          borders: { top: "none", right: "none", bottom: "none", left: "none" },
          verticalAlign: "top",
        },
        startCol: 0,
        startRow: rowIndex,
        first: false,
        ownBorders: {
          top: "none",
          right: "none",
          bottom: "none",
          left: "none",
        },
      });
    let column = free;
    for (const { element: cellElement, prompt: asks } of tableParts(
      row.element,
      "tc",
      row.prompt,
    )) {
      if (column >= MOST_COLUMNS) {
        run.state.cut = true;
        break;
      }
      const tcPr = childrenNamed(cellElement, "tcPr").at(0) ?? null;
      const span = Math.min(
        gridSpanValue(tcPr ? elementValue(tcPr, "gridSpan") : undefined),
        MOST_COLUMNS - column,
      );
      const mergeElement = tcPr
        ? childrenNamed(tcPr, "vMerge").at(0)
        : undefined;
      const restart = mergeElement
        ? attrValue(mergeElement, "val")?.trim().toLowerCase() === "restart"
        : false;
      if (mergeElement && !restart) {
        const start = openMerges.get(column);
        if (start) {
          start.rowSpan += 1;
          continued.add(column);
          column += span;
          continue;
        }
      }
      if (!takePart(run)) break;
      const blocks: DocxBlock[] = [];
      layoutContainer(cellElement, asks, run, (block) => blocks.push(block));
      const shading = tcPr ? childrenNamed(tcPr, "shd").at(0) : undefined;
      const borders = tcPr ? childrenNamed(tcPr, "tcBorders").at(0) : undefined;
      const vertical = tcPr ? childrenNamed(tcPr, "vAlign").at(0) : undefined;
      const cell: DocxCell = {
        blocks,
        colSpan: span,
        rowSpan: 1,
        background: shading ? parseColor(attrValue(shading, "fill")) : null,
        borders: { top: "none", right: "none", bottom: "none", left: "none" },
        verticalAlign: verticalAlignValue(
          vertical ? attrValue(vertical, "val") : undefined,
        ),
      };
      workRow.push({
        cell,
        startCol: column,
        startRow: rowIndex,
        first: column === free,
        ownBorders: borders ? parseBorders(borders) : {},
      });
      if (mergeElement) openMerges.set(column, cell);
      else openMerges.delete(column);
      column += span;
    }
    rowColumns = Math.max(rowColumns, column);
    for (const [start, oldCell] of activeBefore)
      if (openMerges.get(start) === oldCell && !continued.has(start))
        openMerges.delete(start);
    workRows.push(workRow);
  }
  // Without a list of its columns, how many it has is known only now.
  if (widths.length === 0) run.state.parts += rowColumns;
  const gridColumns = Math.max(widths.length, rowColumns, 1);
  for (const workRow of workRows) {
    for (const work of workRow) {
      const { cell } = work;
      const endColumn = work.startCol + cell.colSpan - 1;
      const endRow = work.startRow + cell.rowSpan - 1;
      const side = (
        own: DocxBorder | undefined,
        outer: keyof BorderSides,
        inner: keyof BorderSides,
      ): DocxBorder => {
        if (own !== undefined) return own;
        const isOuter =
          (outer === "top" && work.startRow === 0) ||
          (outer === "bottom" && endRow === workRows.length - 1) ||
          (outer === "left" && work.first) ||
          (outer === "right" && endColumn === gridColumns - 1);
        return tableBorders[isOuter ? outer : inner] ?? "none";
      };
      // "Left" is where a row begins, which is on the right in Arabic.
      const start = side(work.ownBorders.left, "left", "insideV");
      const end = side(work.ownBorders.right, "right", "insideV");
      cell.borders = {
        top: side(work.ownBorders.top, "top", "insideH"),
        right: rtl ? start : end,
        bottom: side(work.ownBorders.bottom, "bottom", "insideH"),
        left: rtl ? end : start,
      };
    }
  }
  return {
    kind: "TABLE",
    rtl,
    columns: tableColumns(widths, gridColumns),
    rows: workRows.map((row) => row.map((work) => work.cell)),
  };
}

function layoutContainer(
  container: XmlElement,
  prompt: boolean,
  run: LayoutRun,
  emit: (block: DocxBlock) => void,
): void {
  for (const child of container.children) {
    if (typeof child === "string" || SKIPPED.has(child.name)) continue;
    if (child.name === "p") {
      if (!takeBlock(run)) return;
      const { segments } = parseParagraph(child, prompt, run);
      for (const [index, segment] of segments.entries()) {
        if (index > 0 && !takeBlock(run)) return;
        emit(segment);
      }
      continue;
    }
    if (child.name === "tbl") {
      if (!takeBlock(run)) return;
      emit(parseTable(child, prompt, run));
      continue;
    }
    if (child.name === "sdt") {
      const content = childrenNamed(child, "sdtContent").at(0);
      if (content)
        layoutContainer(content, prompt || showsPrompt(child), run, emit);
      continue;
    }
    if (BLOCK_WRAPPERS.has(child.name))
      layoutContainer(child, prompt, run, emit);
  }
}

function paragraphStartsNewPageAfter(
  paragraph: XmlElement,
  run: LayoutRun,
): boolean {
  const pPr = childrenNamed(paragraph, "pPr").at(0);
  if (!pPr) return false;
  const section = childrenNamed(pPr, "sectPr").at(0);
  if (!section) return false;
  const index = run.sectionIndex.get(section);
  if (index === undefined) return true;
  return !isContinuous(run.sections.at(index + 1));
}

function layoutBody(
  container: XmlElement,
  prompt: boolean,
  run: LayoutRun,
): void {
  for (const child of container.children) {
    if (typeof child === "string" || SKIPPED.has(child.name)) continue;
    if (child.name === "p") {
      if (!takeBlock(run)) return;
      const { newPage, segments } = parseParagraph(child, prompt, run);
      if (newPage && run.pages[run.pages.length - 1].blocks.length > 0)
        run.pendingPageBreak = true;
      for (const [index, segment] of segments.entries()) {
        if (index > 0) {
          if (
            index === segments.length - 1 &&
            segment.inlines.length === 0 &&
            segment.boxes.length === 0
          ) {
            run.pendingPageBreak = true;
            continue;
          }
          if (!takeBlock(run)) return;
          run.pendingPageBreak = true;
        }
        addBodyBlock(run, segment);
      }
      if (paragraphStartsNewPageAfter(child, run)) run.pendingPageBreak = true;
      continue;
    }
    if (child.name === "tbl") {
      if (!takeBlock(run)) return;
      addBodyBlock(run, parseTable(child, prompt, run));
      continue;
    }
    if (child.name === "sdt") {
      const content = childrenNamed(child, "sdtContent").at(0);
      if (content) layoutBody(content, prompt || showsPrompt(child), run);
      continue;
    }
    if (BLOCK_WRAPPERS.has(child.name)) layoutBody(child, prompt, run);
  }
}

function collectSections(element: XmlElement, sections: XmlElement[]): void {
  for (const child of element.children) {
    if (typeof child === "string" || child.name === "Fallback") continue;
    if (child.name === "del" || child.name === "moveFrom") continue;
    if (child.name === "sectPr") {
      sections.push(child);
      continue;
    }
    collectSections(child, sections);
  }
}

function isContinuous(section: XmlElement | undefined): boolean {
  return section
    ? elementValue(section, "type")?.trim().toLowerCase() === "continuous"
    : false;
}

function pageSetup(section: XmlElement | undefined): DocxLayout["page"] {
  const page = { ...DEFAULT_PAGE };
  if (!section) return page;
  const size = childrenNamed(section, "pgSz").at(0);
  if (size) {
    const width = parseNumber(attrValue(size, "w"));
    const height = parseNumber(attrValue(size, "h"));
    if (width !== null && width > 0)
      page.widthPt = clamp(width / 20, 144, 2000);
    if (height !== null && height > 0) {
      page.heightPt = clamp(height / 20, 144, 3000);
    }
  }
  const margins = childrenNamed(section, "pgMar").at(0);
  if (margins) {
    const top = parseNumber(attrValue(margins, "top"));
    const right = parseNumber(attrValue(margins, "right"));
    const bottom = parseNumber(attrValue(margins, "bottom"));
    const left = parseNumber(attrValue(margins, "left"));
    // A margin may not take more than a third of the page, so text stays.
    const side = (value: number) => clamp(value / 20, 0, page.widthPt / 3);
    const end = (value: number) => clamp(value / 20, 0, page.heightPt / 3);
    if (top !== null) page.marginTopPt = end(top);
    if (right !== null) page.marginRightPt = side(right);
    if (bottom !== null) page.marginBottomPt = end(bottom);
    if (left !== null) page.marginLeftPt = side(left);
  }
  return page;
}

function sectionReference(
  section: XmlElement | undefined,
  tagName: "headerReference" | "footerReference",
  run: LayoutRun,
): string | null {
  if (!section) return null;
  for (const reference of childrenNamed(section, tagName)) {
    const type = attrValue(reference, "type")?.trim().toLowerCase();
    if (type !== undefined && type !== "default") continue;
    const rel = run.rels.get(attrValue(reference, "id") ?? "");
    if (rel && rel.outside === null) return rel.path;
  }
  return null;
}

/**
 * Runs `lay` with the relationships of the part at `path`. A header, a
 * footer and the notes each keep their own, under the same ids as the
 * body's, so reading them through the body's would show another picture or
 * link to another address.
 */
function withPartRels<T>(run: LayoutRun, path: string, lay: () => T): T {
  const saved = run.rels;
  run.rels = targetsOf(run.parts, path);
  try {
    return lay();
  } finally {
    run.rels = saved;
  }
}

function layoutHeaderFooter(path: string | null, run: LayoutRun): DocxBlock[] {
  const blocks: DocxBlock[] = [];
  if (path === null) return blocks;
  const bytes = run.parts.get(path);
  if (!bytes) return blocks;
  const root = parseXml(xmlIn(bytes));
  const part = firstNamed(root, "hdr") ?? firstNamed(root, "ftr") ?? root;
  withPartRels(run, path, () => {
    layoutContainer(part, false, run, (block) => blocks.push(block));
  });
  return blocks;
}

function parseNotes(
  xml: string | null,
  containerName: string,
  noteName: string,
): Map<string, XmlElement> {
  const notes = new Map<string, XmlElement>();
  if (xml === null) return notes;
  const root = parseXml(xml);
  const parent = firstNamed(root, containerName) ?? root;
  for (const note of childrenNamed(parent, noteName)) {
    const id = attrValue(note, "id");
    if (id === undefined) continue;
    const type = attrValue(note, "type")?.trim().toLowerCase();
    if (
      type === "separator" ||
      type === "continuationseparator" ||
      type === "continuationnotice"
    )
      continue;
    notes.set(id, note);
  }
  return notes;
}

function layoutNotes(run: LayoutRun): DocxLayout["notes"] {
  let at = 0;
  while (at < run.noteRefs.length && at < DOCX_MOST_BLOCKS) {
    const ref = run.noteRefs[at];
    at += 1;
    withPartRels(run, run.notePaths[ref.kind], () => {
      layoutContainer(ref.element, false, run, (block) =>
        ref.blocks.push(block),
      );
    });
  }
  run.noteRefs.forEach((ref, index) => {
    ref.inline.label = String(index + 1);
  });
  const ordered = [
    ...run.noteRefs.filter((ref) => ref.kind === "footnote"),
    ...run.noteRefs.filter((ref) => ref.kind === "endnote"),
  ];
  return ordered.map((ref) => ({
    label: ref.inline.label,
    blocks: ref.blocks,
  }));
}

function shadesForms(xml: string | null): boolean {
  if (xml === null) return true;
  const settings = firstNamed(parseXml(xml), "settings");
  const off = settings
    ? childrenNamed(settings, "doNotShadeFormData").at(0)
    : undefined;
  return off === undefined || !toggleOn(off);
}

const LEFT_OUT =
  /(^|\/)(theme|embeddings|charts|diagrams|customxml|docprops|glossary|activex|fonts)\//;
const isDocxPart = (path: string): boolean =>
  (/\.(xml|rels)$/.test(path) || imageType(path) !== null) &&
  !LEFT_OUT.test(path);

/** Lays out a Word file (.docx). Fails for a file that isn't one, or is damaged. */
export async function readDocx(zip: Zip): Promise<DocxLayout> {
  const parts = await partsOf(zip, isDocxPart);
  // Usually word/document.xml, but some programs call it document2.xml.
  const main =
    [...targetsOf(parts, "").values()].find(
      ({ type }) => type === "officeDocument",
    )?.path ?? "word/document.xml";
  const document = firstNamed(parseXml(xmlIn(parts.get(main))), "document");
  const body = document && firstNamed(document, "body");
  if (!body) throw new Unreadable(NOT_WORD_FILE);
  const rels = targetsOf(parts, main);
  const pathOf = (type: string): string =>
    [...rels.values()].find((each) => each.type === type)?.path ??
    `word/${type}.xml`;
  const xmlOf = (type: string): string | null => {
    const content = parts.get(pathOf(type));
    return content ? xmlIn(content) : null;
  };
  const styles = parseStyles(xmlOf("styles"));
  const sections: XmlElement[] = [];
  collectSections(body, sections);
  const base = documentBase(styles);
  const run: LayoutRun = {
    parts,
    styles,
    numbering: parseNumbering(xmlOf("numbering")),
    rels,
    footnotes: parseNotes(xmlOf("footnotes"), "footnotes", "footnote"),
    endnotes: parseNotes(xmlOf("endnotes"), "endnotes", "endnote"),
    notePaths: { footnote: pathOf("footnotes"), endnote: pathOf("endnotes") },
    sections,
    sectionIndex: new Map(
      sections.map((section, index) => [section, index] as const),
    ),
    bodySectPr: childrenNamed(body, "sectPr").at(0) ?? null,
    pages: [{ blocks: [] }],
    header: [],
    footer: [],
    pictures: {},
    noteRefs: [],
    state: { count: 0, parts: 0, cut: false },
    pendingPageBreak: false,
    page: pageSetup(sections[0]),
    baseSizePt: base.baseSizePt,
    font: base.font,
    fields: [],
    shadeForms: shadesForms(xmlOf("settings")),
  };
  layoutBody(body, false, run);
  const part = (name: "headerReference" | "footerReference") =>
    layoutHeaderFooter(
      sectionReference(run.sections[0], name, run) ??
        sectionReference(run.bodySectPr ?? undefined, name, run),
      run,
    );
  const { state } = run;
  const before = state.parts + state.count;
  run.header = part("headerReference");
  run.footer = part("footerReference");
  // Counted once until here, but drawn on every page.
  const each = state.parts + state.count - before;
  if (each * run.pages.length > MOST_REPEATED) {
    run.header = [];
    run.footer = [];
    state.cut = true;
  }
  const notes = layoutNotes(run);
  return {
    is: "word",
    pages: run.pages,
    header: run.header,
    footer: run.footer,
    notes,
    page: run.page,
    baseSizePt: run.baseSizePt,
    font: run.font,
    pictures: run.pictures,
    cut: run.state.cut,
  };
}
