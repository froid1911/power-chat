/**
 * What the open apps are told as it happens: which events a reader gets, and
 * what each event says to them.
 */
import type { Subgraph } from "@powerhousedao/reactor-api";
import type { Access } from "../access/access.js";
import { RENOWN_ADDRESS } from "../access/addresses.js";
import type { Bots } from "../bots/index.js";
import type { ChatEvent } from "../bus.js";
import type { LoadedServer } from "../core/types.js";
import type { Lockouts } from "../lockout.js";
import { visibleChannelIds } from "../permissions.js";
import type { Servers } from "../places/servers.js";

/** What {@link LiveEvents} needs of the rest of the chat. */
export type LiveEventsDeps = {
  readonly clientsOf: Subgraph["clientsOf"];
  readonly servers: Pick<Servers, "glance" | "isConversation">;
  readonly access: Pick<Access, "barred" | "viewOf">;
  readonly lockouts: Pick<Lockouts, "shutOut">;
  readonly bots: () => Pick<Bots, "changes">;
};

/** Lets events through to those who may know of them. */
export class LiveEvents {
  constructor(private readonly deps: LiveEventsDeps) {}

  /** Lets through what happens in the viewer's conversations, and only that. */
  ownEvents(viewer: string): (event: ChatEvent) => Promise<ChatEvent | null> {
    const read = this.deps.clientsOf(undefined).read;
    return async ({ also, only, ...event }) => {
      if (only !== undefined) return only === viewer ? event : null;
      try {
        if (!(await this.deps.servers.isConversation(read, event.serverId)))
          return null;
        const { conversation } = await this.deps.servers.glance(event.serverId);
        const isIn = conversation?.participants.some((p) => p.id === viewer);
        if (!isIn && !also?.includes(viewer)) return null;
        // Banned since the line opened: nothing more of this conversation.
        const out = await this.deps.lockouts.shutOut(viewer, event.serverId);
        return out ? null : await this.withChange(event, viewer);
      } catch {
        return null;
      }
    };
  }

  /**
   * Decides, per subscriber, which live events they may see: none from a
   * channel they can't see, and no voice seat in one. Goes by the server as
   * it was a few seconds ago at most, and after its last change. Fails
   * closed: when the server can't be read, they get nothing.
   */
  eventFilter(
    serverId: string,
    viewer: string,
  ): (event: ChatEvent) => Promise<ChatEvent | null> {
    const address = RENOWN_ADDRESS.test(viewer) ? viewer : undefined;
    let last: { server: LoadedServer; visible: Set<string> | null } | undefined;
    /** Null when they may see nothing at all. */
    const visibleNow = async (): Promise<Set<string> | null> => {
      const server = await this.deps.servers.glance(serverId);
      if (last?.server !== server) {
        // They may have lost the drive, or left, since they opened the stream.
        const barred = await this.deps.access.barred(
          serverId,
          address,
          viewer,
          server,
        );
        last = {
          server,
          visible: barred ? null : visibleChannelIds(server.state, viewer),
        };
      }
      return last.visible;
    };
    return async (event) => {
      // Theirs come with their own events, whichever server they look at.
      if (event.only !== undefined) return null;
      if (event.kind === "SERVER_UPDATED") return event;
      // Nothing when it can't be told what they may see.
      const visible = await visibleNow().catch(() => null);
      if (!visible) return null;
      if (event.channelId && !visible.has(event.channelId)) return null;
      const user = event.user as { voiceChannelId?: string | null } | undefined;
      if (user?.voiceChannelId && !visible.has(user.voiceChannelId)) {
        return {
          ...event,
          user: { ...user, voiceChannelId: null, handSince: null },
        };
      }
      return this.withChange(event, viewer);
    };
  }

  /** A BOT_CHANGE as one viewer may see it. */
  private async withChange(
    event: ChatEvent,
    viewer: string,
  ): Promise<ChatEvent> {
    const { changeId, serverId } = event;
    if (!changeId) return event;
    const read = this.deps.clientsOf(undefined).read;
    const botChange = await this.deps.access
      .viewOf(read, serverId, viewer)
      .then(({ state }) =>
        this.deps
          .bots()
          .changes.one({ serverId, state, actor: viewer }, changeId),
      )
      // They can still ask for it.
      .catch(() => null);
    return { ...event, botChange };
  }
}

/**
 * Wraps each bus event as `{ <subscription>: event }`, as GraphQL expects.
 * `return` reaches the bus at once, even before the first event, so a client
 * that leaves early never leaves a listener behind.
 */
export function wrapEvents<Field extends string>(
  field: Field,
  events: AsyncIterableIterator<ChatEvent>,
  filter: (event: ChatEvent) => Promise<ChatEvent | null>,
) {
  type Wrapped = Record<Field, never>;
  const iterator = {
    async next(): Promise<IteratorResult<Wrapped>> {
      for (;;) {
        const result = await events.next();
        if (result.done) return { value: undefined, done: true };
        const event = await filter(result.value);
        if (event) return { value: { [field]: event } as Wrapped, done: false };
      }
    },
    async return(): Promise<IteratorResult<Wrapped>> {
      await events.return?.();
      return { value: undefined, done: true };
    },
    [Symbol.asyncIterator]() {
      return iterator;
    },
  };
  return iterator;
}
