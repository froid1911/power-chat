/**
 * The way out for an answer that strangers may have had a hand in: whoever
 * can write through a webhook can try to have the AI write what they like.
 * So its raw text notifies nobody, shows no page, and leads nowhere but to
 * where the event itself did. What is too long is cut, and nothing goes along.
 *
 * The app's own reader has the last word: if it finds anything in the text
 * that shouldn't be there, all of it becomes a block of plain text.
 */
import { MAX_MESSAGE_LENGTH } from "../../../document-models/message-bucket/v1/modules/messages.js";
import {
  momentIn,
  type Seen,
} from "../../../editors/power-chat/lib/moments.js";
import { timesInAnswer } from "./write-times.js";
import { isWebPage } from "../../../editors/power-chat/lib/code-block.js";
import {
  type Block,
  blockIn,
  blocksOf,
  isWholePage,
  mentionsIn,
  partsOf,
  type Piece,
  piecesOf,
  textsOf,
  wordsOf,
} from "../../../editors/power-chat/lib/message-text.js";
import {
  detailWords,
  webhookCardIn,
} from "../../../editors/power-chat/lib/webhook-card.js";
import { harmlessWhere } from "../webhook-mentions.js";
import { beginningOf, MOST_IN_A_MESSAGE, withReferences } from "./text.js";

/** Takes no room, and no address goes on behind it. */
const NOTHING = "\u200b";
/** Letters that nobody sees, or that turn others around. */
const UNSEEN =
  /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;
const FENCE = "```";

type Link = Extract<Piece, { is: "link" }>;

const linksAmong = (pieces: Piece[]): Link[] =>
  pieces.flatMap((piece): Link[] => {
    if (typeof piece === "string" || !("in" in piece || piece.is === "link")) {
      return [];
    }
    return piece.is === "link" ? [piece] : linksAmong(piece.in);
  });

/** Every link that the app would show in a text. */
const linksOf = (content: string): Link[] =>
  partsOf(content).flatMap((part) =>
    "text" in part
      ? textsOf(blocksOf(part.text)).flatMap((text) =>
          linksAmong(piecesOf(text)),
        )
      : [],
  );

/** A message, and what the AI reads of its card, each part by itself. */
const readIn = (content: string): string[] => {
  const card = webhookCardIn(content);
  return card ? [content, ...detailWords(card)] : [content];
};

/** The addresses that lead somewhere in what came in. */
export const addressesIn = (contents: readonly string[]): Set<string> =>
  new Set(
    contents.flatMap(readIn).flatMap((text) =>
      isWholePage(text)
        ? []
        : linksOf(text)
            .map(({ to }) => to)
            .filter((to) => /^https?:\/\//.test(to)),
    ),
  );

/** Whether words look like an address, so that one could be taken for it. */
const showsAddress = (words: string) =>
  /:\/\/|[\p{L}\p{N}][.\u3002\uff0e\uff61]\p{L}{2,}/u.test(words);

const broken = (text: string) =>
  text
    .replace(/(https?:)(?=\/\/)/gi, `$1${NOTHING}`)
    .replace(/(mailto)(?=:)/gi, `$1${NOTHING}`)
    .replace(/\]\((<?)(?=\?)/g, `]($1${NOTHING}`);

const ADDRESS = String.raw`https?:\/\/`;
const LINKED = new RegExp(
  [
    // [its name](https://…)
    String.raw`!?\[(?<words>[^\[\]\n]*)\]\((?:<(?<in1>${ADDRESS}[^\s<>]+)>|(?<in2>${ADDRESS}(?:[^\s<>()]|\([^\s<>()]*\))+))(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'))?\)`,
    `<(?<quiet>${ADDRESS}[^\\s<>]+)>`,
    `(?<bare>${ADDRESS}[^\\s<>|]+)`,
  ].join("|"),
  "g",
);

/** A text whose links lead only to what was in the event, and say so. */
function withKnownLinks(text: string, known: ReadonlySet<string>): string {
  let made = "";
  let last = 0;
  for (const match of text.matchAll(LINKED)) {
    made += broken(text.slice(last, match.index));
    const [whole] = match;
    last = match.index + whole.length;
    /** Only one of its ways to be written is there. */
    const groups: Partial<Record<string, string>> = match.groups ?? {};
    const { words, in1, in2, quiet, bare } = groups;
    if (bare) {
      // Where an address ends in a sentence, the app knows.
      const link = linksAmong(piecesOf(bare)).at(0);
      const to = link?.to ?? "";
      made +=
        to && bare.startsWith(to) && known.has(to)
          ? `<${to}>${broken(bare.slice(to.length))}`
          : broken(bare);
      continue;
    }
    const to = in1 ?? in2 ?? quiet ?? "";
    if (!known.has(to)) made += broken(whole);
    else if (!words?.trim() || words.trim() === to) made += `<${to}>`;
    else if (showsAddress(wordsOf(piecesOf(words))))
      made += `${broken(words)} (<${to}>)`;
    else made += `[${words}](<${to}>)`;
  }
  return made + broken(text.slice(last));
}

/** Code that is only ever shown as letters. */
const asText = (code: string) =>
  `${FENCE}text\n${code.replaceAll(FENCE, "'''").replace(/\n$/, "")}\n${FENCE}`;

/** The same text, with every block of code as plain text. */
function made(text: string, known: ReadonlySet<string>): string {
  if (isWholePage(text) || isWebPage(text, "")) return asText(text);
  const parts = text.split(FENCE);
  const all = parts.map((part, at) =>
    at % 2 === 1
      ? asText(blockIn(part).code)
      : // Behind a block begins a new line.
        `${at > 0 && !/^[ \t]*\r?\n/.test(part) ? "\n" : ""}${withKnownLinks(part, known)}`,
  );
  return harmlessWhere(all.join("").trim(), () => true);
}

const PLAIN = new Set<Block["is"]>([
  "text",
  "heading",
  "list",
  "quote",
  "table",
  "line",
]);

/** Whether the app would show anything of it that isn't only to be read. */
export function leaks(content: string, known: ReadonlySet<string>): boolean {
  if (isWholePage(content) || mentionsIn(content).length > 0) return true;
  return partsOf(content).some((part) => {
    if ("code" in part) {
      return part.language !== "text" || isWebPage(part.code, part.language);
    }
    const blocks = blocksOf(part.text);
    if (!blocks.every((block) => PLAIN.has(block.is))) return true;
    return textsOf(blocks)
      .flatMap((text) => linksAmong(piecesOf(text)))
      .some(({ to, in: words }) => {
        if (momentIn(to)) return false;
        if (!known.has(to)) return true;
        return words !== undefined && showsAddress(wordsOf(words));
      });
  });
}

/** What the AI wrote, as everybody may see it. `known`: see `addressesIn`. */
export function heldAnswer(
  raw: string,
  known: ReadonlySet<string>,
  moments: Seen = new Map(),
): string {
  const whole = withReferences(
    raw.replace(UNSEEN, ""),
    () => null,
    known,
  ).trim();
  for (let most = MOST_IN_A_MESSAGE; most > 0;) {
    const short = whole.length > most ? beginningOf(whole, most) : whole;
    const safe = made(short, known);
    let content = timesInAnswer(safe, moments);
    if (content.length > MAX_MESSAGE_LENGTH)
      content = timesInAnswer(safe, moments, true);
    if (leaks(content, known)) content = asText(short);
    const over = content.length - MAX_MESSAGE_LENGTH;
    if (over <= 0) return content;
    // Empty blocks more than double here: what is before them has to stay.
    most = Math.max(most - over, most >> 1);
  }
  return "";
}
