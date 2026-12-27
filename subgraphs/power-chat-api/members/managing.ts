/** Changing a server: its settings, channels, roles and members. */
import type { Context } from "@powerhousedao/reactor-api";
import { GraphQLError } from "graphql";
import {
  ChatServer,
  chatServerUpgradeManifest,
} from "../../../document-models/chat-server/index.js";
import type { Access } from "../access/access.js";
import type { Callers } from "../access/callers.js";
import type { ChannelGrants } from "../access/channel-grants.js";
import type { Bots } from "../bots/index.js";
import { withLock } from "../core/cache.js";
import { notAChatServer, outcomesOf, rejection } from "../core/documents.js";
import { serverUpdated } from "../core/events.js";
import type { Clients } from "../core/types.js";
import { administrators } from "../moderation.js";
import type { Servers } from "../places/servers.js";
import type { VoiceRooms } from "../rooms/voice-rooms.js";
import {
  CHANNEL_ACCESS_TYPES,
  checkedAction,
  type ManageAction,
  MEMBERSHIP_TYPES,
  parseManageActions,
} from "./manage-rules.js";
import type { Names } from "./names.js";
import { nameFromRenown } from "./naming.js";

/** What {@link Managing} needs of the rest of the chat. */
export type ManagingDeps = {
  readonly callers: Pick<Callers, "actor" | "checksIdentity">;
  readonly servers: Pick<Servers, "loadServer" | "upgradeServer">;
  readonly grants: Pick<ChannelGrants, "mirrorChannel">;
  readonly access: Pick<
    Access,
    "assertCanUseServer" | "assertVouchedFor" | "requireMember"
  >;
  readonly names: Pick<Names, "book">;
  readonly voice: Pick<VoiceRooms, "checkVoice">;
  readonly bots: () => Pick<Bots, "memberGone">;
};

/** Takes changes to a server, once they are checked. */
export class Managing {
  constructor(private readonly deps: ManagingDeps) {}

  /** Changes a server's settings, channels, roles and members. */
  async manage(
    request: Context,
    args: { serverId: string; actorId: string; actions: string },
  ) {
    await this.deps.access.assertCanUseServer(
      args.serverId,
      request,
      this.deps.callers.actor(request, args.actorId),
    );
    const actor = this.deps.callers.actor(request, args.actorId);
    const state = await this.deps.access.requireMember(
      request.clients.read,
      args.serverId,
      actor,
    );
    const parsed = parseManageActions(args.actions);
    this.deps.access.assertVouchedFor(request, state);
    const restyled = parsed
      .filter(({ type }) => type === "UPDATE_MEMBER")
      .map(({ input }) => String(input.id));
    if (restyled.length > 0 && this.deps.callers.checksIdentity()) {
      const known = await this.deps.names.book.known(restyled);
      if ([...known.values()].some((p) => p.name)) throw nameFromRenown();
    }
    await this.applyManage(request.clients, args.serverId, actor, parsed);
    return true;
  }

  /**
   * Applies Chat Server actions for a member: all of them, or none. Each is
   * checked against the server as the ones before it leave it, by running
   * them through the model first. The reactor would go on after a refused
   * one, and what follows was only allowed together with it. One change at a
   * time for each server, or two could each rely on what the other undoes.
   */
  applyManage(
    clients: Clients,
    serverId: string,
    actor: string,
    parsed: ManageAction[],
  ): Promise<void> {
    return withLock(`server:${serverId}`, () =>
      this.applyManageLocked(clients, serverId, actor, parsed),
    );
  }

  async applyManageLocked(
    { read, write }: Clients,
    serverId: string,
    actor: string,
    parsed: ManageAction[],
  ): Promise<void> {
    let { version, document } = await this.deps.servers.loadServer(
      read,
      serverId,
    );
    if (version < chatServerUpgradeManifest.latestVersion) {
      await this.deps.servers.upgradeServer(write, serverId, version);
      ({ document } = await this.deps.servers.loadServer(read, serverId));
    }
    if (!document) throw notAChatServer();
    const hadAdmin = administrators(document.state.global).length > 0;
    const built: Parameters<typeof write.execute>[2] = [];
    for (const { type, input } of parsed) {
      const action = checkedAction(document.state.global, actor, type, input);
      document = ChatServer.reducer(document, action);
      const error = document.operations.global.at(-1)?.error;
      if (error) throw new GraphQLError(error);
      built.push(action);
    }
    if (hadAdmin && administrators(document.state.global).length === 0) {
      throw new GraphQLError(
        "Someone has to stay an administrator. Make another member one first.",
        { extensions: { code: "LAST_ADMIN" } },
      );
    }
    const handle = await write.execute(serverId, "main", built);
    const { job } = await handle.readable;
    const failed = outcomesOf(job).find((o) => o.kind !== "applied");
    // Who may see which private channel may have changed: mirror it
    // onto those channels' bucket documents. Also when an action failed after
    // all: the others count.
    const touched = new Set<string>();
    let everyone = false;
    for (const { type, input } of parsed) {
      if (CHANNEL_ACCESS_TYPES.has(type)) touched.add(String(input.channelId));
      if (MEMBERSHIP_TYPES.has(type)) everyone = true;
    }
    if (everyone) {
      const { state: after } = await this.deps.servers.loadServer(
        read,
        serverId,
      );
      for (const channel of after.channels) {
        if (channel.private) touched.add(channel.id);
      }
    }
    for (const channelId of touched) {
      await this.deps.grants.mirrorChannel(read, serverId, channelId, actor);
    }
    serverUpdated(serverId);
    for (const { type, input } of parsed) {
      if (type !== "REMOVE_MEMBER") continue;
      await this.deps
        .bots()
        .memberGone(serverId, String(input.id))
        .catch((error: Error) =>
          console.warn(
            `[power-chat] couldn't end what a bot does: ${error.message}`,
          ),
        );
    }
    // Someone in a call may have lost their place there.
    void this.deps.voice.checkVoice();
    if (failed) throw rejection(failed);
  }
}
