/** Other apps in memory: a vault that answers as the real one, and records. */
import { buildSchema, graphql } from "graphql";
import type { AppDrive, AppRecord, AppsDeps } from "./apps.js";

export type Note = {
  id: string;
  title: string;
  text: string;
  topics?: string[];
  description?: string;
  type?: string;
  status?: string;
  addedAt?: string;
  updatedAt?: string;
  links?: Array<{ to: string; type: string; reason?: string }>;
  /** Archived, or for another reason not found by searching. */
  hidden?: boolean;
};
export type StandInDrive = AppDrive & {
  /** Who may read it; "ALL" for everybody. */
  readers: Set<string> | "ALL";
  /** Who may change it, with all that is in it. */
  writers: Set<string>;
  notes: Note[];
  records: AppRecord[];
  /** Documents that are closed by themselves, with who may read them. */
  closed: Map<string, Set<string>>;
};

/** The part of the vault's subgraph `knowledge-graph` that bots use. */
const VAULT = buildSchema(`
  type Node { documentId: String! title: String description: String documentType: String
    status: String content: String topics: [String!]! addedAt: String createdAt: String updatedAt: String! }
  type Hit { similarity: Float! matchedBy: [String!]! node: Node! }
  type Edge { sourceDocumentId: String! targetDocumentId: String! linkType: String reason: String }
  type Topic { name: String! noteCount: Int! }
  type Query {
    knowledgeGraphSemanticSearch(driveId: ID!, query: String!, limit: Int): [Hit!]!
    knowledgeGraphFullSearch(driveId: ID!, query: String!, limit: Int): [Node!]!
    knowledgeGraphNodeByDocumentId(driveId: ID!, documentId: String!): Node
    knowledgeGraphForwardLinks(driveId: ID!, documentId: String!): [Edge!]!
    knowledgeGraphBacklinks(driveId: ID!, documentId: String!): [Edge!]!
    knowledgeGraphRecent(driveId: ID!, limit: Int, since: String): [Node!]!
    knowledgeGraphTopics(driveId: ID!): [Topic!]!
  }`);

const OLD = "2026-12-01T10:00:00.000Z";
const wordsOf = (text: string): string[] =>
  text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

