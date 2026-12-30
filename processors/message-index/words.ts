import { type RawBuilder, sql } from "kysely";

/**
 * Signs that aren't ASCII, such as ’ “ — … and emoji, as code points: a class
 * like [:punct:] would again depend on the database. A change here needs a new
 * name for the index in migrations.ts, or no search uses it.
 */
const SIGNS = [
  String.raw`\u0080-\u00a9\u00ab\u00ac\u00ae-\u00b1\u00b4\u00b6-\u00b8\u00bb\u00bf\u00d7\u00f7`,
  String.raw`\u0387\u05be\u060c\u061b\u061f\u06d4\u0964\u0965`,
  String.raw`\u2000-\u200b\u2010-\u2029\u202f-\u205f\u20a0-\u20cf`,
  String.raw`\u2190-\u245f\u2500-\u2775\u2794-\u2bff\u2e00-\u2e2e\u2e30-\u2e7f`,
  String.raw`\u3000-\u3004\u3008-\u3020\u3030\u303d-\u303f\u30fb`,
  String.raw`\ufe0e\ufe0f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65`,
  String.raw`\U0001f000-\U0001f0ff\U0001f10d-\U0001faff`,
].join("");

/**
 * A text or a search as Postgres shall split it. A database made with the C
 * locale takes every sign that isn't ASCII for a letter.
 */
const cleaned = (text: RawBuilder<unknown>) =>
  sql`regexp_replace(${text}, ${sql.lit(`[${SIGNS}]+`)}, ' ', 'g')`;

/** The words of a message, as the index holds them. */
export const wordsOfContent = sql`to_tsvector('simple', ${cleaned(sql`content`)})`;

/** What is looked for among them, in the words of to_tsquery. */
export const wordsAsked = (query: string) =>
  sql`to_tsquery('simple', ${cleaned(sql`${query}::text`)})`;
