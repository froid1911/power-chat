/**
 * Who is online, and in which voice room. Someone may have the chat open on
 * several devices: each reports for itself, and together they are one person.
 */

/** Browsers let a tab in the background report once a minute only. */
const PRESENCE_TTL_MS = 75_000;
/** A closing page's last reports may come after it said that it closes. */
const LAST_WORDS_MS = 3_000;

export type Presence = {
  userId: string;
  userName: string;
  avatarColor: string | null;
  voiceChannelId: string | null;
  muted: boolean;
  /** Since when their hand is up in the voice room; null when it isn't. */
  handSince: string | null;
  lastSeen: string;
};
export type Beat = Omit<Presence, "lastSeen" | "handSince"> & {
  windowId: string;
  hand?: boolean;
};

export class PresenceBook {
  /** By server, then person, then window. */
  private readonly servers = new Map<
    string,
    Map<string, Map<string, Presence>>
  >();

  private readonly arrivals = new Map<string, number>();
  private count = 0;
  /** When windows closed, the last few seconds only. */
  private readonly closed = new Map<string, number>();

  /**
   * Notes a window's report; the answer tells whether it still counts: it is
   * the window's last from this chat, or with "" from any, and the window
   * hasn't closed. It would keep someone
   * online, and their phone quiet, for a minute after they left.
   */
  arrived(windowId: string, serverId = "", at = Date.now()): () => boolean {
    if (!windowId) return () => true;
    const key = `${windowId}\n${serverId}`;
    const mine = ++this.count;
    this.arrivals.delete(key);
    this.arrivals.set(key, mine);
    if (this.arrivals.size > 10_000) {
      for (const oldest of this.arrivals.keys()) {
        this.arrivals.delete(oldest);
        break;
      }
    }
    return () =>
      (this.arrivals.get(key) ?? mine) === mine &&
      // One that comes back, by the browser's Back, reports again.
      at - (this.closed.get(windowId) ?? -Infinity) >= LAST_WORDS_MS;
  }

  beat(serverId: string, beat: Beat, at: number): void {
    const { windowId, hand, ...presence } = beat;
    let users = this.servers.get(serverId);
    if (!users) this.servers.set(serverId, (users = new Map()));
    let windows = users.get(beat.userId);
    if (!windows) users.set(beat.userId, (windows = new Map()));
    const before = windows.get(windowId);
    const sameRoom = before?.voiceChannelId === beat.voiceChannelId;
    windows.set(windowId, {
      ...presence,
      // The first report with the hand up counts: that's the order to speak.
      handSince:
        hand && beat.voiceChannelId
          ? ((sameRoom ? before?.handSince : null) ??
            new Date(at).toISOString())
          : null,
      lastSeen: new Date(at).toISOString(),
    });
  }

  leave(serverId: string, userId: string, windowId: string): void {
    const users = this.servers.get(serverId);
    const windows = users?.get(userId);
    windows?.delete(windowId);
    if (windows?.size === 0) users?.delete(userId);
  }

  /** A window closed; its random id is all that is known. */
  end(windowId: string, at = Date.now()): void {
    for (const [id, closedAt] of this.closed) {
      if (at - closedAt < LAST_WORDS_MS) break;
      this.closed.delete(id);
    }
    this.closed.delete(windowId);
    this.closed.set(windowId, at);
    for (const [serverId, users] of this.servers) {
      for (const userId of [...users.keys()]) {
        this.leave(serverId, userId, windowId);
      }
    }
  }

  /** Someone is gone from a chat or conversation at once, as when they are banned. */
  gone(userId: string, serverId: string): void {
    this.servers.get(serverId)?.delete(userId);
  }

  of(serverId: string, userId: string, now: number): Presence | undefined {
    const windows = this.servers.get(serverId)?.get(userId);
    if (!windows) return undefined;
    for (const [id, seen] of windows) {
      if (now - Date.parse(seen.lastSeen) > PRESENCE_TTL_MS) windows.delete(id);
    }
    const newestFirst = [...windows.values()].sort((a, b) =>
      b.lastSeen.localeCompare(a.lastSeen),
    );
    if (newestFirst.length === 0) {
      this.servers.get(serverId)?.delete(userId);
      return undefined;
    }
    // The device in a voice room speaks for the person there.
    const talking = newestFirst.find((p) => p.voiceChannelId !== null);
    return {
      ...newestFirst[0],
      voiceChannelId: talking?.voiceChannelId ?? null,
      muted: (talking ?? newestFirst[0]).muted,
      handSince: talking?.handSince ?? null,
    };
  }

  /** Whether someone has any chat open. */
  anywhere(userId: string, now: number): boolean {
    return [...this.servers.keys()].some((id) => this.of(id, userId, now));
  }

  live(serverId: string, now: number): Presence[] {
    const ids = [...(this.servers.get(serverId)?.keys() ?? [])];
    return ids.flatMap((id) => this.of(serverId, id, now) ?? []);
  }
}
