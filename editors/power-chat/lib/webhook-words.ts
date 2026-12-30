/** Characters that show nothing, or turn the text around them. */
const HIDDEN =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000B-\u001F\u007F\u200B\u202A-\u202E\u2066-\u2069\uE000-\uF8FF]/g;
const MARKS = /[*_~`[\]<>|]/g;
/** A text without them. */
export const visible = (text: string) =>
  text.replace(/\r\n?/g, "\n").replace(HIDDEN, "");

/** An address in someone's words: not the . or ) after it. */
const ADDRESS = /(https?:\/\/[^\s<>]*[^\s<>.,;:!?'")\]])/;
/**
 * The same, or a path of Windows, which message-text.ts shows as it is
 * written. Not one with marks that could end a link's name or a table's cell.
 */
const ADDRESS_OR_PATH = new RegExp(
  String.raw`${ADDRESS.source.slice(0, -1)}|(?<![^\s("'])(?:[A-Za-z]:\\|\\\\[\w.$-]+\\)[^\s${"`"}[\]<>|]*(?!\S))`,
);

/**
 * Without a meaning in Markdown. An address stays a link that shows where it
 * leads, but without a preview: nobody here chose what that would show.
 */
const unmarked = (text: string, kept = ADDRESS_OR_PATH) =>
  text
    .split(kept)
    .map((part, i) => {
      if (i % 2 === 0) return part.replace(MARKS, "\\$&");
      return part.startsWith("http") ? `<${part}>` : part;
    })
    .join("");

/** Words within a line, which mean only themselves. */
export function words(text: string): string {
  return unmarked(visible(text).replace(/\s+/g, " ").trim());
}

/** The same for whole lines, where also a line's beginning has a meaning. */
export function wordsInLines(text: string, kept?: RegExp): string {
  return unmarked(visible(text), kept)
    .replace(/^([ \t]*)(-(?=[ \t-])|#(?=[# \t]))/gm, "$1\\$2")
    .replace(/^([ \t]*\d{1,9})([.)])(?=[ \t])/gm, "$1\\$2");
}

/**
 * The same for a card's line, with the marks in paths escaped too: a card
 * counts only while its line is the one that every version makes of it.
 */
export const wordsInCard = (text: string) => wordsInLines(text, ADDRESS);

/** An address that a browser may open, or null. */
export function addressIn(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2000) return null;
  try {
    const { protocol, username, password, href } = new URL(value.trim());
    if (protocol !== "https:" && protocol !== "http:") return null;
    return username || password ? null : href.replace(/[<>\s]/g, encodeURI);
  } catch {
    return null;
  }
}

/**
 * A link with a name in Markdown; only the name where the address is none.
 * Without a preview: the service says itself what is behind it, and a busy
 * repository would fill the channel with them.
 */
export function link(name: string, to: string | null): string {
  let label = name.replace(/\s+/g, " ").trim();
  if (!to) return label;
  if (!label) return to;
  // A link's name may have [brackets] only in pairs.
  if (/[[\]]/.test(label.replace(/\\?\[[^[\]]*\]/g, ""))) {
    label = label.replace(/\\?\[/g, "(").replace(/\\?\]/g, ")");
  }
  return `[${label}](<${to}>)`;
}

export const bold = (text: string) =>
  text && !/[*\n]/.test(text) ? `**${text}**` : text;
