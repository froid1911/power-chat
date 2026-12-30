/**
 * @mention autocomplete: finding the @word being typed, ranking the members
 * it could mean, and inserting the one picked. `mentions` matches what this
 * inserts.
 */
import { mentionsIn } from "./message-text.js";

const NOT_HANDLE = /[^\p{L}\p{N}_.-]/gu;

/** What an @mention of this name inserts: the name without spaces or symbols. */
export function mentionHandle(name: string): string {
  return name.replace(NOT_HANDLE, "");
}

/** The @word that ends at the caret, if the caret is in one. */
export function activeMention(
  text: string,
  caret: number,
): { start: number; query: string } | null {
  const match = /(?:^|\s)@([\p{L}\p{N}_.-]*)$/u.exec(text.slice(0, caret));
  if (!match) return null;
  return { start: caret - match[1].length - 1, query: match[1] };
}

/**
 * The members a query could mean, best first: a name that starts with it,
 * then one with a word that starts with it, then one that contains it. Among
 * equals, whoever spoke most recently in the channel comes first.
 */
export function suggestMembers<T extends { id: string; name: string }>(
  members: T[],
  query: string,
  recentAuthors: string[],
  limit = 8,
): T[] {
  const q = query.toLowerCase();
  const recency = new Map(recentAuthors.map((id, i) => [id, i]));
  const scored: Array<{ member: T; score: number }> = [];
  for (const member of members) {
    // No @word can mean a name of which less than two letters are left.
    if (handleKey(member.name).length < 2) continue;
    const name = member.name.toLowerCase();
    const handle = mentionHandle(name);
    const score =
      q === "" || name.startsWith(q) || handle.startsWith(q)
        ? 0
        : name.split(/\s+/).some((word) => word.startsWith(q))
          ? 1
          : name.includes(q) || handle.includes(q)
            ? 2
            : -1;
    if (score >= 0) scored.push({ member, score });
  }
  return scored
    .sort(
      (a, b) =>
        a.score - b.score ||
        (recency.get(a.member.id) ?? Infinity) -
          (recency.get(b.member.id) ?? Infinity) ||
        a.member.name.localeCompare(b.member.name),
    )
    .slice(0, limit)
    .map((s) => s.member);
}

/** The text and caret after replacing the @word at `start` with a mention. */
export function insertMention(
  text: string,
  start: number,
  caret: number,
  handle: string,
): { text: string; caret: number } {
  const before = text.slice(0, start);
  const after = text.slice(caret);
  const spaced = /^\s/.test(after);
  const inserted = `@${handle}${spaced ? "" : " "}`;
  return {
    text: before + inserted + after,
    caret: before.length + inserted.length + (spaced ? 1 : 0),
  };
}

/** Someone an @mention can mean, among the others it could mean instead. */
export type Mentioned = {
  name: string;
  /** Names they had here before, which older messages and drafts still use. */
  former?: readonly string[];
  /** What the other members are called. */
  others?: readonly string[];
  /** False for a message whose author may not use @everyone and @here. */
  all?: boolean;
};

/** What is read of an @mention of this name: a full stop at its end isn't. */
export const handleKey = (name: string): string =>
  mentionHandle(name).toLowerCase().replace(/\.+$/, "");

/** Whether `@handle` is for all who can see the channel, online or not. */
export const meansAll = (handle: string): boolean =>
  /^(?:everyone|here)$/i.test(handle);

/** Whether `@handle` means this person, or everyone. */
export function meansThem(handle: string, who: Mentioned): boolean {
  if (meansAll(handle)) return who.all !== false;
  const said = handle.toLowerCase();
  if (said.length < 2) return false;
  const name = handleKey(who.name);
  if (said === name) return true;
  // "@Frank" is Frank, not "Frank (3aC6)" or Frank Smith, who are here too.
  if (who.others?.some((other) => handleKey(other) === said)) return false;
  return (
    name.startsWith(said) ||
    (who.former ?? []).some((former) => handleKey(former) === said)
  );
}

/**
 * Tells whether `@handle` means anyone at all: everyone, one of these names,
 * or a webhook that listens for one of these words.
 */
export function whomNamesMean(
  names: Iterable<string>,
  words: Iterable<string> = [],
): (handle: string) => boolean {
  const people = [...new Set(names)].map((name) => ({ name }));
  const listening = new Set([...words].map((word) => word.toLowerCase()));
  const known = new Map<string, boolean>();
  return (handle) => {
    let is = known.get(handle);
    if (is === undefined) {
      is =
        meansAll(handle) ||
        listening.has(handle.toLowerCase()) ||
        people.some((who) => meansThem(handle, who));
      known.set(handle, is);
    }
    return is;
  };
}

/**
 * Whether a message mentions this person by name, @everyone or @here. The
 * server counts mentions with it too, so the app and the badge agree.
 */
export function mentions(content: string, who: string | Mentioned): boolean {
  const person = typeof who === "string" ? { name: who } : who;
  return mentionsIn(content).some((handle) => meansThem(handle, person));
}
