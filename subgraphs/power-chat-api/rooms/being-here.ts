/**
 * Who is online, in which voice room and writing what: the app reports it
 * every few seconds, and nothing of it is stored.
 */
import type { Context, Subgraph } from "@powerhousedao/reactor-api";
import type { Access } from "../access/access.js";
import type { Callers } from "../access/callers.js";
import { publish } from "../bus.js";
import { callChannelOf } from "../conversations.js";
import {
  activeWindows,
  chimingDevices,
  deviceKey,
  livePresence,
  online,
  openWindows,
  placeKey,
} from "../core/cache.js";
import { once } from "../core/documents.js";
import { now } from "../core/time.js";
import type { Reads } from "../core/types.js";
import type { Names } from "../members/names.js";
import { canPostIn } from "../permissions.js";
import type { Servers } from "../places/servers.js";
import type { Presence } from "../presence.js";
import { voiceRight } from "../voice.js";
import type { Ringing } from "./ringing.js";

/** What {@link BeingHere} needs of the rest of the chat. */
export type BeingHereDeps = {
  readonly authorizationService: Subgraph["authorizationService"];
  readonly callers: Pick<Callers, "actor">;
  readonly servers: Pick<Servers, "glance" | "loadServer">;
  readonly access: Pick<
    Access,
    "assertCanUseServer" | "assertNotBlocked" | "viewOf"
  >;
  readonly names: Pick<Names, "shownAs">;
  readonly ringing: Pick<Ringing, "calls">;
};

/** Notes who is here, and tells the others. */
export class BeingHere {
  constructor(private readonly deps: BeingHereDeps) {}

  /** Who is online, without the private voice channels the viewer can't see. */
  async presenceFor(
    read: Reads,
    serverId: string,
    viewer: string,
  ): Promise<Presence[]> {
    const people = livePresence(serverId);
    if (!people.some((person) => person.voiceChannelId)) return people;
    const { visible } = await this.deps.access.viewOf(read, serverId, viewer);
    return people.map((person) =>
      person.voiceChannelId && !visible.has(person.voiceChannelId)
        ? { ...person, voiceChannelId: null, handSince: null }
        : person,
    );
  }

