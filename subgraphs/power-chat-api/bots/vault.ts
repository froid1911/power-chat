/**
 * Reads a knowledge vault for a bot, through the vault's own search and in
 * the name of the bot's owner: the vault checks them once more. What it says
 * doesn't go on unchecked. With topics ticked, only what has one of them is
 * told of, and no link leads out of them.
 */
import type { AppDoc, AppLine, AskVault } from "./apps.js";

type Node = {
  documentId: string;
  title: string | null;
  description: string | null;
  documentType: string | null;
  status: string | null;
  content: string | null;
  topics: string[];
  addedAt: string | null;
  createdAt: string | null;
  updatedAt: string;
};
type Hit = { similarity: number; matchedBy: string[]; node: Node };
type Edge = {
  sourceDocumentId: string;
  targetDocumentId: string;
  linkType: string | null;
  reason: string | null;
};
/** A link of a note, from the note's side. */
export type Linked = { doc: Found; how: string; reason: string | null };
export type Found = Pick<AppDoc, "documentId" | "type" | "title"> & {
  description: string;
  status: string | null;
  text: string;
  topics: string[];
  addedAt: string | null;
  changedAt: string;
};

/**
 * Below this, the vault's model finds nothing alike: it gives unrelated texts
 * about 0.75 too. The rest is for the AI to judge by reading.
 */
const ALIKE = 0.78;
const LOOKED_AT = 25;
/** With topics ticked, more has to be looked at to find as much. */
const LOOKED_AT_IN_TOPICS = 200;
const MOST_LINKS = 30;

const NODE =
  "documentId title description documentType status content topics addedAt createdAt updatedAt";
const EDGE = "sourceDocumentId targetDocumentId linkType reason";

const isIn = (line: AppLine, { topics }: Pick<Node, "topics">) =>
  line.topics === null || topics.some((topic) => line.topics?.includes(topic));

const most = (line: AppLine) =>
  line.topics === null ? LOOKED_AT : LOOKED_AT_IN_TOPICS;

const found = (line: AppLine, node: Node): Found => ({
  documentId: node.documentId,
  type: node.documentType ?? "bai/knowledge-note",
  title: node.title?.trim() || "Untitled",
  description: node.description ?? "",
  status: node.status,
  text: node.content ?? "",
  // The others aren't its business.
  topics: node.topics.filter((name) => line.topics?.includes(name) ?? true),
  addedAt: node.addedAt ?? node.createdAt,
  changedAt: node.updatedAt,
});

/** One query with a part for each of these, as GraphQL's aliases do it. */
async function forEach<T>(
  ask: AskVault,
  line: AppLine,
  values: readonly string[],
  part: (variable: string) => string,
): Promise<T[]> {
  if (values.length === 0) return [];
  const names = values.map((_, at) => `v${at}`);
  const answer = await ask(
    `query($d:ID!,${names.map((name) => `$${name}:String!`).join(",")}){${names
      .map((name) => `${name}:${part(`$${name}`)}`)
      .join(" ")}}`,
    {
      d: line.driveId,
      ...Object.fromEntries(values.map((value, at) => [names[at], value])),
    },
  );
  return names.map((name) => answer[name] as T);
}

/** Notes by their ids, those that the bot may read of this vault. */
export async function notesOf(
  ask: AskVault,
  line: AppLine,
  ids: readonly string[],
): Promise<Found[]> {
  const nodes = await forEach<Node | null>(
    ask,
    line,
    ids,
    (id) =>
      `knowledgeGraphNodeByDocumentId(driveId:$d,documentId:${id}){${NODE}}`,
  );
  return nodes.flatMap((node) =>
    node && isIn(line, node) ? [found(line, node)] : [],
  );
}

// ── searching ─────────────────────────────────────────────────────────────

const COMMON = new Set(
  "about after again also and any are been before but can could did does each for from had has have here how into its just know many more most much not only other our over same should some such than that the their them then there these they this those very was were want what when where which while who whom whose why will with would you your".split(
    " ",
  ),
);
/** Words worth looking for one by one, the longest first. */
export function wordsWorth(query: string): string[] {
  const all = [
    ...new Set(query.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []),
  ];
  const worth = all.filter((word) => word.length > 2 && !COMMON.has(word));
  return (worth.length > 0 ? worth : all)
    .sort((a, b) => b.length - a.length)
    .slice(0, 6);
}

/**
 * By words, where the search by meaning is down. The vault then looks for the
 * whole question as one piece of text, which is hardly ever there.
 */
async function byWords(
  ask: AskVault,
  line: AppLine,
  query: string,
): Promise<Node[]> {
  const lists = await forEach<Node[]>(
    ask,
    line,
    wordsWorth(query),
    (word) =>
      `knowledgeGraphFullSearch(driveId:$d,query:${word},limit:${most(line)}){${NODE}}`,
  );
  const scores = new Map<string, { node: Node; score: number }>();
  for (const nodes of lists) {
    for (const node of nodes) {
      const before = scores.get(node.documentId)?.score ?? 0;
      // A rare word says more than one that is everywhere.
      const score = before + 1 / nodes.length;
      scores.set(node.documentId, { node, score });
    }
  }
  return [...scores.values()]
    .sort((a, b) => b.score - a.score)
    .map(({ node }) => node);
}

