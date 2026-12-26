/**
 * Opens what a bot's answer names, a document of another app, in this tab.
 * It is on the chat's Switchboard, but the reader's Connect may not have its
 * drive yet: Connect can add one by its address. The Switchboard decides
 * whether they may read it, and Connect says so where they may not.
 */
import {
  addRemoteDrive,
  getPHStore,
  isDriveAuthError,
  openTarget,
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

/** Null once this Connect has the drive; else what to say about it. */
export async function bringDrive(
  driveId: string,
  url: string,
  app: string,
  /** It takes a moment: whoever waits is told. */
  onWait: () => void,
): Promise<{ problem: string | null } | null> {
  if (isHere(driveId)) return null;
  onWait();
  try {
    await addRemoteDrive(url, driveId, { awaitInitialSync: true });
    return null;
  } catch (error) {
    // Connect itself has asked them to sign in, or told them that they have
    // no access.
    if (isDriveAuthError(error)) return { problem: null };
    return {
      problem: `${app} isn't in your Connect, and it couldn't be added now. Try again in a moment.`,
    };
  }
}
