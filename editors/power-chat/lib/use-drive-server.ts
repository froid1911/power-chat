/** The chat server of the drive that is open. */
import { useDocumentsInSelectedDrive } from "@powerhousedao/reactor-browser";
import { ChatServer } from "document-models/chat-server";
import { useCallback, useMemo, useState } from "react";
import type { ChatApi } from "./api.js";
import { type ServerDoc, type ServerState } from "./server.js";

/**
 * The chat server of the open drive: every drive is one server. Right after a
 * change, this reads the server's state straight from Switchboard, so it
 * doesn't wait for Connect's copy to catch up.
 */
export function useDriveServer(api: ChatApi) {
  const docs = useDocumentsInSelectedDrive();
  const [created, setCreated] = useState<string | null>(null);
  const [fresh, setFresh] = useState<{
    id: string;
    revision: number;
    state: ServerState;
  } | null>(null);
  const doc = useMemo(
    () =>
      (docs ?? [])
        .filter((d): d is ServerDoc => ChatServer.utils.isDocumentOfType(d))
        .sort((a, b) =>
          a.header.createdAtUtcIso.localeCompare(b.header.createdAtUtcIso),
        )[0],
    [docs],
  );
  const id = doc?.header.id ?? created;
  const refresh = useCallback(
    async (serverId: string) => {
      const latest = await api.serverState(serverId).catch(() => null);
      if (latest) {
        setFresh({
          id: serverId,
          revision: latest.revision,
          state: latest.global as ServerState,
        });
      }
    },
    [api],
  );
  let state: ServerState | undefined = doc?.state.global;
  if (
    fresh &&
    fresh.id === id &&
    (!doc || fresh.revision > (doc.header.revision.global ?? 0))
  ) {
    state = fresh.state;
  }
  return {
    id,
    state,
    hasDoc: !!doc,
    setCreated,
    refresh,
    loaded: docs !== undefined,
  };
}
