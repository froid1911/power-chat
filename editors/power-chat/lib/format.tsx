/**
 * Message formatting without HTML injection: text becomes React nodes.
 * Supports ``` code blocks ```, `code`, **bold**, *italic*, ~~strike~~,
 * links and @mentions.
 */
import type { ReactNode } from "react";
import { mentionHandle } from "./mentions.js";

const INLINE =
  /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(~~[^~\n]+~~)|(\*[^*\s][^*\n]*\*)|(https?:\/\/[^\s<>]+[^\s<>.,;:!?)])|(@[\p{L}\p{N}_.-]+)/gu;

function inline(text: string, key: string, myName?: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const match of text.matchAll(INLINE)) {
    const at = match.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const [token] = match;
    const k = `${key}-${i++}`;
    if (match[1]) out.push(<code key={k}>{token.slice(1, -1)}</code>);
    else if (match[2]) out.push(<strong key={k}>{token.slice(2, -2)}</strong>);
    else if (match[3]) out.push(<s key={k}>{token.slice(2, -2)}</s>);
    else if (match[4]) out.push(<em key={k}>{token.slice(1, -1)}</em>);
    else if (match[5])
      out.push(
        <a key={k} href={token} target="_blank" rel="noreferrer noopener">
          {token}
        </a>,
      );
    else if (match[6]) {
      const name = token.slice(1).toLowerCase();
      const mine =
        !!myName &&
        (name === "everyone" ||
          mentionHandle(myName).toLowerCase().startsWith(name));
      out.push(
        <span
          key={k}
          className={mine ? "pc-mention-chip" : "font-medium text-[#ffd08a]"}
        >
          {token}
        </span>,
      );
    }
    last = at + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function renderMessage(content: string, myName?: string): ReactNode[] {
  const parts = content.split(/```/);
  return parts.map((part, index) => {
    if (index % 2 === 1) {
      const body = part.replace(/^[\w-]*\n/, "");
      return (
        <pre key={`pre-${index}`}>
          <code>{body.replace(/\n$/, "")}</code>
        </pre>
      );
    }
    return <span key={`t-${index}`}>{inline(part, `t${index}`, myName)}</span>;
  });
}

/** Whether a message mentions this user by name or @everyone. */
export function mentions(content: string, myName: string): boolean {
  const compact = mentionHandle(myName).toLowerCase();
  for (const match of content.matchAll(/@([\p{L}\p{N}_.-]+)/gu)) {
    const name = match[1].toLowerCase();
    if (name === "everyone" || (name.length > 1 && compact.startsWith(name))) {
      return true;
    }
  }
  return false;
}

const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|\s)+$/u;
export function isEmojiOnly(content: string): boolean {
  const trimmed = content.trim();
  return trimmed.length > 0 && trimmed.length <= 16 && EMOJI_ONLY.test(trimmed);
}

const timeFmt = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
});
const dateFmt = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const dayFmt = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function shortTime(iso: string): string {
  return timeFmt.format(new Date(iso));
}

export function stamp(iso: string): string {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86_400_000);
  if (sameDay(date, today)) return `Today at ${timeFmt.format(date)}`;
  if (sameDay(date, yesterday)) return `Yesterday at ${timeFmt.format(date)}`;
  return `${dateFmt.format(date)}, ${timeFmt.format(date)}`;
}

export function dayLabel(iso: string): string {
  return dayFmt.format(new Date(iso));
}

export function dayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

export const number = new Intl.NumberFormat();

/** "1 message", "2 messages". */
export function count(n: number, word: string): string {
  return `${number.format(n)} ${word}${n === 1 ? "" : "s"}`;
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

export const SHORTCODES: Record<string, string> = {
  fire: "🔥",
  rocket: "🚀",
  eyes: "👀",
  joy: "😂",
  heart: "💜",
  check: "✅",
  tada: "🎉",
  zap: "⚡",
  "+1": "👍",
  thumbsup: "👍",
  pray: "🙏",
  brain: "🧠",
  mindblown: "🤯",
  wave: "👋",
  coffee: "☕",
  bug: "🐛",
  ship: "🚢",
  sparkles: "✨",
  100: "💯",
  smile: "😄",
  sob: "😭",
  thinking: "🤔",
  skull: "💀",
  sunglasses: "😎",
};

export function expandShortcodes(text: string): string {
  return text.replace(
    /:([a-z0-9+_-]+):/g,
    (whole, code: string) => SHORTCODES[code] ?? whole,
  );
}
