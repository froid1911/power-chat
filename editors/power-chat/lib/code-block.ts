/** Blocks of code in messages: ``` with a language, or without. */
import type { Attachment } from "./api.js";
import { shortName } from "./heavy-page.js";
import { titleOf } from "./message-text.js";
import { hasParts } from "./page-parts.js";

/** Whether a block is a web page, or a piece of one, that can be shown. */
export const isWebPage = (code: string, language: string): boolean =>
  code.trim() !== "" &&
  (/^x?html?$/.test(language) ||
    (language === "" && /^\s*<(?:!doctype\s+html|html)\b/i.test(code)));

/** It has a look of its own, rather than being a few lines of code to talk about. */
export const drawsItself = (code: string): boolean =>
  hasParts(code) ||
  /<!doctype\s+html|<(?:html|body|style|svg)[\s>]|<[a-z][^<>]*\sstyle\s*=/i.test(
    code,
  );

/** The page's title as the name of a file. */
export function pageName(code: string): string {
  const name = titleOf(code)
    // What systems don't take in a name, or what turns its letters around.
    .replace(/[\p{C}\\/:*?"<>|]+/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s.]+/, "")
    .slice(0, 60)
    // Half an emoji, where the cut went through one.
    .replace(/\p{Cs}$/u, "")
    .trim();
  return `${name || "page"}.html`;
}

/** A page written into a message, as if it had been sent as a file. */
export function pageFile(code: string): { file: Attachment; bytes: Blob } {
  const bytes = new Blob([code], { type: "text/html;charset=utf-8" });
  return {
    bytes,
    file: {
      ...{ id: "code", ref: shortName(code), width: null, height: null },
      fileName: pageName(code),
      mimeType: "text/html",
      sizeBytes: bytes.size,
    },
  };
}

/** A line of a table or of a frame, drawn with letters. */
const DRAWN = /[\u2500-\u259f]|^\s*[|+].*[|+]\s*$/;

/** The lines, with those of a drawing apart from those that are only words. */
export function runsOf(code: string): { drawn: boolean; lines: string[] }[] {
  const runs: { drawn: boolean; lines: string[] }[] = [];
  for (const line of code.split("\n")) {
    const drawn = DRAWN.test(line);
    const last = runs.at(-1);
    if (last?.drawn === drawn) last.lines.push(line);
    else runs.push({ drawn, lines: [line] });
  }
  return runs;
}
