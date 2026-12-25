/**
 * The letters in a text file. Most files are in UTF-8. Windows also writes
 * UTF-16, and older programs one byte per letter, for which Windows-1252
 * fits the most.
 */
import { Unreadable } from "./unreadable.js";

/** More of a text isn't shown: nobody scrolls through it, and it gets slow. */
export const MOST_CHARS = 400_000;
/** A line with more is cut: browsers struggle with a line of a megabyte. */
const LONGEST_LINE = 5_000;
/** In a text that wraps, a line is a paragraph. */
const LONGEST_PARAGRAPH = 50_000;

export const NOT_TEXT = "This file isn't a text, whatever its name says.";

const mark = (bytes: Uint8Array): string | null => {
  const [a, b, c] = bytes;
  if (a === 0xef && b === 0xbb && c === 0xbf) return "utf-8";
  if (a === 0xff && b === 0xfe) return "utf-16le";
  if (a === 0xfe && b === 0xff) return "utf-16be";
  return null;
};

/** UTF-16 without a mark: every other byte of a plain letter is empty. */
function guessUtf16(head: Uint8Array): string | null {
  const empty = [0, 0];
  head.forEach((byte, i) => {
    if (byte === 0) empty[i % 2]++;
  });
  const half = head.length / 2;
  const [even, odd] = empty.map((count) => count / half);
  if (odd > 0.4 && even < 0.05) return "utf-16le";
  if (even > 0.4 && odd < 0.05) return "utf-16be";
  return null;
}

/** Bytes that no text has, other than the ones that colour a terminal. */
// eslint-disable-next-line no-control-regex
const STRANGE = /[\0-\x08\x0e-\x1a\x1c-\x1f]/g;

/** The text in the bytes. Fails for what isn't text, such as a renamed picture. */
export function decodeText(bytes: Uint8Array): string {
  const head = bytes.subarray(0, 4096);
  const charset = mark(bytes) ?? guessUtf16(head);
  // `stream`: these may be the first bytes only, cut in the middle of a letter.
  const read = (label: string, fatal = false) =>
    new TextDecoder(label, { fatal }).decode(bytes, { stream: true });
  let text: string;
  try {
    text = read(charset ?? "utf-8", !charset);
  } catch {
    // A single broken byte in a long log doesn't make it an old file.
    const loose = read("utf-8");
    const broken = loose.match(/\ufffd/g)?.length ?? 0;
    const whole = loose.match(/[\u0080-\ufffc\ufffe\uffff]/g)?.length ?? 0;
    text = whole > broken * 4 ? loose : read("windows-1252");
  }
  const strange = text.slice(0, 4096).match(STRANGE)?.length ?? 0;
  if (strange > head.length / 100) throw new Unreadable(NOT_TEXT);
  return text;
}

/**
 * A text to show, or its beginning: one kind of line break, no colours of a
 * terminal, and of an endless line only the start.
 */
export function tidyText(
  text: string,
  most = MOST_CHARS,
  prose = false,
): { text: string; cut: boolean } {
  const cut = text.length > most;
  let tidy = text
    .slice(0, most)
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[\d;?]*[ -/]*[@-~]/g, "")
    .replace(STRANGE, "\ufffd");
  if (cut) {
    // Not in the middle of a line, or of a letter made of two.
    const end = tidy.lastIndexOf("\n");
    tidy = (end > most / 2 ? tidy.slice(0, end) : tidy).replace(HALF, "");
  }
  const longest = prose ? LONGEST_PARAGRAPH : LONGEST_LINE;
  const lines = tidy.split("\n");
  if (lines.some((line) => line.length > longest))
    tidy = lines.map((line) => shorter(line, longest)).join("\n");
  return { text: tidy, cut };
}

/** The first half of a letter that is made of two. */
const HALF = /[\ud800-\udbff]$/;

const shorter = (line: string, longest: number): string =>
  line.length <= longest
    ? line
    : `${line.slice(0, longest).replace(HALF, "")} … (${(line.length - longest).toLocaleString("en")} more characters)`;
