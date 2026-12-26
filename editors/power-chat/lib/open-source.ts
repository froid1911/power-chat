/**
 * Opens what a bot's answer names, a document of another app, in this tab.
 * It is on the chat's Switchboard, but the reader's Connect may not have its
 * drive yet: Connect can add one by its address. The Switchboard decides
 * whether they may read it, and Connect says so where they may not. A drive
 * arrives before its documents do, and Connect fails on one that isn't there.
 */
import {
  addRemoteDrive,
  getFullReactorClient,
  getPHStore,
  isDriveAuthError,
  openTarget,
  waitForDocumentReady,
} from "@powerhousedao/reactor-browser";
import { createContext } from "react";
import type { Source } from "./citations.js";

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

export const openSource = ({ driveId, documentId }: Source): void =>
  openTarget({ driveSlug: driveId, nodeSlug: documentId });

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
  { driveId, documentId }: Source,
  url: string,
  app: string,
  /** It takes a moment: whoever waits is told. */
  onWait: (text: string) => void,
): Promise<{ problem: string | null } | null> {
  if (isHere(driveId)) {
    const slow = setTimeout(
      () => onWait(`Getting it from ${app}…`),
      TELL_AFTER_MS,
    );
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
  return (await arrives(documentId, NEW_DRIVE_MS))
    ? null
    : {
        problem: `${app} is in your Connect now, but this document is still on its way. Try again in a moment.`,
      };
}
