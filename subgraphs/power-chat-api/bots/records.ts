/**
 * Reads the documents of an app that nobody wrote a connection for: only the
 * types that are ticked, only what lies in that drive, only their public
 * state, and without what the app keeps from AI. That is taken out before
 * anything is looked for or counted, so that no question can feel for it.
 */
import { RENOWN_ADDRESS } from "../access/addresses.js";
import type { AppDoc, AppLine, AppsDeps } from "./apps.js";
import {
  BD_SETTINGS,
  fieldRule,
  GRANT_SETTINGS,
  isMoment,
  oneOf,
  typeName,
  wordsIn,
} from "./known-apps.js";
import { momentAt } from "./prompt.js";
import { wordsWorth } from "./vault.js";

export type CleanRecord = Pick<AppDoc, "documentId" | "type" | "title"> & {
  changedAt: string;
  /** What the AI may read of it, with names of fields that read as words. */
  view: unknown;
  /** What its own parts are called, by their ids: people, dates, items. */
  parts: ReadonlyMap<string, string>;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Whether there is nothing in it: that would only take room. */
const isEmpty = (value: unknown): boolean =>
  value === null ||
  value === undefined ||
  value === "" ||
  (Array.isArray(value) && value.length === 0) ||
  (isObject(value) && Object.keys(value).length === 0);

function cleaned(
  type: string,
  value: unknown,
  /** Gets what the parts are called. */
  parts: Map<string, string>,
  zone: string | null = null,
  /** Whether its app says that only the day counts. */
  onlyDays = false,
): unknown {
  if (Array.isArray(value)) {
    return value
      .map((item) => cleaned(type, item, parts, zone, onlyDays))
      .filter((v) => !isEmpty(v));
  }
  if (typeof value === "string") return momentAt(value, zone);
  if (!isObject(value)) return value;
  const { id, timeZone } = value;
  const name = [value.name, value.title, value.label].find(
    (one): one is string => typeof one === "string" && one.trim() !== "",
  );
  if (typeof id === "string" && name) parts.set(id, name.trim());
  const there = typeof timeZone === "string" ? timeZone : zone;
  const days =
    value.timeKnown === false ||
    value.allDay === true ||
    (onlyDays && typeof timeZone !== "string");
  // Where there is a zone, "at" is a moment also at midnight in UTC.
  const hasMoments = Boolean(there) && !days;
  const view: Record<string, unknown> = {};
  for (const [field, inner] of Object.entries(value)) {
    const rule = fieldRule(type, field);
    if (rule === "OUT") continue;
    const name = wordsIn(field);
    if (rule === "COUNT") {
      const count = howMany(inner);
      if (count > 0) view[name] = `${count}, not for you to read`;
      continue;
    }
    // Ids of its parts, which mean nothing to anybody.
    if (field === "id") continue;
    const clean =
      typeof inner === "string" &&
      (isMoment(type, field) || (hasMoments && /(?:^a|A)t$/.test(field)))
        ? momentAt(inner, there, true)
        : cleaned(type, inner, parts, there, days);
    if (!isEmpty(clean)) view[name] = clean;
  }
  return view;
}

/** How many there are: a list, or what its app says of one that it kept. */
function howMany(value: unknown): number {
  if (Array.isArray(value)) return value.length;
  const said = isObject(value) ? value.withheld : null;
  return typeof said === "number" ? said : 0;
}

const stringsIn = (value: unknown): string[] => {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringsIn);
  return isObject(value) ? Object.values(value).flatMap(stringsIn) : [];
};

// ── what a person kept from AI ────────────────────────────────────────────

