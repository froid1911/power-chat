/**
 * Opens a drive again that Connect closed by mistake.
 *
 * Up to 6.3.10, Connect stops syncing a drive for good after a single refused
 * request, and shows "You don't have access to this drive" in place of its
 * app. That also happens to people whose login is fine: a phone that went to
 * sleep sends a request late, and the pass on it was good for ten seconds.
 * Nothing but a reload starts the sync again.
 *
 * So whenever that card is up, the Switchboard is asked for the drive with a
 * fresh pass, and the page reloads if it gives it. A later Connect tries again
 * by itself and counts the refusals; it is left alone, as a reload would only
 * lose what is being typed.
 */
import {
  ambientRenownTokenProvider,
  useSelectedDriveId,
  useSync,
} from "@powerhousedao/reactor-browser";
import { useEffect } from "react";
import { voice } from "./voice.js";

type Sync = NonNullable<ReturnType<typeof useSync>>;
type Deps = {
  /** The Switchboard gives this person the drive now. */
  mayRead: (url: string, driveId: string) => Promise<boolean>;
  /** Something would be lost with the page. */
  busy: () => boolean;
  storage: () => Pick<Storage, "getItem" | "setItem">;
  reload: () => void;
};

const LOOK_MS = 2000;
/** Should a reload not help, only so many follow. */
const MAX_AN_HOUR = 3;
const HOUR = 60 * 60_000;
const KEY = "power-chat:unlocked";
/** So many refusals in a row, and Connect shows its card. */
const LASTING = 3;

export type RefusedSync = Pick<Sync, "list">;

function refusalsOf(sync: RefusedSync, driveId: string) {
  return sync.list().flatMap(({ meta, channel }) => {
    if (meta.collectionId.driveId !== driveId) return [];
    const { state, requiresAuth, authRefusalCount } =
      channel.getConnectionState();
    const { url } = meta.channelConfig.parameters;
    return state === "error" && requiresAuth && typeof url === "string"
      ? [
          {
            url,
            triesAgain: authRefusalCount !== undefined,
            times: authRefusalCount ?? LASTING,
          },
        ]
      : [];
  });
}

/** Where to ask for a drive whose sync was refused. */
export const refusedAt = (sync: RefusedSync, driveId: string): string | null =>
  refusalsOf(sync, driveId).at(0)?.url ?? null;

/** Whether Connect shows its card instead of the drive. */
export const shutOut = (sync: RefusedSync, driveId: string): boolean =>
  refusalsOf(sync, driveId).some(({ times }) => times >= LASTING);

/** Where to ask for it, if Connect has given up. */
const givenUpAt = (sync: RefusedSync, driveId: string): string | null =>
  refusalsOf(sync, driveId).find(({ triesAgain }) => !triesAgain)?.url ?? null;

export function createUnlock({ mayRead, busy, storage, reload }: Deps) {
  let asking = false;
  return async (sync: Pick<Sync, "list">, driveId: string): Promise<void> => {
    const url = givenUpAt(sync, driveId);
    if (!url || asking || busy()) return;
    const now = Date.now();
    let recent: number[];
    try {
      const before = JSON.parse(storage().getItem(KEY) ?? "[]") as number[];
      recent = before.filter((at) => now - at < HOUR);
    } catch {
      // Without a memory there is no telling when to stop.
      return;
    }
    if (recent.length >= MAX_AN_HOUR) return;
    asking = true;
    try {
      if (!(await mayRead(url, driveId)) || !givenUpAt(sync, driveId)) return;
      storage().setItem(KEY, JSON.stringify([...recent, now]));
      reload();
    } catch {
      // Asked again in a moment.
    } finally {
      asking = false;
    }
  };
}

const unlock = createUnlock({
  mayRead: async (url, driveId) => {
    const token = await ambientRenownTokenProvider();
    if (!token) return false;
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        query:
          "query($id:String!){ document(idOrSlug:$id){ document { id } } }",
        variables: { id: driveId },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return false;
    const { data } = (await response.json()) as {
      data?: { document?: { document?: { id?: string } } } | null;
    };
    return data?.document?.document?.id === driveId;
  },
  // A call goes on while the card is up.
  busy: () => voice.get().phase !== "idle",
  storage: () => sessionStorage,
  reload: () => location.reload(),
});

/** Watches the drive that is open, whichever app it has. */
export function useUnlock(signedIn: boolean): void {
  const sync = useSync();
  const driveId = useSelectedDriveId();
  useEffect(() => {
    if (!signedIn || !sync || !driveId) return;
    const look = () => {
      if (!document.hidden) void unlock(sync, driveId);
    };
    look();
    const timer = setInterval(look, LOOK_MS);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [signedIn, sync, driveId]);
}
