/**
 * Smileys typed with the keyboard, such as :) and <3, and names such as
 * :fire:, become emojis. Not in code, not in links, and not where one wrote
 * something else: 10:30, http://, A) B) or 5 <3.
 */
import { SHORTCODES } from "./format.js";
import { isWholePage } from "./message-text.js";

/** Each by all the ways to type it. A nose is added to those with a colon. */
const SMILEYS: Record<string, string> = {
  "🙂": ":) =)",
  "😄": ":D =D :))",
  "😉": ";)",
  "😆": "XD xD",
  "😛": ":P :p",
  "😜": ";P ;p",
  "😮": ":O :o",
  "😘": ":*",
  "😐": ":|",
  "😕": ":/ :\\",
  "🙁": ":( =(",
  "😢": ":'( :((",
  "🥲": ":')",
  "😠": ">:(",
  "😈": ">:)",
  "😇": "O:)",
  "😎": "B-)",
  "😑": "-_-",
  "❤️": "<3",
  "💔": "</3",
};
/** Left out: it is how a table's columns are aligned. */
const NOT_ONE = new Set([":-|"]);

const EMOJI = new Map(
  Object.entries(SMILEYS).flatMap(([emoji, ways]) =>
    ways
      .split(" ")
      .flatMap((way) => [way, way.replace(/([:;])(?=['()DPpOo*|/\\])/, "$1-")])
      .filter((way) => !NOT_ONE.has(way))
      .map((way): [string, string] => [way, emoji]),
  ),
);
const literally = (text: string) =>
  text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");

/** Code and links, which stay as they are, and what becomes an emoji. */
const PLACES = new RegExp(
  [
    "```[^]*?(?:```|$)",
    "(?<!`)(?<ticks>``?)(?!`)[^\\n]*?[^`\\n]\\k<ticks>(?!`)",
    String.raw`https?:\/\/\S+`,
    String.raw`(?<![\p{L}\p{N}]):(?<name>[a-z0-9+_-]+):`,
    // On its own: after a blank, the end of a sentence or another emoji.
    String.raw`(?<![^\s.,!?…(\p{Extended_Pictographic}\u{FE0F}])(?<smiley>${[
      ...EMOJI.keys(),
    ]
      .sort((a, b) => b.length - a.length)
      .map(literally)
      .join("|")})(?<more>[()DPp]*)(?![^\s.,!?…])`,
  ].join("|"),
  "gu",
);

export type Place = { start: number; typed: string; emoji: string };

/** What becomes an emoji in a text, and where. */
export function placesIn(text: string): Place[] {
  if (isWholePage(text)) return [];
  const places: Place[] = [];
  for (const { index: start, groups = {} } of text.matchAll(PLACES)) {
    const { name, smiley, more } = groups;
    if (name && Object.hasOwn(SHORTCODES, name)) {
      places.push({ start, typed: `:${name}:`, emoji: SHORTCODES[name] });
    }
    if (!smiley) continue;
    const before = text.slice(0, start);
    if (isMeant(smiley, before)) continue;
    const found = smileyOf(smiley, more, isOpen(before));
    if (found) places.push({ start, ...found });
  }
  return places;
}

/** Whether it is something else: a number after <, italics or a table's cell. */
function isMeant(smiley: string, before: string): boolean {
  if (smiley === "<3") return /\d\s*$/.test(before);
  const mark = /[*|]$/.exec(smiley)?.[0];
  return !!mark && before.slice(before.lastIndexOf("\n") + 1).includes(mark);
}

/** In "(see you :))" the last ) isn't the smiley's; in ":)))" all of them are. */
function smileyOf(smiley: string, more: string, isOpen: boolean) {
  let typed = smiley + more;
  if (isOpen && /[^(]\)$/.test(typed) && (more || typed.endsWith("))"))) {
    typed = typed.slice(0, -1);
  }
  const isLonger = new Set(typed.slice(smiley.length - 1)).size === 1;
  const emoji = EMOJI.get(typed) ?? (isLonger ? EMOJI.get(smiley) : undefined);
  return emoji ? { typed, emoji } : null;
}

/** Whether a ( waits for its ), those of smileys aside. */
const isOpen = (before: string): boolean => {
  const said = before.replace(/(?:[:;=]['-]*|\bB-)[()]+/g, "");
  let open = 0;
  for (const sign of said) {
    if (sign === "(") open++;
    // One that closes nothing, as in "1)", takes no other's place.
    else if (sign === ")" && open > 0) open--;
  }
  return open > 0;
};

/** The text with its emojis, but for what someone wants as they typed it. */
export function withEmojis(
  text: string,
  kept: ReadonlySet<string> = new Set(),
): string {
  let done = "";
  let last = 0;
  for (const { start, typed, emoji } of placesIn(text)) {
    if (kept.has(typed)) continue;
    done += text.slice(last, start) + emoji;
    last = start + typed.length;
  }
  return done + text.slice(last);
}

/** What ends right before the blank that was just typed at the caret. */
export function justTyped(text: string, caret: number): Place | null {
  if (!/\s/.test(text[caret - 1] ?? "")) return null;
  const before = text.slice(0, caret - 1);
  // In `code` that isn't closed yet.
  const line = before.slice(before.lastIndexOf("\n") + 1);
  if ((line.match(/`+/g) ?? []).length % 2 === 1) return null;
  const place = placesIn(before).at(-1);
  return place && place.start + place.typed.length === before.length
    ? place
    : null;
}
