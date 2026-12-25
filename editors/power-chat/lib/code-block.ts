/** Blocks of code in messages: ``` with a language, or without. */
import type { Attachment } from "./api.js";
import { shortName } from "./heavy-page.js";

/** The word after ``` names the language, if nothing else is on that line. */
const WORD = /^([\w-]*|[a-z][\w+#.-]*)[ \t]*\r?\n/i;

/** What is between two ```: the language as it was written, and the code. */
export function blockIn(part: string): { language: string; code: string } {
  const [line, language = ""] = WORD.exec(part) ?? [""];
  return {
    language: language.toLowerCase(),
    code: part.slice(line.length).replace(/\n$/, ""),
  };
}

/** Whether a block is a web page, or a piece of one, that can be shown. */
export const isWebPage = (code: string, language: string): boolean =>
  code.trim() !== "" &&
  (/^x?html?$/.test(language) ||
    (language === "" && /^\s*<(?:!doctype\s+html|html)\b/i.test(code)));

/** It has a look of its own, rather than being a few lines of code to talk about. */
export const drawsItself = (code: string): boolean =>
  /<!doctype\s+html|<(?:html|body|style|svg)[\s>]|<[a-z][^<>]*\sstyle\s*=/i.test(
    code,
  );

/** A message that is a web page from its first letter to its last. */
export const isWholePage = (text: string): boolean =>
  /^\s*<(?:!doctype\s+html|html)\b[^]*<\/html>\s*$/i.test(text);

/** The page's title as the name of a file. */
export function pageName(code: string): string {
  const title = /<title[^>]*>([^<]{1,300})/i.exec(code)?.[1] ?? "";
  const name = title
    .replace(/&(?:#?\w+);/g, " ")
    // What systems don't take in a name, or what turns its letters around.
    .replace(/[\p{C}\\/:*?"<>|]+/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s.]+/, "")
    .slice(0, 60)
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
