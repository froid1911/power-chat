/** What somebody hasn't read yet, and how far they have read. */
import type { Context } from "@powerhousedao/reactor-api";
import type { Access } from "../access/access.js";
import type { Callers } from "../access/callers.js";
import { publish } from "../bus.js";
import type { Tables } from "../core/tables.js";
import { now } from "../core/time.js";
import type { Reads } from "../core/types.js";
import type { Names } from "../members/names.js";
import { mentionsAll } from "../permissions.js";
import { mutesOf } from "../push-store.js";
import { markRead, unreadFor } from "../reads.js";

/** What {@link Unread} needs of the rest of the chat. */
export type UnreadDeps = {
  readonly tables: Pick<Tables, "catchingUp" | "index" | "pushes" | "reads">;
  readonly callers: Pick<Callers, "actor">;
  readonly access: Pick<
    Access,
    "assertCanReadChannel" | "assertCanUseServer" | "viewOf"
  >;
  readonly names: Pick<Names, "withFormerNames">;
};

/** Counts what is unread. */
export class Unread {
  constructor(private readonly deps: UnreadDeps) {}

  /** What waits for the viewer in each channel they may read. */
  async unreadOf(read: Reads, serverId: string, viewer: string) {
    if (!viewer) {
      return {
        serverId,
        channels: [],
        unread: 0,
        mentions: 0,
        level: "MENTIONS",
      };
    }
    const { state, visible } = await this.deps.access.viewOf(
      read,
      serverId,
      viewer,
    );
    const channelIds = state.channels
      .filter((channel) => channel.kind !== "VOICE" && visible.has(channel.id))
      .map((channel) => channel.id);
    const people = await this.deps.names.withFormerNames(serverId, state);
    const unlisted = await this.deps.tables.catchingUp.unlisted();
    const [counts, mutes] = await Promise.all([
      unreadFor(this.deps.tables.index(), await this.deps.tables.reads(), {
        serverId,
        userId: viewer,
        who: {
          name: people.find((m) => m.id === viewer)?.name ?? "",
          former: people.find((m) => m.id === viewer)?.former,
          others: people.filter((m) => m.id !== viewer).map((m) => m.name),
        },
        mentionsAll: mentionsAll(state),
        channelIds,
        now: now(),
        unlisted,
      }),
      mutesOf(await this.deps.tables.pushes(), viewer, serverId, now()),
    ]);
    const channels = counts.map((c) => ({
      ...c,
      muted: mutes.server !== null || c.channelId in mutes.channels,
    }));
    return {
      serverId,
      channels,
      unread: channels.reduce((sum, c) => sum + (c.muted ? 0 : c.unread), 0),
      mentions: channels.reduce((sum, c) => sum + c.mentions, 0),
      level: mutes.level,
    };
  }

  /** Notes how far the caller has read. */
  async markSeen(
    request: Context,
    args: {
      serverId: string;
      channelId: string;
      at?: string | null | undefined;
      viewerId?: string | null | undefined;
    },
  ) {
    // Taken first: on a busy server the checks take seconds, and what is
    // written meanwhile was on nobody's screen.
    const until = now();
    await this.deps.access.assertCanUseServer(
      args.serverId,
      request,
      this.deps.callers.actor(request, args.viewerId ?? ""),
      "ANY",
    );
    const viewer = this.deps.callers.actor(request, args.viewerId ?? "");
    if (!viewer) return false;
    await this.deps.access.assertCanReadChannel(
      request.clients.read,
      args.serverId,
      args.channelId,
      viewer,
    );
    // A clock that is ahead must not mark as read what isn't written yet.
    const said = args.at && args.at.length <= 32 ? Date.parse(args.at) : NaN;
    const at = said <= Date.parse(until) ? new Date(said).toISOString() : until;
    await markRead(await this.deps.tables.reads(), {
      serverId: args.serverId,
      channelId: args.channelId,
      userId: viewer,
      at,
    });
    const { serverId, channelId } = args;
    publish({ kind: "READ", serverId, channelId, at, only: viewer });
    return true;
  }
}
