/**
 * How much an SVG drawing draws. Its parts can be used again and again, also
 * by one another: a file of 3 KB can stand for a hundred million shapes, and a
 * tab that draws them dies. So they are counted before a browser gets them.
 */
import { TOO_LARGE, Unreadable } from "./unreadable.js";
import { parseXml, type XmlElement } from "./xml.js";

/** A detailed map has some ten thousand. */
export const MOST_SHAPES = 200_000;
/** Parts in one another. */
const DEEPEST = 500;

/** What counts of a part of a drawing, whoever parsed it. */
export type Part<T> = {
  id: string | null;
  /** The parts it uses, by their ids. */
  uses: string[];
  inside: Iterable<T>;
};

/** How many parts are drawn for `root`, each as often as it is used. */
export function drawnBy<T>(root: T, read: (part: T) => Part<T>): number {
  const parts = new Map<T, Part<T>>();
  const named = new Map<string, T>();
  const all = [root];
  for (let each = all.pop(); each !== undefined; each = all.pop()) {
    const part = read(each);
    parts.set(each, part);
    if (part.id !== null && !named.has(part.id)) named.set(part.id, each);
    // One by one: a call with some hundred thousand at once fails.
    for (const child of part.inside) all.push(child);
  }
  const counts = new Map<T, number>();
  const count = (each: T): number => {
    const before = counts.get(each);
    if (before !== undefined) return before;
    // One that uses itself isn't drawn there.
    counts.set(each, 0);
    const { uses, inside } = parts.get(each)!;
    let sum = 1;
    for (const child of inside) sum += count(child);
    for (const id of uses) {
      const used = named.get(id);
      if (used !== undefined) sum += count(used);
    }
    counts.set(each, sum);
    return sum;
  };
  try {
    return count(root);
  } catch (error) {
    // Thousands in one another: browsers have their trouble with them, too.
    if (error instanceof RangeError) return Number.POSITIVE_INFINITY;
    throw error;
  }
}

/** The parts that an attribute names, as `#shape` or `url(#shape)`. */
export function usedBy(name: string, value: string): string[] {
  if (/^(?:xlink:)?href$/i.test(name))
    return /^\s*#/.test(value) ? [value.trim().slice(1)] : [];
  return Array.from(
    value.matchAll(/url\(\s*["']?#([^"')]+)["']?\s*\)/gi),
    ([, id]) => id,
  );
}

const readWith =
  (fill: (value: string) => string) =>
  ({ name, attributes, children }: XmlElement): Part<XmlElement> => ({
    id: attributes.id === undefined ? null : fill(attributes.id),
    uses: Object.entries(attributes).flatMap(([key, value]) =>
      // A link leads to a part, and doesn't draw it.
      (name === "a" && /href$/i.test(key)) ||
      // The XML reader gives the same one also as `href`.
      (key === "xlink:href" && value === attributes.href)
        ? []
        : usedBy(key, fill(value ?? "")),
    ),
    inside: children.filter((child) => typeof child !== "string"),
  });

/** Names for a piece of a text, as Illustrator wrote them for its styles. */
const NAMED = /<!ENTITY\s+([^\s%"'>]+)\s+(?:"([^"]*)"|'([^']*)')/gi;
/** Letters that they may stand for in all. */
const MOST_FILLED = 20_000_000;

/** Puts in for those names what a browser does, or fails where that isn't sure. */
function fillerFor(svg: string): (value: string) => string {
  const texts = new Map<string, string>();
  for (const [, name, one, other] of svg.matchAll(NAMED)) {
    const text = one ?? other;
    // Which of two counts depends on what is a comment.
    if ((texts.get(name) ?? text) !== text) throw new Unreadable(TOO_LARGE);
    texts.set(name, text);
  }
  let left = MOST_FILLED;
  return (value) =>
    texts.size === 0
      ? value
      : value.replace(/&([^&;\s]+);/g, (whole, name: string) => {
          const text = texts.get(name) ?? whole;
          left -= text.length;
          if (left < 0) throw new Unreadable(TOO_LARGE);
          return text;
        });
}

/** Names for a piece of the file, which browsers put in where the names are: shapes, too. */
const HIDES = /<!ENTITY\s+[^>"']*(?:"[^"]*[<&]|'[^']*[<&])/i;

/** Whether an SVG is too much for a tab, or for being counted: a browser would still draw it. */
export function isTooMuch(svg: string): boolean {
  if (HIDES.test(svg)) return true;
  try {
    const read = readWith(fillerFor(svg));
    return drawnBy(parseXml(svg, DEEPEST), read) > MOST_SHAPES;
  } catch {
    return true;
  }
}

/** The SVG in a `data:` address, or null for anything else. */
export function drawingIn(link: string): string | null {
  const found = /^data:image\/svg\+xml([^,]*),/i.exec(link);
  if (!found) return null;
  const rest = link.slice(found[0].length);
  try {
    if (!/;\s*base64\s*$/i.test(found[1]))
      // Browsers take a % that begins no letter as it is. Some leave out line
      // breaks first: where that would make it a letter, it isn't read.
      return decodeURIComponent(
        rest.replace(/%(?![\t\n\r]*[\da-f][\t\n\r]*[\da-f])/gi, "%25"),
      );
    const bytes = Uint8Array.from(atob(rest.replace(/\s+/g, "")), (letter) =>
      letter.charCodeAt(0),
    );
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}
