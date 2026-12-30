/**
 * Connect asks the Switchboard for news of every drive by itself, each every
 * two seconds, for as long as the page is open: ten drives are about 300
 * requests a minute that nearly always answer "nothing". On a phone that is a
 * tenth of a processor core and a radio that never rests.
 *
 * This slows the asking for the drives nobody looks at and leaves the rest as
 * it is. It uses what Connect's own Inspector uses (Settings, About, Open
 * Inspector, Remotes: "poll interval" and "poll now"): a remote's
 * `channel.poller` and `syncManager.triggerPull`. Where a Connect doesn't
 * have them (a newer one, or one whose reactor runs in a worker), nothing is
 * changed. Every interval it changed is put back by `stop`.
 *
 * Nothing here knows the page: `sync-pace-run.ts` tells it what is open.
 */

/** A drive nobody looks at, while the page is seen. */
export const SLOW_MS = 30_000;
/** Every drive of a page that isn't seen. Chat, calls and reminders have their own streams. */
export const AWAY_MS = 60_000;
/** Asked for all drives: not more often than this. A pace that gets faster asks by itself. */
const PULL_ALL_MS = 10_000;

type Poller = {
  getIntervalMs: () => number;
  setIntervalMs: (ms: number) => void;
  isPaused?: () => boolean;
};

type Channel = {
  poller?: unknown;
  outbox?: { items?: { length: number } };
  getConnectionState?: () => { state?: string; receivingPages?: boolean };
  onConnectionStateChange?: (callback: () => void) => () => void;
};

export type PacedRemote = {
  meta: { name: string; collectionId: { driveId?: string } };
  channel: Channel;
};

export type PacedSync = {
  list: () => PacedRemote[];
  triggerPull: (name: string) => void;
  onSyncStatusChange?: (callback: () => void) => () => void;
};

export type Scene = {
  /** The page isn't on the screen. */
  hidden: boolean;
  /** Whether someone looks at this drive's documents as Connect holds them. */
  inUse: (driveId: string) => boolean;
};

const pollerOf = (remote: PacedRemote): Poller | null => {
  const poller = remote.channel?.poller as Partial<Poller> | undefined;
  return typeof poller?.getIntervalMs === "function" &&
    typeof poller.setIntervalMs === "function"
    ? (poller as Poller)
    : null;
};

/** Whether Connect itself needs this drive asked as often as it chose to. */
function busy(remote: PacedRemote): boolean {
  // Something of ours waits for the server's "received": only an answer to a
  // question takes it out of the outbox, and until then it shows as syncing.
  if ((remote.channel.outbox?.items?.length ?? 0) > 0) return true;
  const state = remote.channel.getConnectionState?.();
  // Catching up comes a page per question; and a channel that isn't well is
  // Connect's to repair, at its own pace.
  return state
    ? state.receivingPages === true || state.state !== "connected"
    : false;
}

export function createSyncPace(deps: {
  sync: () => PacedSync | undefined;
  scene: () => Scene;
  now?: () => number;
}) {
  const now = deps.now ?? Date.now;
  /** What each remote asked at before it was touched here, by name. */
  const own = new Map<string, number>();
  /** What was last set here. Another value means someone else set it: theirs counts. */
  const set = new Map<string, number>();
  const watched = new Map<string, () => void>();
  let watchedSync: PacedSync | undefined;
  let unwatchStatus: (() => void) | undefined;
  let pulledAllAt = -Infinity;
  let stopped = false;

  const drive = (remote: PacedRemote) => remote.meta.collectionId.driveId ?? "";

  /** Remotes that poll by themselves and let their pace be set. A manual one (the Knowledge Vault's) is left alone. */
  const paced = (): [PacedSync, PacedRemote, Poller][] => {
    const sync = deps.sync();
    if (!sync) return [];
    let remotes: PacedRemote[];
    try {
      remotes = sync.list();
    } catch {
      return [];
    }
    const found: [PacedSync, PacedRemote, Poller][] = [];
    for (const remote of remotes) {
      const poller = pollerOf(remote);
      if (poller && poller.isPaused?.() !== true)
        found.push([sync, remote, poller]);
    }
    return found;
  };

  const watch = (sync: PacedSync, remote: PacedRemote) => {
    if (watchedSync !== sync) {
      unwatchStatus?.();
      for (const end of watched.values()) end();
      watched.clear();
      own.clear();
      set.clear();
      watchedSync = sync;
      unwatchStatus = sync.onSyncStatusChange?.(() => apply());
    }
    const { name } = remote.meta;
    if (watched.has(name)) return;
    watched.set(
      name,
      remote.channel.onConnectionStateChange?.(() => apply()) ?? (() => {}),
    );
  };

  /** Sets every pace. Returns the remotes it asked for news as they got faster. */
  function apply(): Set<string> {
    const asked = new Set<string>();
    if (stopped) return asked;
    const scene = deps.scene();
    const seen = new Set<string>();
    for (const [sync, remote, poller] of paced()) {
      const { name } = remote.meta;
      seen.add(name);
      watch(sync, remote);
      const is = poller.getIntervalMs();
      if (!own.has(name) || is !== set.get(name)) own.set(name, is);
      const fast = own.get(name) ?? is;
      const want =
        busy(remote) || (!scene.hidden && scene.inUse(drive(remote)))
          ? fast
          : Math.max(fast, scene.hidden ? AWAY_MS : SLOW_MS);
      set.set(name, want);
      if (want === is) continue;
      poller.setIntervalMs(want);
      // The wait that runs was started with the old pause: a pull ends it.
      if (want < is) {
        sync.triggerPull(name);
        asked.add(name);
      }
    }
    for (const name of [...watched.keys()]) {
      if (seen.has(name)) continue;
      watched.get(name)?.();
      watched.delete(name);
      own.delete(name);
      set.delete(name);
    }
    return asked;
  }

  /**
   * Asks now: one drive, or all of them (those not more often than every ten
   * seconds), but for the remotes that `apply` has `asked` just before.
   */
  function pull(driveId?: string, asked?: Set<string>): void {
    if (stopped) return;
    if (driveId === undefined) {
      if (now() - pulledAllAt < PULL_ALL_MS) return;
      pulledAllAt = now();
    }
    for (const [sync, remote] of paced()) {
      const { name } = remote.meta;
      if (asked?.has(name)) continue;
      if (driveId === undefined || drive(remote) === driveId)
        sync.triggerPull(name);
    }
  }

  /** Puts every pace back as it was found. */
  function stop(): void {
    if (stopped) return;
    stopped = true;
    for (const [sync, remote, poller] of paced()) {
      const { name } = remote.meta;
      const was = own.get(name);
      if (was === undefined || poller.getIntervalMs() !== set.get(name))
        continue;
      if (poller.getIntervalMs() === was) continue;
      poller.setIntervalMs(was);
      sync.triggerPull(name);
    }
    unwatchStatus?.();
    for (const end of watched.values()) end();
    watched.clear();
    own.clear();
    set.clear();
  }

  return { apply, pull, stop };
}
