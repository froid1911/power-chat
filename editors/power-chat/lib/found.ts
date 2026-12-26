/** What a search result shows of a message. */

/** Finds any of these words, in a group of its own. */
export const anyOf = (words: string[]) =>
  new RegExp(
    `(${words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`,
    "gi",
  );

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
  // In a long line, from the beginning of a word.
  const near = before.indexOf(" ", at - NEAR / 2) + 1;
  return `… ${text.slice(at - line <= NEAR || !near ? line : near)}`;
}
