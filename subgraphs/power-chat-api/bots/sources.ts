/**
 * What a vault's notes were taken from: articles, meetings, files. Its search
 * doesn't find them, so they are read as documents. They have no topics, and
 * where only some of those are ticked, none is open.
 */
import type { AppDoc, AppLine, AppRecord, AppsDeps } from "./apps.js";
import { wordsWorth } from "./vault.js";

export const SOURCE = "bai/source";

export type Source = Pick<AppDoc, "documentId" | "type" | "title"> & {
  description: string;
  /** "article", "transcript" */
  form: string;
  /** Whether notes were taken from it: "inbox", "extracted" */
  status: string;
  addedAt: string;
  addedBy: string;
  author: string;
  url: string;
  publishedAt: string;
  text: string;
  /** How many notes were taken from it. */
  notes: number;
};

const objectOf = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
const textOf = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";
/** Other apps write these: what isn't a date counts as none. */
const timeOf = (value: unknown) =>
  Number.isNaN(Date.parse(textOf(value))) ? "" : textOf(value);
const asWords = (value: unknown) =>
  textOf(value).toLowerCase().replaceAll("_", " ");

function sourceOf({ id, type, name, changedAt, state }: AppRecord): Source {
  const of = objectOf(state);
  const from = objectOf(of.provenance);
  return {
    documentId: id,
    type,
    title: textOf(of.title) || name.trim() || "Untitled",
    description: textOf(of.description),
    form: asWords(of.sourceType),
    status: asWords(of.status),
    addedAt: timeOf(of.createdAt) || changedAt,
    addedBy: textOf(of.createdBy),
    author: textOf(from.author),
    url: textOf(from.url),
    publishedAt: timeOf(from.publishedAt),
    text: textOf(of.content),
    notes: Array.isArray(of.extractedClaims) ? of.extractedClaims.length : 0,
  };
}

export const hasSources = (line: AppLine) => line.topics === null;

/** All of them, the one that was added last first, whoever asks. */
export async function sourcesIn(
  apps: Pick<AppsDeps, "records">,
  line: AppLine,
): Promise<Source[]> {
  if (!hasSources(line)) return [];
  const records = await apps.records(line.driveId, SOURCE);
  return records
    .map(sourceOf)
    .sort((a, b) => Date.parse(b.addedAt) - Date.parse(a.addedAt));
}

/** Those with these words, the most of them first. */
export function sourcesWith(
  sources: readonly Source[],
  query: string,
): Source[] {
  const words = wordsWorth(query);
  return sources
    .map((source) => {
      const { title, description, author, text } = source;
      const all = [title, description, author, text].join("\n").toLowerCase();
      return { source, score: words.filter((w) => all.includes(w)).length };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ source }) => source);
}
