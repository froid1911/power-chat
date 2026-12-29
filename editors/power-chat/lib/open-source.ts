/**
 * Opens what a bot's answer names, a document of another app, in this tab.
 * It is on the chat's Switchboard, but the reader's Connect may not have its
 * drive yet: Connect can add one by its address. The Switchboard decides
 * whether they may read it, and Connect says so where they may not. A drive
 * arrives before its documents do, and Connect fails on one that isn't there.
 */
import {
  addRemoteDrive,
  extractNodeIdFromSlug,
  findDriveBySlug,
  getDriveNode,
  getFullReactorClient,
  getPHStore,
  getTargetHref,
  isDriveAuthError,
  openTarget,
  resolveUrlPathname,
  untilDriveListed,
  waitForDocumentReady,
} from "@powerhousedao/reactor-browser";
import type { RouterHistory } from "@tanstack/react-router";
import { createContext } from "react";
import {
  addressOf,
  type Facts,
  type Place,
  placeAt,
  placeOf,
} from "./app-places.js";
import type { Source } from "./citations.js";
import { pullDrive } from "./sync-pull.js";

/** How the sources of an answer are followed, inside an open chat. */
export const SourceDoor = createContext<{
  /** `app` is what it is called, where the answer says it. */
  open: (source: Source, app: string | null) => void;
  /** Where the Switchboard has a drive. */
  driveUrl: (driveId: string) => string;
} | null>(null);

/** The address Connect adds a drive by. */
export const driveUrlOf = (graphqlBase: string, driveId: string): string =>
  `${new URL(graphqlBase).origin}/d/${encodeURIComponent(driveId)}`;

/** While Connect is still loading its drives, it waits for them itself. */
const isHere = (driveId: string): boolean =>
  getPHStore()?.drives?.some(({ header }) => header.id === driveId) ?? true;

/**
 * What an address of this Connect leads to in a drive that it has: a document,
 * or with a `?` or `#` the page that the app names there.
 */
export function sourceAt(url: string, origin: string): Source | null {
  if (!URL.canParse(url)) return null;
  const { origin: from, pathname, search, hash } = new URL(url);
  const drives = resolveUrlPathname("/d/");
  if (from !== origin || !pathname.startsWith(drives)) return null;
  // Connect adds the drive that this names, but only as it starts.
  if (new URLSearchParams(search).has("driveUrl")) return null;
  const [driveSlug = "", nodeSlug, ...more] = pathname
    .slice(drives.length)
    .split("/")
    .filter(Boolean);
  if (more.length > 0) return null;
  const driveId = findDriveBySlug(getPHStore()?.drives, driveSlug)?.header.id;
  const documentId = nodeSlug ? extractNodeIdFromSlug(nodeSlug) : driveId;
  if (!driveId || !documentId) return null;
  const page = search || hash || !nodeSlug;
  return {
    driveId,
    documentId,
    kind: null,
    ...(page && { at: `/${nodeSlug ?? ""}${search}${hash}` }),
  };
}

/** Whether Connect can show a type by itself; while it can't tell, it may. */
function hasEditor(kind: string): boolean {
  const packages = getPHStore()?.vetraPackageManager?.packages ?? [];
  return (
    packages.length === 0 ||
    packages.some(({ editors }) =>
      editors.some(({ documentTypes }) => documentTypes.includes(kind)),
    )
  );
}

const placeWith = (
  { driveId, documentId, kind, at }: Source,
  facts: Facts | null,
): Place | null => {
  if (at) return placeAt(at);
  const drive = getPHStore()?.drives?.find(
    ({ header }) => header.id === driveId,
  );
  const driveSlug = drive?.header.slug || driveId;
  return placeOf(kind, { documentId, driveSlug, facts }, hasEditor);
};

/** Where a source is shown, as far as that is known without a look at it. */
export const placeNow = (source: Source): Place | null =>
  placeWith(source, null);

/** Where a source is shown. */
export async function placeFound(source: Source): Promise<Place> {
  const known = placeNow(source);
  if (known) return known;
  const { driveId, documentId } = source;
  const [document, node] = await Promise.all([
    getPHStore()
      ?.reactorClient?.get(documentId)
      .catch(() => null),
    getDriveNode(driveId, documentId).catch(() => null),
  ]);
  const { global } = (document?.state ?? {}) as { global?: Facts["state"] };
  const facts = {
    kind: document?.header.documentType ?? null,
    folder: node?.parentFolder ?? null,
    state: global ?? {},
  };
  return placeWith(source, facts) ?? {};
}

/** Opens a place in a drive. Connect's own way there knows no `#`. */
export function openPlace(
  driveSlug: string,
  place: Place,
  history: Pick<RouterHistory, "push">,
): void {
  const { nodeSlug, search, hash } = place;
  if (hash)
    history.push(addressOf(getTargetHref({ driveSlug, nodeSlug }), place));
  else openTarget({ driveSlug, nodeSlug }, search && { search });
}

/** How long a document may take in a drive that was only just added. */
const NEW_DRIVE_MS = 30_000;
/** In one that was there: it may be new, or gone. Connect tells which. */
const KNOWN_DRIVE_MS = 5_000;
const TELL_AFTER_MS = 500;

/** Whether this Connect has a document, once it has or can't wait longer. */
async function arrives(documentId: string, timeoutMs: number) {
  const client = getFullReactorClient();
  if (!client) return true;
  return waitForDocumentReady(client.read, documentId, { timeoutMs }).then(
    () => true,
    () => false,
  );
}

/** Null once this Connect has the document; else what to say about it. */
export async function bringSource(
  { driveId, documentId, at }: Source,
  url: string,
  app: string,
  /** It takes a moment: whoever waits is told. */
  onWait: (text: string) => void,
): Promise<{ problem: string | null } | null> {
  if (isHere(driveId)) {
    if (at) return null;
    const slow = setTimeout(
      () => onWait(`Getting it from ${app}…`),
      TELL_AFTER_MS,
    );
    // A drive that isn't open is asked for news only now and then.
    pullDrive(driveId);
    await arrives(documentId, KNOWN_DRIVE_MS);
    clearTimeout(slow);
    return null;
  }
  onWait(`${app} is being added to your Connect…`);
  try {
    await addRemoteDrive(url, driveId, { awaitInitialSync: true });
  } catch (error) {
    // Connect itself has asked them to sign in, or told them that they have
    // no access.
    if (isDriveAuthError(error)) return { problem: null };
    return {
      problem: `${app} isn't in your Connect, and it couldn't be added now. Try again in a moment.`,
    };
  }
  if (!at && !(await arrives(documentId, NEW_DRIVE_MS)))
    return {
      problem: `${app} is in your Connect now, but this document is still on its way. Try again in a moment.`,
    };
  // Until Connect knows its name, it corrects the address, and drops what is
  // after the `#`.
  const store = getPHStore();
  if (store) await untilDriveListed(store, driveId, KNOWN_DRIVE_MS);
  return null;
}