const QUOTE_WORDS = 8;
/** Grants' own idea of a word, so that both find the same. */
const wordList = (text: string) =>
  (
    text
      .normalize("NFC")
      .toLowerCase()
      .match(/[\p{L}\p{N}\p{M}]+(?:['’][\p{L}\p{N}\p{M}]+)*/gu) ?? []
  ).map((word) => word.replace(/’/g, "'"));

/** Whether a text shares eight words in a row with one, or all of a shorter. */
function quotes(text: string, kept: string): boolean {
  const words = wordList(kept);
  if (words.length === 0) return false;
  const all = ` ${wordList(text).join(" ")} `;
  const length = Math.min(QUOTE_WORDS, words.length);
  for (let at = 0; at + length <= words.length; at++) {
    if (all.includes(` ${words.slice(at, at + length).join(" ")} `))
      return true;
  }
  return false;
}

/** In Grants, people keep single records and passages from AI. */
async function keptBack(
  apps: Pick<AppsDeps, "records">,
  { driveId, types }: AppLine,
): Promise<(record: CleanRecord) => boolean> {
  if (!types.some((type) => type.startsWith("grant-management/"))) {
    return () => false;
  }
  const settings = await apps.records(driveId, GRANT_SETTINGS);
  const kept = settings.flatMap(({ state }) => {
    const list = isObject(state) ? state.keptFromModels : null;
    return Array.isArray(list) ? list.filter(isObject) : [];
  });
  const ids = new Set(kept.map(({ documentId }) => documentId));
  const texts = kept
    .map(({ text }) => text)
    .filter((text) => typeof text === "string");
  return ({ documentId, title, view }) => {
    if (ids.has(documentId)) return true;
    const text = [title, ...stringsIn(view)].join("\n");
    return texts.some((passage) => quotes(text, passage));
  };
}

/** Records as their apps give them to an AI. */
export type RecordsOfApps = Pick<AppsDeps, "records"> & {
  isClosed: (type: string) => boolean;
};

// ── finding and reading ───────────────────────────────────────────────────

/** All that may be read of an app's records, whoever asks. */
export async function recordsIn(
  apps: RecordsOfApps,
  line: AppLine,
): Promise<CleanRecord[]> {
  const types = line.types.filter((type) => !apps.isClosed(type));
  // At once, so that the drive is gone through only once for all of them.
  const [isKept, ...lists] = await Promise.all([
    keptBack(apps, line),
    ...types.map((type) => apps.records(line.driveId, type)),
  ]);
  return lists
    .flat()
    .map(({ id, type, name, changedAt, state }): CleanRecord => {
      const parts = new Map<string, string>();
      return {
        documentId: id,
        type,
        title: name.trim() || oneOf(type),
        changedAt,
        view: cleaned(type, state, parts),
        parts,
      };
    })
    .filter((record) => !isKept(record));
}

// ── names for ids ─────────────────────────────────────────────────────────

/** An id that nobody gave a name means nothing to the AI, nor to people. */
const NO_NAME = /^(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[\w-]{43})$/i;

function withNames(
  value: unknown,
  nameOf: (id: string) => string | undefined,
): unknown {
  if (typeof value === "string") {
    const name = nameOf(
      RENOWN_ADDRESS.test(value) ? value.toLowerCase() : value,
    );
    if (name !== undefined) return name;
    if (RENOWN_ADDRESS.test(value))
      return `${value.slice(0, 6)}…${value.slice(-4)}`;
    return NO_NAME.test(value) ? undefined : value;
  }
  if (Array.isArray(value)) {
    return value.map((v) => withNames(v, nameOf)).filter((v) => !isEmpty(v));
  }
  if (!isObject(value)) return value;
  const named: Record<string, unknown> = {};
  for (const [field, inner] of Object.entries(value)) {
    const known = withNames(inner, nameOf);
    if (isEmpty(known)) continue;
    // "contact id" is a name now.
    const short = known === inner ? field : field.replace(/ id(s?)$/, "$1");
    named[Object.hasOwn(value, short) ? field : short] = known;
  }
  return named;
}

/** Who is in the team of Power BD: of its settings, the names and no more. */
async function teamOf(
  apps: Pick<AppsDeps, "records">,
  { driveId, types }: AppLine,
): Promise<Array<{ id: string; name: string; from: string }>> {
  if (!types.some((type) => type.startsWith("powerbd/"))) return [];
  const settings = await apps.records(driveId, BD_SETTINGS);
  return settings.flatMap(({ id: from, state }) => {
    const team = isObject(state) ? state.teamMembers : null;
    return (Array.isArray(team) ? team.filter(isObject) : []).flatMap(
      ({ address, name }) =>
        typeof address === "string" && typeof name === "string" && name.trim()
          ? [{ id: address.toLowerCase(), name: name.trim(), from }]
          : [],
    );
  });
}

/**
 * All that everybody here may read, with names for the people and records
 * that it speaks of: only names that stand in something open, too.
 */
export async function openRecords(
  apps: RecordsOfApps,
  line: AppLine,
  openOf: (ids: readonly string[]) => Promise<Set<string>>,
): Promise<CleanRecord[]> {
  const [all, team] = await Promise.all([
    recordsIn(apps, line),
    teamOf(apps, line),
  ]);
  const may = await openOf([
    ...all.map(({ documentId }) => documentId),
    ...team.map(({ from }) => from),
  ]);
  const records = all.filter(({ documentId }) => may.has(documentId));
  const names = new Map(
    team.filter(({ from }) => may.has(from)).map(({ id, name }) => [id, name]),
  );
  for (const { documentId, title, parts } of records) {
    names.set(documentId, title);
    for (const [id, name] of parts) names.set(id, name);
  }
  return records.map((record) => ({
    ...record,
    view: withNames(record.view, (id) => names.get(id)),
  }));
}

/** As much of a record as fits, its short fields first, and what is left. */
export function fitted(view: unknown, most: number): unknown {
  if (!isObject(view) || JSON.stringify(view).length <= most) return view;
  const sized = Object.entries(view)
    .map(([field, value]) => {
      const size = JSON.stringify({ [field]: value }).length;
      return { field, value, size };
    })
    .sort((a, b) => a.size - b.size);
  const shown: Record<string, unknown> = {};
  const left: string[] = [];
  let used = 0;
  for (const { field, value, size } of sized) {
    used += size;
    if (used <= most) shown[field] = value;
    else left.push(field);
  }
  return { ...shown, "only when read alone": left };
}

/** The type that a word stands for: "leads", "Lead" or its own id. */
export function kindNamed(line: AppLine, kind: string): string | undefined {
  const said = wordsIn(kind);
  return line.types.find((type) =>
    [typeName(type), oneOf(type), type, type.slice(type.lastIndexOf("/") + 1)]
      .map(wordsIn)
      .includes(said),
  );
}

/** Those with these words, the most of them first, then what changed last. */
export function matching(
  records: readonly CleanRecord[],
  query: string | null,
): CleanRecord[] {
  const words = query === null ? [] : wordsWorth(query);
  const newest = (a: CleanRecord, b: CleanRecord) =>
    b.changedAt.localeCompare(a.changedAt);
  if (query === null) return [...records].sort(newest);
  return records
    .map((record) => {
      const text = [record.title, ...stringsIn(record.view)]
        .join("\n")
        .toLowerCase();
      return { record, score: words.filter((w) => text.includes(w)).length };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || newest(a.record, b.record))
    .map(({ record }) => record);
}
