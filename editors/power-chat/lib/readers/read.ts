/**
 * Reads a file into plain data that the app draws.
 *
 * All readers are in one part, which is loaded with the first file. Firefox
 * lets a worker of ours take a part from a package's address only if that part
 * imports no others: Connect's rules name the address for scripts, and what a
 * script imports in a worker counts as a worker there. So only what stands
 * alone is loaded later: the colours for code, which are the largest of all.
 * file-reader.test.ts checks that.
 */
import type { FileKind } from "../file-kinds.js";
import { type Archive, openArchive } from "./archive.js";
import { readCsv } from "./csv.js";
import { type DocxLayout, readDocx } from "./docx.js";
import { isTooMuch } from "./drawing.js";
import type { Piece } from "./highlight.js";
import { spreadJson } from "./json.js";
import { languageOf, languageOfFile } from "./languages.js";
import {
  beginningOf,
  footnotesAfter,
  hasCode,
  type Markdown,
  readMarkdown as treeOf,
} from "./markdown.js";
import { decodePage } from "./page.js";
import { readPptx, type Slides } from "./pptx.js";
import { MOST, type Sheets } from "./sheet.js";
import {
  decodeText,
  LONGEST_LINE,
  LONGEST_PARAGRAPH,
  MOST_CHARS,
  tidyText,
} from "./text.js";
import { BROKEN, Unreadable } from "./unreadable.js";
import { readXlsx } from "./xlsx.js";
import { isZip, openZip } from "./zip.js";

export type TextFile = {
  is: "text";
  pieces: Piece[];
  /** Lines for people, which wrap; code and logs keep their lines. */
  prose: boolean;
  lines: number;
  /** There is more in the file than this. */
  cut: boolean;
  /** JSON from one long line, which got lines here. */
  spread: boolean;
};
/** A saved web page, as it is written. */
export type WebPage = { is: "page"; html: string };
export type Shown =
  | Markdown
  | TextFile
  | Sheets
  | DocxLayout
  | Slides
  | WebPage
  | Archive;
/** It isn't what its name says, but something else that can be shown. */
export type Other = { is: "other"; kind: FileKind };

export type Job = {
  file: Blob;
  name: string;
  /** `source` is a text exactly as it is written. */
  as:
    | "markdown"
    | "text"
    | "table"
    | "word"
    | "sheets"
    | "slides"
    | "page"
    | "archive"
    /** Only whether an SVG can be drawn: the browser does the rest. */
    | "drawing"
    | "source"
    /** The same for the clipboard: nothing draws it, so its lines stay whole. */
    | "copy";
  /** How many letters are enough, for the beginning of a text. */
  most?: number;
};
/** One file out of an archive. */
export type TakeJob = { file: Blob; name: string; as: "entry"; path: string };

const MOST_ENTRY = 64 * 1024 * 1024;
const MOST_WHOLE = 32_000_000;

/** How a part is loaded. The page, which lives longer, has a way that tries again. */
export type Load = <T>(load: () => Promise<T>) => Promise<T>;
const once: Load = (load) => load();
const loadHighlight = () => import("./highlight.js");

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

const PROSE =
  /^(?:.*\.(?:txt|text|md|markdown|mdown|mkd|mdx|mdc|rst|adoc|asciidoc|org|tex|srt|vtt|eml|nfo|vcf|ics)|readme|licen[cs]e|copying|notice|authors|contributors|changelog|changes|todo)$/i;

async function readText(
  { file, name, as, most = MOST_CHARS }: Job,
  text: string,
  load: Load,
): Promise<TextFile> {
  // The bytes that came may already be only the beginning.
  const cut = file.size > MOST_CHARS * 4;
  const copies = as === "copy";
  const language = copies ? null : languageOfFile(name);
  const spread =
    language === "json" && as !== "source"
      ? spreadJson(text, Math.min(most, MOST_CHARS))
      : null;
  const prose = PROSE.test(name);
  const longest = prose ? LONGEST_PARAGRAPH : LONGEST_LINE;
  const tidy = tidyText(spread ?? text, most, copies ? Infinity : longest);
  return {
    is: "text",
    pieces: language
      ? (await load(loadHighlight)).highlight(tidy.text, language)
      : [tidy.text],
    prose,
    lines: tidy.text.split("\n").length,
    cut: tidy.cut || (cut && spread === null),
    spread: spread !== null,
  };
}