  /** Notes that the caller is here, and where; the others are told of a change. */
  async heartbeat(
    request: Context,
    args: {
      serverId: string;
      userId: string;
      userName: string;
      avatarColor?: string | null | undefined;
      voiceChannelId?: string | null | undefined;
      muted?: boolean | null | undefined;
      hand?: boolean | null | undefined;
      leaving?: boolean | null | undefined;
      windowId?: string | null | undefined;
      active?: boolean | null | undefined;
      chimes?: string | null | undefined;
    },
  ) {
    const read = once(request.clients.read);
    // Checks take their time: a report overtaken by a later one of the
    // same window, such as that it left, no longer counts. One from the next
    // chat leaves it standing here, but not for what is in view in all chats.
    const windowId = args.windowId?.slice(0, 64) ?? "";
    const latest = online().arrived(windowId, args.serverId.slice(0, 64));
    const latestAnywhere = online().arrived(windowId);
    await this.deps.access.assertCanUseServer(
      args.serverId,
      request,
      this.deps.callers.actor(request, args.userId),
      "ANY",
    );
    const people = online();
    const userId = this.deps.callers.actor(request, args.userId);
    if (latest() && args.windowId && args.windowId.length <= 64 && userId) {
      const active = !!args.active && !args.leaving;
      // In this server's chat, and so with their conversations in view.
      const places = latestAnywhere() ? [args.serverId, ""] : [args.serverId];
      for (const place of places) {
        activeWindows().note(
          placeKey(userId, place),
          args.windowId,
          active,
          Date.now(),
        );
        openWindows().note(
          placeKey(userId, place),
          args.windowId,
          !args.leaving,
          Date.now(),
        );
      }
      if (active) {
        const { serverId } = args;
        publish({ kind: "IN_USE", serverId, at: now(), only: userId });
      }
      if (latestAnywhere()) {
        // Sound turned off, or the window is going: forget it first.
        chimingDevices().end(args.windowId);
        if (args.chimes && args.chimes.length <= 1024 && !args.leaving) {
          // For this server's channels, and for conversations.
          for (const place of places) {
            chimingDevices().note(
              deviceKey(userId, place, args.chimes),
              args.windowId,
              true,
              Date.now(),
            );
          }
        }
      }
    }
    // Nobody shows up in a voice room they may not enter.
    const inVoice =
      args.voiceChannelId && !args.leaving
        ? await this.mayShowInVoice(
            request,
            args.serverId,
            args.voiceChannelId,
            userId,
            read,
          )
        : false;
    const shown = args.leaving
      ? null
      : await this.deps.names.shownAs(
          request,
          args.serverId,
          userId,
          {
            name: args.userName,
            color: args.avatarColor,
          },
          read,
        );
    const before = people.of(args.serverId, userId, Date.now());
    if (!latest()) {
      return this.presenceFor(read, args.serverId, userId);
    }
    if (args.leaving) {
      people.leave(args.serverId, userId, windowId);
    } else {
      const beat = {
        userId,
        userName: shown?.name ?? args.userName,
        avatarColor: shown?.color ?? null,
        voiceChannelId: inVoice ? (args.voiceChannelId ?? null) : null,
        muted: args.muted ?? false,
        hand: args.hand ?? false,
        windowId,
      };
      people.beat(args.serverId, beat, Date.now());
    }
    const inCall =
      inVoice && args.voiceChannelId === callChannelOf(args.serverId);
    if (inCall || args.leaving) {
      this.deps.ringing.calls.reported(
        args.serverId,
        userId,
        windowId,
        inCall
          ? (await this.deps.servers.glance(args.serverId)).conversation
              ?.kind === "DIRECT"
          : undefined,
      );
    }
    const after = people.of(args.serverId, userId, Date.now());
    const list = () => this.presenceFor(read, args.serverId, userId);
    if (!before && !after) return list();
    if (
      !before ||
      !after ||
      before.voiceChannelId !== after.voiceChannelId ||
      before.muted !== after.muted ||
      before.handSince !== after.handSince ||
      before.userName !== after.userName
    ) {
      publish({
        kind: "PRESENCE",
        serverId: args.serverId,
        user: after ?? { ...before, voiceChannelId: null, lastSeen: "" },
        at: now(),
      });
    }
    return list();
  }

  /** Tells the others that the caller is writing. */
  async typing(
    request: Context,
    args: {
      serverId: string;
      channelId: string;
      userId: string;
      userName: string;
    },
  ) {
    const read = once(request.clients.read);
    await this.deps.access.assertCanUseServer(
      args.serverId,
      request,
      this.deps.callers.actor(request, args.userId),
      "ANY",
    );
    const { state, conversation } = await this.deps.servers.loadServer(
      read,
      args.serverId,
    );
    if (
      !canPostIn(
        state,
        this.deps.callers.actor(request, args.userId),
        args.channelId,
      )
    ) {
      return false;
    }
    const blocked = await this.deps.access
      .assertNotBlocked(
        conversation,
        this.deps.callers.actor(request, args.userId),
      )
      .then(
        () => false,
        () => true,
      );
    if (blocked) return false;
    const shown = await this.deps.names.shownAs(
      request,
      args.serverId,
      this.deps.callers.actor(request, args.userId),
      { name: args.userName },
      read,
    );
    publish({
      kind: "TYPING",
      serverId: args.serverId,
      channelId: args.channelId,
      user: {
        userId: this.deps.callers.actor(request, args.userId),
        userName: shown.name,
        avatarColor: null,
        voiceChannelId: null,
        muted: false,
        lastSeen: now(),
      },
      at: now(),
    });
    return true;
  }

  /** Whether someone may be shown in a voice channel; not a guest who can't join. */
  async mayShowInVoice(
    request: Context,
    serverId: string,
    channelId: string,
    userId: string,
    read: Reads,
  ): Promise<boolean> {
    const checksIdentity =
      this.deps.authorizationService.config.policy !== "OPEN";
    if (checksIdentity && !request.user?.address) return false;
    const { state } = await this.deps.servers.loadServer(read, serverId);
    return voiceRight(state, userId, channelId) !== "NONE";
  }
}
