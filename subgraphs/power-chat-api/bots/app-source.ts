/**
 * Other apps as this Switchboard has them: their drives, who may read those,
 * and their documents. It hands out what is there; the door in apps.ts says
 * what of it a bot gets.
 */
import type { PHDocument } from "document-model";
import { type AppDrive, type AppsDeps, mapped } from "./apps.js";

type Page = { results: PHDocument[]; next?: () => Promise<Page> };
type Node = { id: string; kind: string; documentType?: string };

export type AppSource = {
  read: {
    get(id: string): Promise<PHDocument>;
    find(
      search: {
        type?: string;
        parentId?: string;
        ids?: string[];
      },
      /** Which parts of the documents are read; without it all of them. */
      view?: { scopes: string[] },
      paging?: { cursor: string; limit: number },
    ): Promise<Page>;
    /** Only the links, and nothing of the documents at either end. */
    getIncomingRelationshipEdges(
      targetId: string,
      kind: string,
    ): Promise<{ results: Array<{ sourceId: string }> }>;
    drives: {
      listNodes(
        driveId: string,
        parentFolder: undefined,
        paging: { cursor: string; limit: number },
      ): Promise<{ results: Node[]; nextCursor?: string }>;
    };
  };
  /** The archive of all chats, once there is one. */
  archiveId(): Promise<string | undefined>;
  canRead(documentId: string, address: string | undefined): Promise<boolean>;
  /** Whether single documents can be closed here at all. */
  hasLists: boolean;
  isAdmin(address: string): boolean;
  /** Whether somebody has a grant on a drive, which counts for all in it. */
  hasGrant(driveId: string, address: string): Promise<boolean>;
  /** Asks a subgraph here, as someone. */
  ask(
    subgraph: string,
    query: string,
    variables: Record<string, unknown>,
    address: string | undefined,
  ): Promise<{
    data?: Record<string, unknown> | null;
    errors?: ReadonlyArray<{ message: string }>;
  }>;
  canWrite(documentId: string, address: string): Promise<boolean>;
  /** Has a subgraph here change something, as someone. */
  change(
    subgraph: string,
    mutation: string,
    variables: Record<string, unknown>,
    address: string,
  ): ReturnType<AppSource["ask"]>;
};

const REACTOR_DRIVE = "powerhouse/reactor-drive";
const DRIVES = ["powerhouse/document-drive", REACTOR_DRIVE];
const VAULT_SUBGRAPH = "knowledge-graph";
/** The Switchboard's own, which reads any document. */
const ALL_DOCUMENTS = "r";
/** One page after the other, so few: a vault may hold thousands. */
const NODES_A_PAGE = 1000;
/**
 * A search in a drive ends after a hundred documents of all types and names no
 * next page, so it is asked for all of them at once.
 */
const ALL_IN_IT = { cursor: "", limit: 1_000_000 };
const CHAT = "powerchat/chat-server";
const CHAT_APP = "power-chat";
/** What a document is, and nothing of what is in it. */
const OUTSIDE = ["document"];
/** How a document hangs in a drive. */
const IN_IT = "child";
/**
 * For all that only asks what is there. Even so, a search in a drive looks at
 * every document in it, and for each of them twice through all its changes:
 * see `chatsDrives` for how to do without.
 */
const FROM_OUTSIDE = { scopes: OUTSIDE };
/** An app that doesn't answer keeps nobody waiting for longer. */
const PATIENCE_MS = 20_000;

/** Grants go to wallets. A guest can read what anybody can. */
const walletOf = (memberId: string | null): string | undefined =>
  memberId !== null && /^0x[0-9a-f]{40}$/i.test(memberId)
    ? memberId.toLowerCase()
    : undefined;

const isDeleted = ({ state }: PHDocument) =>
  (state as { document?: { isDeleted?: boolean } }).document?.isDeleted ===
  true;

async function all(first: Page): Promise<PHDocument[]> {
  const found = [...first.results];
  let page = first;
  while (page.next) {
    page = await page.next();
    found.push(...page.results);
  }
  return found.filter((document) => !isDeleted(document));
}

const asDrive = ({ header }: PHDocument): AppDrive => ({
  id: header.id,
  name: (header.name || header.slug || "A drive").slice(0, 255),
  editor: header.meta?.preferredEditor ?? null,
});

/** Whoever asks while it is being answered gets the same answer. */
function together<Answer>(ask: () => Promise<Answer>): () => Promise<Answer> {
  let asking: Promise<Answer> | undefined;
  return () =>
    (asking ??= ask().finally(() => {
      asking = undefined;
    }));
}

