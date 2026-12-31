/** The chat server of the drive that is open. */
import {
  getPHStore,
  useDocumentSafe,
  useDocumentsByIds,
  useReactorClient,
  useSelectedDriveSafe,
} from "@powerhousedao/reactor-browser";
import { ChatServer } from "document-models/chat-server";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChatApi } from "./api.js";
import { plainError } from "./plain-error.js";
import { pollWhileSeen } from "./poll.js";
import {
  nodeIn,
  nodesOf,
  readsOwnReactor,
  servedDrive,
} from "./served-drive.js";
import { type ServerDoc, type ServerState } from "./server.js";
import { CHAT_SERVER } from "./unread.js";

const CLOSED =
  "This chat isn't open to you. Ask someone who can edit this drive to let you in.";
const PENDING = "pending";
const AGAIN_MS = 15_000;
const WAKES = [
  [() => window, "online"],
  [() => document, "visibilitychange"],
] as const;

const chatServers = (docs: unknown[]) =>
  docs.filter((d): d is ServerDoc =>
    ChatServer.utils.isDocumentOfType(d as ServerDoc),
  );
const oldest = (docs: unknown[]) =>
  chatServers(docs).sort((a, b) =>
    a.header.createdAtUtcIso.localeCompare(b.header.createdAtUtcIso),
  )[0]?.header.id;

/**
 * Whether Connect's hooks read this document from the Switchboard, and hear
 * there what changes (`from-server.ts`).
 */
const isLive = (driveId: string | undefined, serverId: string) =>
  !!driveId &&
  !!servedDrive(driveId) &&
  !readsOwnReactor() &&
  !!nodeIn(driveId, serverId);

/**
 * The chat server of the open drive: every drive is one server. The list in
 * the drive says which document that is; no other one is loaded for it. Right
 * after a change, this reads the state straight from Switchboard, so it never
 * waits for a copy in Connect to catch up.
 */
export function useDriveServer(api: ChatApi) {
  const [drive] = useSelectedDriveSafe();
  // Drawn anew when Connect gets another client: what it reads changes then.
  useReactorClient();
  const driveId = drive?.header.id;
  /** The servers made in this session, by their drive. */
  const [created, setCreated] = useState<Readonly<Record<string, string>>>({});
  const [fresh, setFresh] = useState<{
    id: string;
    revision: number;
    state: ServerState;
  } | null>(null);
  const [failed, setFailed] = useState<{ id: string; why: string } | null>(
    null,
  );
  const ids = useMemo(
    () =>
      nodesOf(drive)
        .filter(({ documentType }) => documentType === CHAT_SERVER)
        .map(({ id }) => id),
    [drive],
  );
  // Nearly always there is one. Of several, only they say which is the oldest.
  const several = useDocumentsByIds(ids.length > 1 ? ids : undefined);
  const listed = oldest(several) ?? ids[0];
  const id = listed ?? (driveId ? created[driveId] : null) ?? null;
  const shown = useRef(id);
  useEffect(() => {
    shown.current = id;
  }, [id]);
  const addCreated = useCallback(
    (drive: string, serverId: string) =>
      setCreated((all) => ({ ...all, [drive]: serverId })),
    [],
  );

  // The page has at most an old copy of what stays on the Switchboard.
  const isOld = !!driveId && !!servedDrive(driveId) && readsOwnReactor();
  const held = useDocumentSafe(isOld ? null : listed);
  const doc = chatServers(held.data ? [held.data] : [])[0];
  const isComing = !!doc || held.status === PENDING;
  const live = !!listed && isComing && isLive(driveId, listed);

  /** Resolves to whether they may read it. */
  const read = useCallback(
    async (serverId: string): Promise<boolean> => {
      try {
        const latest = await api.documentState(serverId);
        // Of a drive that was left meanwhile, it would replace what shows.
        if (shown.current !== serverId) return !!latest;
        setFailed(latest ? null : { id: serverId, why: CLOSED });
        if (!latest) return false;
        const next = {
          id: serverId,
          revision: latest.revision,
          state: latest.global as ServerState,
        };
        // Of two requests, the older may be answered last.
        setFresh((was) =>
          was?.id === serverId && was.revision > next.revision ? was : next,
        );
        return true;
      } catch (error) {
        if (shown.current === serverId)
          setFailed({
            id: serverId,
            why: plainError(error, "open this chat"),
          });
        return false;
      }
    },
    [api],
  );
  const refresh = useCallback(
    async (serverId: string): Promise<boolean> => {
      const cache = isLive(driveId, serverId)
        ? getPHStore()?.documentCache
        : undefined;
      // One question for all who ask at the same time.
      const isThere = await cache?.get(serverId, true).then(
        () => true,
        () => false,
      );
      return isThere || read(serverId);
    },
    [driveId, read],
  );
  useEffect(() => {
    if (id && !live) void read(id);
  }, [id, live, read]);

  let state: ServerState | undefined = doc?.state.global;
  if (
    fresh &&
    fresh.id === id &&
    (!doc || fresh.revision > (doc.header.revision.global ?? 0))
  ) {
    state = fresh.state;
  }
  const problem = !state && failed?.id === id ? (failed?.why ?? null) : null;

  // It started without a connection, or before they had access: it goes on by
  // itself once there is one, or they have it.
  useEffect(() => {
    if (!problem || !id) return;
    const again = () => {
      if (!document.hidden) void refresh(id);
    };
    for (const [on, wakes] of WAKES) on().addEventListener(wakes, again);
    const timer = pollWhileSeen(again, AGAIN_MS);
    return () => {
      clearInterval(timer);
      for (const [on, wakes] of WAKES) on().removeEventListener(wakes, again);
    };
  }, [problem, id, refresh]);

  return {
    id,
    state,
    hasDoc: !!listed,
    /** Its changes come by themselves. */
    live,
    addCreated,
    refresh,
    /** Whether it is known by now, or known to be missing. */
    loaded: !listed || !!state || problem !== null,
    /** Why there is nothing to show of a server that the drive has. */
    problem,
  };
}
