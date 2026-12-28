import { MAX_MESSAGE_LENGTH } from "../../../document-models/message-bucket/v1/modules/messages.js";
import {
  addressIn,
  bold,
  link,
  visible,
  wordsInLines,
} from "./webhook-words.js";

const icons = [
  "BACKLOG",
  "UNSTARTED",
  "STARTED",
  "COMPLETED",
  "CANCELED",
  "URGENT",
  "HIGH",
  "MEDIUM",
  "LOW",
];
export type Mark = { mark: string; icon?: string; color?: string };
export type CardPiece =
  | string
  | { strong: string }
  | { link: string; url: string }
  | Mark;
export type Card = {
  line: CardPiece[];
  facts: { name: string; value: CardPiece[] }[];
  quotes: { name: string; text: string }[];
  open?: { name: string; url: string };
};

function fields(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function take<T>(
  value: unknown,
  max: number,
  read: (item: unknown) => T | null,
): T[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, max)
    .map(read)
    .filter((item): item is T => item !== null);
}
function shortened(value: unknown, max: number) {
  if (typeof value !== "string") return "";
  return visible(value.slice(0, max).replace(/[\uD800-\uDBFF]$/, ""));
}
const text = (value: unknown, max = 200) =>
  shortened(value, max).replace(/\s+/g, " ");
function urlOf(value: unknown) {
  const url = addressIn(value)?.replaceAll("`", "%60");
  return url && url.length <= 2000 ? url : null;
}
function piece(item: unknown): CardPiece | null {
  if (typeof item === "string") return text(item) || null;
  if (!fields(item)) return null;
  const strong = text(item.strong).trim();
  if (strong) return { strong };
  const label = text(item.link).trim();
  const url = urlOf(item.url);
  if (label) return url ? { link: label, url } : label;
  const mark = text(item.mark).trim();
  if (!mark) return null;
  const { icon, color } = item;
  return {
    mark,
    ...(typeof icon === "string" && icons.includes(icon) && { icon }),
    ...(typeof color === "string" &&
      /^#(?:[\da-f]{3}){1,2}$/i.test(color) && { color }),
  };
}
function labelOf(piece: CardPiece): string {
  if (typeof piece === "string") return piece;
  if ("strong" in piece) return piece.strong;
  if ("link" in piece) return piece.link;
  return piece.mark;
}
export function cardWords(pieces: CardPiece[]): string {
  return pieces.map(labelOf).join("").trim();
}
/** Of a fact, where several values may stand side by side, such as labels. */
const factWords = (value: CardPiece[]) =>
  value
    .map((one, i) => (sideBySide(value, i) ? ", " : "") + labelOf(one))
    .join("")
    .trim();
/** Whether nothing stands between this piece and the one before it. */
export const sideBySide = (all: CardPiece[], i: number) =>
  i > 0 && typeof all[i] !== "string" && typeof all[i - 1] !== "string";

export function checkedCard(value: unknown): Card | null {
  if (!fields(value)) return null;
  const line = take(value.line, 24, piece);
  if (!cardWords(line)) return null;
  const facts = take(value.facts, 12, (item) => {
    if (!fields(item)) return null;
    const name = text(item.name, 40).trim(),
      value = take(item.value, 12, piece);
    return name && cardWords(value) ? { name, value } : null;
  });
  const quotes = take(value.quotes, 6, (item) => {
    if (!fields(item)) return null;
    const name = text(item.name, 40).trim(),
      body = shortened(item.text, 500);
    return name && body ? { name, text: body } : null;
  });
  const open = fields(value.open) ? value.open : {};
  const name = text(open.name, 40).trim(),
    url = urlOf(open.url);
  return { line, facts, quotes, ...(name && url && { open: { name, url } }) };
}

function cardLine(card: Card) {
  return card.line
    .map((p) => {
      const label = wordsInLines(labelOf(p)).replaceAll("```", "%60%60%60");
      if (typeof p === "string") return label;
      // A name, a title or a status notifies nobody; the words around may.
      const name = label.replace(/@(?=\S)/g, "@\u200b");
      if ("strong" in p) return bold(name);
      return "link" in p ? link(name, p.url) : name;
    })
    .join("")
    .trim();
}

// Only the first line can carry mentions. Backticks inside the block are JSON escapes.
const fence = "\n```power-chat-card\n";
export function packCard(card: Card, line = cardLine(card)): string | null {
  const facts = card.facts.slice(),
    quotes = card.quotes.slice();
  let open = card.open;
  for (;;) {
    const json = JSON.stringify({
      line: card.line,
      ...(facts.length && { facts }),
      ...(quotes.length && { quotes }),
      open,
    }).replaceAll("`", "\\u0060");
    const content = line + fence + json + "\n```";
    if (content.length <= MAX_MESSAGE_LENGTH) return content;
    if (quotes.length) quotes.pop();
    else if (facts.length) facts.pop();
    else if (open) open = undefined;
    else return null;
  }
}

const loud = (line: string) => line.replaceAll("@\u200b", "@");

export function webhookCardIn(content: string): Card | null {
  if (content.length > MAX_MESSAGE_LENGTH || !content.endsWith("\n```"))
    return null;
  const at = content.indexOf(fence);
  if (at <= 0) return null;
  try {
    const json = content.slice(at + fence.length, -4);
    if (/[`\r\n]/.test(json)) return null;
    const card = checkedCard(JSON.parse(json));
    return card && loud(cardLine(card)) === loud(content.slice(0, at))
      ? card
      : null;
  } catch {
    return null;
  }
}

export function withCardDetails(content: string): string {
  const card = webhookCardIn(content);
  if (!card) return content;
  return detailWords(card).join("\n");
}

export function detailWords(card: Card) {
  return [
    cardWords(card.line),
    ...card.facts.map((f) => f.name + ": " + factWords(f.value)),
    ...card.quotes.map((q) => q.name + ": " + q.text),
  ];
}