async function readMarkdown(
  job: Job,
  text: string,
  load: Load,
): Promise<Shown> {
  const { most = MOST_CHARS } = job;
  // Twice as much, as a block that begins within `most` is read to its end.
  const enough = Math.min(MOST_CHARS, most * 2);
  const all = text.replace(/\r\n?/g, "\n");
  const tidy = beginningOf(all.slice(0, MOST_CHARS), enough);
  try {
    const colours = hasCode(tidy) ? await load(loadHighlight) : null;
    const markdown = treeOf(
      tidy,
      most,
      (code, language) =>
        colours ? colours.highlight(code, languageOf(language)) : [code],
      footnotesAfter(all, enough),
    );
    // Nothing but comments, or tags that mean nothing here.
    if (markdown.blocks.length === 0)
      return readText({ ...job, as: "source" }, text, load);
    return { ...markdown, cut: markdown.cut || text.length > enough };
  } catch (error) {
    // Thousands of quotes in quotes: as a text it can still be read.
    if (error instanceof RangeError)
      return readText({ ...job, as: "source" }, text, load);
    throw error;
  }
}

const starts = (bytes: Uint8Array, ...with_: number[]) =>
  with_.every((byte, i) => bytes[i] === byte);

/** What a file is that only pretends to be a text. */
function betterAs(bytes: Uint8Array): FileKind | null {
  if (starts(bytes, 0x25, 0x50, 0x44, 0x46, 0x2d)) return "pdf";
  if (starts(bytes, 0x50, 0x4b, 3, 4)) return "archive";
  const isPicture =
    starts(bytes, 0x89, 0x50, 0x4e, 0x47) ||
    starts(bytes, 0xff, 0xd8, 0xff) ||
    starts(bytes, 0x47, 0x49, 0x46, 0x38);
  return isPicture ? "picture" : null;
}

/** Word, Excel or PowerPoint: whichever it is, whatever its name says. */
async function readOffice(bytes: Uint8Array): Promise<Shown | Other> {
  if (starts(bytes, 0xd0, 0xcf, 0x11, 0xe0))
    throw new Unreadable(
      "This file has a password, or an Office format from before 2007. It can only be downloaded.",
    );
  if (starts(bytes, 0x25, 0x50, 0x44, 0x46))
    return { is: "other", kind: "pdf" };
  if (!isZip(bytes)) throw new Unreadable(BROKEN);
  const zip = openZip(bytes);
  const has = (folder: string) =>
    zip.entries.some(({ path }) => path.toLowerCase().startsWith(`${folder}/`));
  if (has("word")) return readDocx(zip);
  if (has("xl")) return readXlsx(zip);
  if (has("ppt")) return readPptx(zip);
  throw new Unreadable("This isn't an Office file, whatever its name says.");
}

/** Reads a file. Fails with a sentence for whoever opened it. */
export async function read(
  job: Job,
  load: Load = once,
): Promise<Shown | Other> {
  const { file, name, as } = job;
  if (file.size === 0) throw new Unreadable("This file is empty.");
  if (as === "word" || as === "sheets" || as === "slides")
    return readOffice(await bytesOf(file));
  if (as === "drawing") {
    if (isTooMuch(decodeText(await bytesOf(file))))
      throw new Unreadable(
        "There is too much in this drawing to show it here. Download it instead.",
      );
    return { is: "other", kind: "picture" };
  }
  if (as === "archive") {
    return (await openArchive(await bytesOf(file), name)).list;
  }
  if (as === "page") {
    const bytes = await bytesOf(file);
    const kind = betterAs(bytes);
    return kind
      ? { is: "other", kind }
      : { is: "page", html: decodePage(bytes) };
  }
  // Four bytes are the most that a letter takes. A table goes to a row, and
  // JSON is only JSON when all of it is there.
  const whole =
    as === "table" ||
    (file.size <= MOST_WHOLE &&
      /\.(?:json|geojson|webmanifest|har|ipynb|map)$/i.test(name));
  const enough = whole ? MOST_WHOLE : MOST_CHARS * 4;
  const bytes = await bytesOf(file.slice(0, enough));
  const kind = betterAs(bytes);
  if (kind) return { is: "other", kind };
  const text = decodeText(bytes);
  if (text.trim() === "")
    throw new Unreadable("There are only empty lines in this file.");
  if (as === "markdown") return readMarkdown(job, text, load);
  if (as === "table") {
    const { most } = job;
    const sheet = readCsv(text, name, most ? { ...MOST, letters: most } : MOST);
    return {
      is: "sheets",
      sheets: [{ ...sheet, cut: sheet.cut || file.size > enough }],
    };
  }
  return readText(job, text, load);
}

/** Takes one file out of an archive. */
export async function take({ file, name, path }: TakeJob): Promise<Blob> {
  const archive = await openArchive(await bytesOf(file), name);
  return new Blob([await archive.take(path, MOST_ENTRY)]);
}
