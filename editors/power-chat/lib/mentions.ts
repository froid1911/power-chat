/**
 * @mention autocomplete: finding the @word being typed, ranking the members
 * it could mean, and inserting the one picked. `mentions` in format.tsx
 * matches what this inserts.
 */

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

/**
 * Whether a message mentions this user by name or @everyone. The server
 * counts mentions with it too, so the app and the badge agree.
 */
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
