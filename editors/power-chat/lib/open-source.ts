/**
 * Opens what a bot's answer names, a document of another app, in this tab.
 * It is on the chat's Switchboard, but the reader's Connect may not have its
 * drive yet: Connect can add one by its address. The Switchboard decides
 * whether they may read it, and Connect says so where they may not. A drive
 * arrives before its documents do, and Connect fails on one that isn't there.
 * From a drive whose documents stay on the Switchboard none ever arrives: what
 * its own list names can be opened.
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
import { ChatApi } from "./api.js";
import {
  addressOf,
  type Facts,
  type Place,
  placeAt,
  placeOf,
} from "./app-places.js";
import type { Source } from "./citations.js";
import { nodeIn, servedDrive } from "./served-drive.js";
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

/** A drive's name as it was before an address encoded it. */
function decoded(slug: string): string {
  try {
    return decodeURIComponent(slug);
  } catch {
    return slug;
  }
}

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
  const driveId = findDriveBySlug(getPHStore()?.drives, decoded(driveSlug))
    ?.header.id;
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

type State = Facts["state"];
type Answer = Awaited<ReturnType<ChatApi["documentState"]>>;

/**
 * A link is looked up when the pointer comes near, when it gets the focus and
 * when it is clicked. That is one question.
 */
const KEPT_MS = 10_000;
const asked = new Map<string, Promise<Answer>>();
function askThere(graphqlBase: string, documentId: string): Promise<Answer> {
  const key = `${graphqlBase} ${documentId}`;
  const known = asked.get(key);
  if (known) return known;
  const answer = new ChatApi(graphqlBase)
    .documentState(documentId)
    .catch(() => null)
    .then((found) => {
      if (!found) asked.delete(key);
      return found;
    });
  asked.set(key, answer);
  setTimeout(() => asked.delete(key), KEPT_MS);
  return answer;
}

/** What only the document and its drive say, as far as it can be had. */
async function factsOf({ driveId, documentId }: Source): Promise<Facts> {
  const served = servedDrive(driveId);
  if (served) {
    const found = await askThere(served.graphqlBase, documentId);
    return {
      kind: found?.kind ?? null,
      folder: nodeIn(driveId, documentId)?.parentFolder ?? null,
      state: (found?.global ?? {}) as State,
    };
  }
  const [document, node] = await Promise.all([
    getPHStore()
      ?.reactorClient?.get(documentId)
      .catch(() => null),
    getDriveNode(driveId, documentId).catch(() => null),
  ]);
  const { global } = (document?.state ?? {}) as { global?: State };
  return {
    kind: document?.header.documentType ?? null,
    folder: node?.parentFolder ?? null,
    state: global ?? {},
  };
}

/** Where a source is shown. */
export async function placeFound(source: Source): Promise<Place> {
  return placeNow(source) ?? placeWith(source, await factsOf(source)) ?? {};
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

/** How often the list of a drive is looked at, in the page. */
const LOOK_MS = 250;

/**
 * Whether the list of a drive that stays on the Switchboard names a document.
 * It never answers for any other drive.
 */
function isListed(
  { driveId, documentId }: Source,
  signal: AbortSignal,
): Promise<boolean> {
  return new Promise((resolve) => {
    let pulled = false;
    const look = () => {
      // A drive that was only just added becomes one of these a moment later.
      const served = servedDrive(driveId);
      if (!served) return;
      if (documentId === driveId || nodeIn(driveId, documentId)) resolve(true);
      else if (!pulled) {
        // It may be newer than the list.
        pulled = true;
        served.pull();
        setTimeout(() => resolve(false), KNOWN_DRIVE_MS);
      }
    };
    const timer = setInterval(look, LOOK_MS);
    signal.onabort = () => clearInterval(timer);
    look();
  });
}

/** Whether a document can be opened, once it can or that takes too long. */
export async function arrives(
  source: Source,
  timeoutMs = KNOWN_DRIVE_MS,
): Promise<boolean> {
  const client = getFullReactorClient();
  if (!client) return true;
  const over = new AbortController();
  const answers = [isListed(source, over.signal)];
  if (!servedDrive(source.driveId))
    answers.push(
      waitForDocumentReady(client.read, source.documentId, { timeoutMs }).then(
        () => true,
        () => false,
      ),
    );
  return Promise.race(answers).finally(() => over.abort());
}

/** Whether it is a page of the app, or a folder: no document comes for those. */
function hasNoDocument({ driveId, documentId, at }: Source): boolean {
  if (!at) return false;
  if (!documentId || documentId === driveId) return true;
  const node = nodeIn(driveId, documentId);
  return !!node && !node.documentType;
}

/** Null once this Connect has the document; else what to say about it. */
export async function bringSource(
  source: Source,
  url: string,
  /** Null where its name isn't known. */
  name: string | null,
  /** It takes a moment: whoever waits is told. */
  onWait: (text: string) => void,
): Promise<{ problem: string | null } | null> {
  const { driveId } = source;
  const app = name ?? "This app";
  if (isHere(driveId)) {
    if (hasNoDocument(source)) return null;
    const slow = setTimeout(
      () => onWait(`Getting it from ${name ?? "this app"}…`),
      TELL_AFTER_MS,
    );
    // A drive that isn't open is asked for news only now and then.
    if (!servedDrive(driveId)) pullDrive(driveId);
    await arrives(source, KNOWN_DRIVE_MS);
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
  if (!hasNoDocument(source) && !(await arrives(source, NEW_DRIVE_MS)))
    return {
      problem: servedDrive(driveId)
        ? `${app} is in your Connect now, but this document isn't in it. It may have been deleted.`
        : `${app} is in your Connect now, but this document is still on its way. Try again in a moment.`,
    };
  // Until Connect knows its name, it corrects the address, and drops what is
  // after the `#`.
  const store = getPHStore();
  if (store) await untilDriveListed(store, driveId, KNOWN_DRIVE_MS);
  return null;
}
