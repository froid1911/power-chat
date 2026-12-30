/** What a search result shows of a message. */
import type { SearchResult } from "./api.js";
import { count, number } from "./format.js";
import { webhookCardIn, cardWords, detailWords } from "./webhook-card.js";
import { plainText } from "./message-text.js";

export function searchWords(content: string, words: string[]) {
  const card = webhookCardIn(content);
  if (!card) return plainText(content);
  const line = cardWords(card.line);
  const missing = words.filter((word) => !anyOf([word]).test(line));
  if (!missing.length) return line;
  const match = anyOf(missing);
  return (
    detailWords(card)
      .filter((part) => part.search(match) >= 0)
      .join("\n") || line
  );
}

/** The words of a search, without the signs around them. */
export const wordsOf = (query: string): string[] =>
  query
    .split(/\s+/)
    .filter((word) => !word.toLowerCase().startsWith("from:"))
    .flatMap(
      (word) => /[\p{L}\p{N}_](?:.*[\p{L}\p{N}_])?/su.exec(word)?.[0] ?? [],
    );

/** A word as it is written, or together: "e-mail" is also "email". */
function eitherWay(word: string): string {
  const written = word
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    // Phones write the curly one.
    .replace(/['’]/g, "['’]");
  const together = word.replace(/[^\p{L}\p{N}_]/gu, "");
  const ways =
    together && together !== word ? `(?:${written}|${together})` : written;
  // The server lets no word go on after "can't" and the like.
  return /[\p{L}\p{N}_]['’][\p{L}\p{N}_]{1,2}$/u.test(word)
    ? `${ways}(?![\\p{L}\\p{N}])`
    : ways;
}

/**
 * Finds any of these words, in a group of its own: only where a word begins,
 * as the server does.
 */
export const anyOf = (words: string[]) =>
  new RegExp(`(?<![\\p{L}\\p{N}])(${words.map(eitherWay).join("|")})`, "giu");

/** "1 message, found in 2.0 ms". */
export function foundCount({
  total,
  totalCapped,
  tookMs,
}: Pick<SearchResult, "total" | "totalCapped" | "tookMs">): string {
  const messages = totalCapped
    ? `${number.format(total)}+ messages`
    : count(total, "message");
  return `${messages}, found in ${tookMs.toFixed(1)} ms`;
}

/** Letters before a found word that keep it in the three lines of a result. */
const NEAR = 90;

/**
 * A result shows a few lines of its message. If the word that was found comes
 * later, the text begins shortly before it instead.
 */
export function fromFound(text: string, words: string[]): string {
  if (words.length === 0) return text;
  const at = text.search(anyOf(words));
  const before = text.slice(0, Math.max(0, at));
  if (before.length <= NEAR && before.split("\n").length <= 3) return text;
  const line = before.lastIndexOf("\n") + 1;
  // In a long line, from the beginning of a word, where there are blanks.
  const close = at - NEAR / 2;
  const near = before.indexOf(" ", close) + 1 || close;
  const shown = text.slice(at - line <= NEAR ? line : near);
  // Not half of an emoji.
  return `… ${shown.replace(/^[\uDC00-\uDFFF]/, "")}`;
}
