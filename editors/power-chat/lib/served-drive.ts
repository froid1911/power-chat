/**
 * Drives whose documents stay on their Switchboard. The shared part
 * (`from-server.ts`, in the package of their app) has narrowed their sync to
 * the drive document: Connect's own client knows no other document of them,
 * or only an old copy from before. A chat's own drive isn't one of them: its
 * one small document is synced, and the messages never were.
 */
import { getPHStore } from "@powerhousedao/reactor-browser";

type Remote = {
  meta: {
    name: string;
    collectionId: { driveId?: string };
    channelConfig?: { parameters?: { url?: unknown } };
    filter?: { documentId?: string[] };
  };
};
type Sync = { list: () => Remote[]; triggerPull: (name: string) => void };
type Node = { id: string; parentFolder?: string | null; documentType?: string };
type Store = {
  drives?: Array<{ header: { id: string }; state?: unknown }>;
  reactorClient?: unknown;
  reactorClientModule?: {
    client?: unknown;
    reactorModule?: { syncModule?: { syncManager?: unknown } };
  };
};
const page = () => getPHStore() as Store | undefined;

export type ServedDrive = {
  /** `<server>/graphql` of the Switchboard that has it. */
  graphqlBase: string;
  /** Asks for the drive document now: its sync never does so by itself. */
  pull: () => void;
};

/** Null for a drive that Connect copies whole, or that has no server. */
export function servedDrive(
  driveId: string,
  store: Store | undefined = page(),
): ServedDrive | null {
  const sync = store?.reactorClientModule?.reactorModule?.syncModule
    ?.syncManager as Sync | undefined;
  let remotes: Remote[] = [];
  try {
    remotes = sync?.list() ?? [];
  } catch {
    // Connect is still starting.
  }
  const meta = remotes.find(
    (remote) => remote.meta.collectionId.driveId === driveId,
  )?.meta;
  const only = meta?.filter?.documentId;
  const url = meta?.channelConfig?.parameters?.url;
  if (!sync || !meta || !url || only?.length !== 1 || only[0] !== driveId)
    return null;
  return {
    graphqlBase: String(url).replace(/\/r\/?$/, ``),
    pull: () => sync.triggerPull(meta.name),
  };
}

/** Whether the hooks of Connect still read from the reactor in the page. */
export function readsOwnReactor(): boolean {
  const store = page();
  return store?.reactorClient === store?.reactorClientModule?.client;
}

/** The list of files and folders in a drive document, which is in the page. */
export function nodesOf(drive: { state?: unknown } | undefined): Node[] {
  const { global } = (drive?.state ?? {}) as { global?: { nodes?: Node[] } };
  return global?.nodes ?? [];
}

/** What that list says of a document. */
export function nodeIn(driveId: string, documentId: string): Node | undefined {
  const drive = page()?.drives?.find(({ header }) => header.id === driveId);
  return nodesOf(drive).find(({ id }) => id === documentId);
}