/** What fits a question, the best first, and how it was looked for. */
export async function searched(
  ask: AskVault,
  line: AppLine,
  query: string,
): Promise<{ by: "MEANING" | "WORDS"; hits: Found[] }> {
  const { hits } = (await ask(
    `query($d:ID!,$q:String!){hits:knowledgeGraphSemanticSearch(driveId:$d,query:$q,limit:${most(line)}){similarity matchedBy node{${NODE}}}}`,
    { d: line.driveId, q: query },
  )) as { hits: Hit[] };
  const byMeaning =
    hits.length > 0 && hits.every((h) => h.matchedBy.includes("semantic"));
  const nodes = byMeaning
    ? hits.filter((h) => h.similarity >= ALIKE).map(({ node }) => node)
    : await byWords(ask, line, query);
  return {
    by: byMeaning ? "MEANING" : "WORDS",
    hits: nodes.filter((n) => isIn(line, n)).map((n) => found(line, n)),
  };
}

// ── links ─────────────────────────────────────────────────────────────────

const AGAINST = new Set(["CONTRADICTS", "SUPERSEDES"]);
/** `INVOLVES` leads from a tension to the notes that clash. */
const speaksAgainst = ({ linkType }: Pick<Edge, "linkType">) =>
  AGAINST.has(linkType ?? "") || linkType === "INVOLVES";
const againstFirst = <T extends Pick<Edge, "linkType">>(links: readonly T[]) =>
  [...links].sort(
    (a, b) => Number(speaksAgainst(b)) - Number(speaksAgainst(a)),
  );
const said = (linkType: string | null) =>
  (linkType ?? "RELATES_TO").toLowerCase().replace(/_/g, " ");

/** The links of these notes to others that the bot may read, by note. */
async function linksOf(
  ask: AskVault,
  line: AppLine,
  ids: readonly string[],
): Promise<Map<string, Array<Linked & { linkType: string | null }>>> {
  const [ahead, back] = await Promise.all(
    ["knowledgeGraphForwardLinks", "knowledgeGraphBacklinks"].map((name) =>
      forEach<Edge[]>(
        ask,
        line,
        ids,
        (id) => `${name}(driveId:$d,documentId:${id}){${EDGE}}`,
      ),
    ),
  );
  const ends = ids.flatMap((_, at) => [
    ...ahead[at].map((edge) => ({ ...edge, end: edge.targetDocumentId })),
    ...back[at].map((edge) => ({ ...edge, end: edge.sourceDocumentId })),
  ]);
  // One note with very many links mustn't hide what speaks against another.
  const wanted = new Set(againstFirst(ends).map(({ end }) => end));
  const others = new Map(
    (await notesOf(ask, line, [...wanted].slice(0, 200))).map(
      (doc) => [doc.documentId, doc] as const,
    ),
  );
  const linked = (edge: Edge, other: string, how: string) => {
    const doc = others.get(other);
    const { reason, linkType } = edge;
    return doc ? [{ doc, how, reason, linkType }] : [];
  };
  return new Map(
    ids.map((id, at) => [
      id,
      [
        ...ahead[at].flatMap((edge) =>
          linked(edge, edge.targetDocumentId, `this ${said(edge.linkType)} it`),
        ),
        ...back[at].flatMap((edge) =>
          linked(edge, edge.sourceDocumentId, `it ${said(edge.linkType)} this`),
        ),
      ],
    ]),
  );
}

/** What contradicts or replaces each of these notes, or says that they clash. */
export async function contestedBy(
  ask: AskVault,
  line: AppLine,
  ids: readonly string[],
): Promise<Map<string, Linked[]>> {
  const links = await linksOf(ask, line, ids);
  return new Map(
    [...links].map(([id, all]) => [
      id,
      onePerNote(
        all.filter(
          ({ doc, linkType }) =>
            AGAINST.has(linkType ?? "") ||
            (doc.type === "bai/tension" && doc.status === "OPEN"),
        ),
      ).slice(0, 5),
    ]),
  );
}

export async function noteWithLinks(
  ask: AskVault,
  line: AppLine,
  documentId: string,
): Promise<{ note: Found; links: Linked[] } | null> {
  const note = (await notesOf(ask, line, [documentId])).at(0);
  if (!note) return null;
  const links = (await linksOf(ask, line, [documentId])).get(documentId) ?? [];
  return { note, links: onePerNote(links).slice(0, MOST_LINKS) };
}

/** Of several links to a note, the one that says the most about it. */
function onePerNote(
  links: ReadonlyArray<Linked & Pick<Edge, "linkType">>,
): Linked[] {
  const notes = new Map<string, Linked>();
  for (const link of againstFirst(links)) {
    const { documentId } = link.doc;
    if (!notes.has(documentId)) notes.set(documentId, link);
  }
  return [...notes.values()];
}

// ── what is new ───────────────────────────────────────────────────────────

/** What was changed last, the newest first, since a moment or at all. */
export async function changed(
  ask: AskVault,
  line: AppLine,
  since: string | null,
): Promise<Found[]> {
  const { nodes } = (await ask(
    `query($d:ID!,$s:String){nodes:knowledgeGraphRecent(driveId:$d,since:$s,limit:${most(line)}){${NODE}}}`,
    { d: line.driveId, s: since },
  )) as { nodes: Node[] };
  return nodes.filter((n) => isIn(line, n)).map((n) => found(line, n));
}

// ── for the settings ──────────────────────────────────────────────────────

/** The topics of a vault, the most used first. */
export async function topicsOf(
  ask: AskVault,
  driveId: string,
): Promise<Array<{ name: string; count: number }>> {
  const { topics } = (await ask(
    `query($d:ID!){topics:knowledgeGraphTopics(driveId:$d){name noteCount}}`,
    { d: driveId },
  )) as { topics: Array<{ name: string; noteCount: number }> };
  return topics.map(({ name, noteCount }) => ({ name, count: noteCount }));
}