export function standInApps() {
  const drives = new Map<string, StandInDrive>();
  const queries: Array<{ owner: string; query: string; values: object }> = [];
  const apps = {
    drives,
    queries,
    /** Fails like a server that isn't there, with words it shouldn't repeat. */
    down: false,
    /** Whether the vault's model is there. */
    byMeaning: true,
    /** What was changed, and what a change does if not simply that. */
    changed: [] as Array<{
      owner: string;
      subgraph: string | null;
      mutation: string;
      values: object;
    }>,
    onChange: null as (() => Promise<Record<string, unknown>>) | null,
    /** How many times somebody's rights were asked for. */
    checks: 0,
    add: (
      drive: Partial<StandInDrive> & Pick<StandInDrive, "id" | "name">,
    ): StandInDrive => {
      const made: StandInDrive = {
        editor: null,
        readers: "ALL",
        writers: new Set(),
        notes: [],
        records: [],
        closed: new Map(),
        ...drive,
      };
      drives.set(made.id, made);
      return made;
    },
  };
  const driveOf = (id: string) => {
    const drive = drives.get(id);
    if (!drive) throw new Error("no such drive");
    return drive;
  };
  const reads = (drive: StandInDrive, id: string | null) =>
    drive.readers === "ALL" || (id !== null && drive.readers.has(id));

  const node = (note: Note) => ({
    documentId: note.id,
    title: note.title,
    description: note.description ?? null,
    documentType: note.type ?? "bai/knowledge-note",
    status: note.status ?? "CANONICAL",
    content: note.text,
    topics: note.topics ?? [],
    addedAt: note.addedAt ?? OLD,
    createdAt: note.addedAt ?? OLD,
    updatedAt: note.updatedAt ?? note.addedAt ?? OLD,
  });
  type Of = {
    driveId: string;
    documentId: string;
    query: string;
    limit: number;
    since?: string | null;
  };
  const rootFor = (owner: string) => {
    /** The vault itself lets in only who may read the drive. */
    const notesIn = (driveId: string) => {
      const drive = driveOf(driveId);
      if (!reads(drive, owner)) throw new Error(`Forbidden: ${drive.name}`);
      return drive.notes;
    };
    const linksOf = (driveId: string) =>
      notesIn(driveId).flatMap(({ id, links = [] }) =>
        links.map(({ to, type, reason }) => ({
          sourceDocumentId: id,
          targetDocumentId: to,
          linkType: type,
          reason: reason ?? null,
        })),
      );
    return {
      knowledgeGraphSemanticSearch: ({ driveId, query, limit }: Of) => {
        const words = wordsOf(query);
        const all = notesIn(driveId)
          .filter(({ hidden }) => !hidden)
          .map((note) => {
            const own = new Set(wordsOf(`${note.title} ${note.text}`));
            return { note, same: words.filter((w) => own.has(w)).length };
          })
          .sort((a, b) => b.same - a.same);
        return apps.byMeaning
          ? all.slice(0, limit).map(({ note, same }) => ({
              similarity: same > 0 ? 0.85 : 0.75,
              matchedBy: ["semantic"],
              node: node(note),
            }))
          : [];
      },
      knowledgeGraphFullSearch: ({ driveId, query, limit }: Of) =>
        notesIn(driveId)
          .filter(({ hidden, title, text }) =>
            hidden
              ? false
              : `${title} ${text}`.toLowerCase().includes(query.toLowerCase()),
          )
          .slice(0, limit)
          .map(node),
      knowledgeGraphNodeByDocumentId: ({ driveId, documentId }: Of) => {
        const note = notesIn(driveId).find(({ id }) => id === documentId);
        return note ? node(note) : null;
      },
      knowledgeGraphForwardLinks: ({ driveId, documentId }: Of) =>
        linksOf(driveId).filter((e) => e.sourceDocumentId === documentId),
      knowledgeGraphBacklinks: ({ driveId, documentId }: Of) =>
        linksOf(driveId).filter((e) => e.targetDocumentId === documentId),
      knowledgeGraphRecent: ({ driveId, limit, since }: Of) =>
        notesIn(driveId)
          .map(node)
          .filter(({ updatedAt }) => !since || updatedAt >= since)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .slice(0, limit),
      knowledgeGraphTopics: ({ driveId }: Of) => {
        const counts = new Map<string, number>();
        for (const { topics = [] } of notesIn(driveId)) {
          for (const name of topics) {
            counts.set(name, (counts.get(name) ?? 0) + 1);
          }
        }
        return [...counts].map(([name, noteCount]) => ({ name, noteCount }));
      },
    };
  };

  const deps: AppsDeps = {
    drives: () => Promise.resolve([...drives.values()]),
    drive: (id) => Promise.resolve(drives.get(id) ?? null),
    documentsIn: (id) => {
      const { notes, records } = driveOf(id);
      return Promise.resolve(
        new Map([
          ...notes.map((n) => [n.id, n.type ?? "bai/knowledge-note"] as const),
          ...records.map((r) => [r.id, r.type] as const),
        ]),
      );
    },
    ask: (owner, subgraph, query, variables = {}) =>
      subgraph === "knowledge-graph"
        ? deps.askVault(owner, query, variables)
        : Promise.reject(new Error("unknown subgraph")),
    typesIn: (id) => {
      const types = new Map<string, number>();
      const { notes, records } = driveOf(id);
      const all = [
        ...notes.map(({ type }) => type ?? "bai/knowledge-note"),
        ...records.map(({ type }) => type),
      ];
      for (const type of all) types.set(type, (types.get(type) ?? 0) + 1);
      return Promise.resolve(types);
    },
    mayRead: async (id, memberId) => {
      apps.checks += 1;
      await Promise.resolve();
      const drive = drives.get(id);
      if (drive) return reads(drive, memberId);
      const home = [...drives.values()].find(({ notes, records }) =>
        [...notes, ...records].some((one) => one.id === id),
      );
      if (!home) return false;
      const alone = home.closed.get(id);
      return alone
        ? memberId !== null && alone.has(memberId)
        : reads(home, memberId);
    },
    readsAllIn: (driveId, memberId) => {
      const { readers } = driveOf(driveId);
      return Promise.resolve(readers !== "ALL" && readers.has(memberId));
    },
    mayWrite: (id, memberId) => {
      const home =
        drives.get(id) ??
        [...drives.values()].find(({ notes, records }) =>
          [...notes, ...records].some((one) => one.id === id),
        );
      return Promise.resolve(!!home?.writers.has(memberId));
    },
    // Whatever it is told, it notes, with whose name it was in.
    change: async (owner, subgraph, mutation, variables = {}) => {
      apps.changed.push({ owner, subgraph, mutation, values: variables });
      return (await apps.onChange?.()) ?? { done: true };
    },
    records: (driveId, type) =>
      Promise.resolve(driveOf(driveId).records.filter((r) => r.type === type)),
    askVault: async (owner, query, variables) => {
      queries.push({ owner, query, values: variables });
      if (apps.down) throw new Error("fetch failed: Zephyrine takeover");
      const { data, errors } = await graphql({
        schema: VAULT,
        source: query,
        variableValues: variables,
        rootValue: rootFor(owner),
      });
      if (errors?.length || !data) throw new Error(errors?.[0].message);
      return JSON.parse(JSON.stringify(data)) as Record<string, unknown>;
    },
  };
  return Object.assign(apps, { deps });
}