export function appsOn(source: AppSource): AppsDeps {
  const { read } = source;
  /** Asked once for all drives that are looked at together. */
  const archiveId = together(() => source.archiveId());
  /**
   * The drives with a chat in them, asked from the chats: those are few, while
   * a search for one in a drive goes through every document there.
   */
  const chatsDrives = together(async () => {
    const chats = await all(await read.find({ type: CHAT }, FROM_OUTSIDE));
    const links = await mapped(chats, ({ header }) =>
      read.getIncomingRelationshipEdges(header.id, IN_IT),
    );
    const drives = links.flatMap(({ results }) => results);
    return new Set(drives.map(({ sourceId }) => sourceId));
  });
  /** The chats' own drives: a bot reads those by its list of channels. */
  const isChats = async ({ header: { id, meta } }: PHDocument) => {
    // One that nobody has opened yet has no chat in it.
    if (meta?.preferredEditor === CHAT_APP) return true;
    const [archive, withChat] = await Promise.all([archiveId(), chatsDrives()]);
    return id === archive || withChat.has(id);
  };
  const listedIn = async (driveId: string) => {
    const types = new Map<string, string>();
    let cursor: string | undefined = "";
    while (cursor !== undefined) {
      const page: { results: Node[]; nextCursor?: string } =
        await read.drives.listNodes(driveId, undefined, {
          cursor,
          limit: NODES_A_PAGE,
        });
      for (const { id, documentType } of page.results) {
        if (documentType) types.set(id, documentType);
      }
      cursor = page.nextCursor;
    }
    return types;
  };
  const looking = new Map<string, Promise<Array<[string, string]>>>();
  /**
   * What hangs in a drive, with its type. All kinds that are read together
   * share one look: it goes through every document there.
   */
  const hangingIn = (driveId: string) => {
    const look = async () => {
      const search = { parentId: driveId };
      const found = await all(await read.find(search, FROM_OUTSIDE, ALL_IN_IT));
      return found.map(({ header }): [string, string] => [
        header.id,
        header.documentType,
      ]);
    };
    const asking =
      looking.get(driveId) ?? look().finally(() => looking.delete(driveId));
    looking.set(driveId, asking);
    return asking;
  };
  /**
   * A reactor drive lists only what was added to it as a file. An app that
   * links its documents to the drive itself, as Masthead does, has them in
   * it all the same.
   */
  const linkedTo = async (driveId: string) => {
    const { results } = await read.find(
      { type: REACTOR_DRIVE, ids: [driveId] },
      FROM_OUTSIDE,
    );
    if (!results.some(({ header }) => header.id === driveId)) return [];
    return hangingIn(driveId);
  };
  const documentsIn = async (driveId: string) => {
    const [types, linked] = await Promise.all([
      listedIn(driveId),
      linkedTo(driveId),
    ]);
    for (const [id, type] of linked) types.set(id, type);
    return types;
  };
  const ask: AppsDeps["ask"] = async (owner, subgraph, query, values = {}) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tooLong = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("no answer in time")),
        PATIENCE_MS,
      );
    });
    try {
      const { data, errors } = await Promise.race([
        source.ask(subgraph ?? ALL_DOCUMENTS, query, values, walletOf(owner)),
        tooLong,
      ]);
      if (errors?.length || !data) {
        throw new Error(errors?.at(0)?.message ?? "no answer");
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  };
  return {
    documentsIn,
    ask,
    async drives() {
      const found = await Promise.all(
        DRIVES.map(async (type) =>
          all(await read.find({ type }, FROM_OUTSIDE)),
        ),
      );
      const drives = await mapped(found.flat(), async (document) =>
        (await isChats(document)) ? null : asDrive(document),
      );
      return drives.filter((drive) => drive !== null);
    },
    async drive(id) {
      // Not `get`: that fails alike for what is gone and what can't be read.
      // Not by type either: that is compared after reading, so asking for each
      // type would read the same drive again.
      const { results } = await read.find({ ids: [id] }, FROM_OUTSIDE);
      const document = results.find(
        ({ header }) =>
          header.id === id && DRIVES.includes(header.documentType),
      );
      if (!document || isDeleted(document) || (await isChats(document)))
        return null;
      return asDrive(document);
    },
    async typesIn(driveId) {
      const types = new Map<string, number>();
      for (const type of (await documentsIn(driveId)).values()) {
        types.set(type, (types.get(type) ?? 0) + 1);
      }
      return types;
    },
    mayRead: (documentId, memberId) =>
      source.canRead(documentId, walletOf(memberId)),
    async mayWrite(documentId, memberId) {
      const address = walletOf(memberId);
      // Where everything is open, a guest is still nobody in particular.
      return address !== undefined && source.canWrite(documentId, address);
    },
    async change(owner, subgraph, mutation, values = {}) {
      const address = walletOf(owner);
      if (!address) throw new Error("only a signed-in owner changes anything");
      const { data, errors } = await source.change(
        subgraph ?? ALL_DOCUMENTS,
        mutation,
        values,
        address,
      );
      if (errors?.length || !data) {
        throw new Error(errors?.at(0)?.message ?? "no answer");
      }
      return data;
    },
    async readsAllIn(driveId, memberId) {
      if (!source.hasLists) return true;
      const address = walletOf(memberId);
      if (!address) return false;
      return source.isAdmin(address) || source.hasGrant(driveId, address);
    },
    async records(driveId, type) {
      // Not from the list of the drive: that can name what isn't in it.
      const ids = (await hangingIn(driveId))
        .filter(([, itsType]) => itsType === type)
        .map(([id]) => id);
      if (ids.length === 0) return [];
      const found = await all(await read.find({ type, ids }));
      return found.map(({ header, state }) => ({
        id: header.id,
        type: header.documentType,
        name: header.name,
        changedAt: header.lastModifiedAtUtcIso,
        // Only what everybody shares, not somebody's own part.
        state: (state as { global?: unknown }).global ?? {},
      }));
    },
    askVault: (owner, ...query) => ask(owner, VAULT_SUBGRAPH, ...query),
  };
}
