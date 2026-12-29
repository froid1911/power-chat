/**
 * Other apps as this Switchboard has them: their drives, who may read those,
 * and their documents. It hands out what is there; the door in apps.ts says
 * what of it a bot gets.
 */
import type { PHDocument } from "document-model";
import type { AppDrive, AppsDeps } from "./apps.js";

type Page = { results: PHDocument[]; next?: () => Promise<Page> };
type Node = { id: string; kind: string; documentType?: string };

export type AppSource = {
  read: {
    get(id: string): Promise<PHDocument>;
    find(search: {
      type?: string;
      parentId?: string;
      ids?: string[];
    }): Promise<Page>;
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
const NODES_A_PAGE = 100;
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

export function appsOn(source: AppSource): AppsDeps {
  const { read } = source;
  /** The chats' own drives: a bot reads those by its list of channels. */
  const isChats = async ({ header: { id, meta } }: PHDocument) =>
    // One that nobody has opened yet has no chat in it.
    meta?.preferredEditor === "power-chat" ||
    id === (await source.archiveId()) ||
    (await read.find({ type: "powerchat/chat-server", parentId: id })).results
      .length > 0;
  const documentsIn = async (driveId: string) => {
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
    // A reactor drive lists only what was added to it as a file. An app that
    // links its documents to the drive itself, as Masthead does, has them in
    // it all the same.
    const [drive] = (
      await read.find({ type: REACTOR_DRIVE, ids: [driveId] })
    ).results.filter(({ header }) => header.id === driveId);
    if (drive) {
      for (const { header } of await all(
        await read.find({ parentId: driveId }),
      ))
        types.set(header.id, header.documentType);
    }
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
        DRIVES.map(async (type) => all(await read.find({ type }))),
      );
      const drives: AppDrive[] = [];
      for (const document of found.flat()) {
        if (!(await isChats(document))) drives.push(asDrive(document));
      }
      return drives;
    },
    async drive(id) {
      // Not `get`: that fails alike for what is gone and what can't be read.
      const found = await Promise.all(
        DRIVES.map((type) => read.find({ type, ids: [id] })),
      );
      const document = found
        .flatMap(({ results }) => results)
        .find(({ header }) => header.id === id);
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
      const found = await all(await read.find({ type, parentId: driveId }));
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