/** Three drives of an invented company: two vaults, and Power BD. */
export function fillApps(apps: ReturnType<typeof standInApps>) {
  const everyone = ["ann", "olga", "cleo", "dan"];
  const vault = apps.add({
    id: "vault-1",
    name: "Team vault",
    editor: "knowledge-vault",
    readers: new Set(everyone),
    notes: [
      {
        id: "note-three",
        title: "Orvane bars a company after three failed applications",
        text: "A company may apply three times in total at Orvane.",
        topics: ["funding"],
      },
      {
        id: "note-four",
        title: "Orvane allows a new try after a rewrite",
        text: "An older reading: a fourth attempt is possible at Orvane.",
        topics: ["funding"],
        links: [
          {
            to: "note-three",
            type: "CONTRADICTS",
            reason: "Three tries or four",
          },
        ],
      },
      {
        id: "note-lease",
        title: "The office lease ends in 2028",
        text: "The lease ends on 30 June 2028.",
        topics: ["office"],
        updatedAt: "2026-12-24T09:00:00.000Z",
      },
      {
        id: "note-pay",
        title: "Pay bands are reviewed each March",
        text: "Band D was raised to 71,400 euros.",
        topics: ["people"],
        links: [{ to: "note-lease", type: "RELATES_TO" }],
      },
    ],
  });
  const board = apps.add({
    id: "vault-2",
    name: "Board vault",
    editor: "knowledge-vault",
    readers: new Set(["ann"]),
    notes: [
      {
        id: "note-secret",
        title: "Zephyrine takeover talks are open",
        text: "Codeword: marigold.",
        topics: ["board"],
      },
    ],
  });
  const record = (
    id: string,
    type: string,
    name: string,
    state: object,
    changedAt = OLD,
  ): AppRecord => ({ id, type, name, changedAt, state });
  const sales = apps.add({
    id: "sales-1",
    name: "Sales",
    editor: "power-bd",
    readers: new Set(everyone),
    records: [
      record(
        "lead-1",
        "powerbd/lead",
        "Orvane pilot",
        {
          stage: "QUALIFIED",
          nextSteps: [{ id: "n1", text: "Call Ferris", dueAt: null }],
          confidentialItems: [
            { id: "c1", text: "Their budget is quicksilver", addedBy: "0x1" },
          ],
        },
        "2026-12-20T10:00:00.000Z",
      ),
      record("lead-2", "powerbd/lead", "Bexley trial", {
        stage: "NEW",
        confidentialItems: [],
      }),
      record("contact-1", "powerbd/contact", "Ferris Halden", {
        role: "Head of docks",
      }),
      record("set-1", "powerbd/settings", "Settings", {
        shares: [{ secretHash: "abc" }],
      }),
    ],
  });
  return { vault, board, sales };
}
