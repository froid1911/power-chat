/** Changing a server: its settings, channels, roles and members. */
import { ForbiddenError, type Context } from "@powerhousedao/reactor-api";
import { GraphQLError } from "graphql";
import {
  ChatServer,
  chatServerUpgradeManifest,
} from "../../../document-models/chat-server/index.js";
import type { Access } from "../access/access.js";
import type { Callers } from "../access/callers.js";
import type { ChannelGrants } from "../access/channel-grants.js";
import type { Bots } from "../bots/index.js";
import { picturesFor, saveChannelPicture } from "../channel-pictures.js";
import { withLock } from "../core/cache.js";
import { notAChatServer, outcomesOf, rejection } from "../core/documents.js";
import { changed, serverUpdated } from "../core/events.js";
import type { Tables } from "../core/tables.js";
import { now } from "../core/time.js";
import type { Clients } from "../core/types.js";
import { administrators } from "../moderation.js";
import { channelLevel } from "../permissions.js";
import type { Servers } from "../places/servers.js";
import { rememberName } from "../profile-store.js";
import type { VoiceRooms } from "../rooms/voice-rooms.js";
import type { Talks } from "../talks/talks.js";
import { checkedPicture } from "../webhook-input.js";
import {
  channelsTouched,
  checkedAction,
  type ManageAction,
  parseManageActions,
} from "./manage-rules.js";
import type { Names } from "./names.js";
import { nameFromRenown } from "./naming.js";

/** What {@link Managing} needs of the rest of the chat. */
export type ManagingDeps = {
  readonly tables: Pick<Tables, "channelPictures" | "profiles">;
  readonly callers: Pick<Callers, "actor" | "checksIdentity" | "vouched">;
  readonly servers: Pick<Servers, "loadServer" | "upgradeServer">;
  readonly grants: Pick<ChannelGrants, "followChange" | "noteChange">;
  readonly access: Pick<
    Access,
    "viewOf" | "assertCanUseServer" | "assertVouchedFor" | "requireMember"
  >;
  readonly names: Pick<Names, "book">;
  readonly voice: Pick<VoiceRooms, "checkVoice">;
  readonly bots: () => Pick<Bots, "memberGone">;
  readonly talks: () => Pick<Talks, "renameInConversations">;
};

/** Takes changes to a server, once they are checked. */
export class Managing {
  constructor(private readonly deps: ManagingDeps) {}

  async pictures(request: Context, serverId: string, viewerId: string) {
    const viewer = this.deps.callers.actor(request, viewerId);
    await this.deps.access.assertCanUseServer(serverId, request, viewer);
    const { visible } = await this.deps.access.viewOf(
      request.clients.read,
      serverId,
      viewer,
    );
    return picturesFor(
      await this.deps.tables.channelPictures(),
      serverId,
      visible,
    );
  }

  async setChannelPicture(
    request: Context,
    {
      serverId,
      actorId,
      channelId,
      picture,
    }: {
      serverId: string;
      actorId: string;
      channelId: string;
      picture?: string | null;
    },
  ) {
    const actor = this.deps.callers.actor(request, actorId);
    await this.deps.access.assertCanUseServer(serverId, request, actor);
    return withLock(`server:${serverId}`, async () => {
      const state = await this.deps.access.requireMember(
        request.clients.read,
        serverId,
        actor,
      );
      this.deps.access.assertVouchedFor(request, state);
      const channel = state.channels.find((c) => c.id === channelId);
      if (channelLevel(state, actor, channel) !== "ADMIN")
        throw new ForbiddenError("to manage this channel");
      const checked = checkedPicture(picture);
      await saveChannelPicture(
        await this.deps.tables.channelPictures(),
        serverId,
        channelId,
        checked,
      );
      changed({ kind: "CHANNEL_PICTURE", serverId, channelId, at: now() });
      return true;
    });
  }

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
    const renamed = await this.applyManage(
      request.clients,
      args.serverId,
      actor,
      parsed,
      this.deps.callers.vouched(request),
    );
    // Conversations aren't this chat's: only they themselves rename them there.
    if (renamed.includes(actor)) {
      await this.deps
        .talks()
        .renameInConversations(request.clients, args.serverId, actor);
    }
    return true;
  }

  /**
   * Applies Chat Server actions for a member: all of them, or none. Each is
   * checked against the server as the ones before it leave it, by running
   * them through the model first. The reactor would go on after a refused
   * one, and what follows was only allowed together with it. One change at a
   * time for each server, or two could each rely on what the other undoes.
   * Says who has another name now.
   */
  applyManage(
    clients: Clients,
    serverId: string,
    actor: string,
    parsed: ManageAction[],
    remembersNames = false,
  ): Promise<string[]> {
    return withLock(`server:${serverId}`, () =>
      this.applyManageLocked(clients, serverId, actor, parsed, remembersNames),
    );
  }

  async applyManageLocked(
    { read, write }: Clients,
    serverId: string,
    actor: string,
    parsed: ManageAction[],
    remembersNames = false,
  ): Promise<string[]> {
    let { version, document } = await this.deps.servers.loadServer(
      read,
      serverId,
    );
    if (version < chatServerUpgradeManifest.latestVersion) {
      await this.deps.servers.upgradeServer(write, serverId, version);
      ({ document } = await this.deps.servers.loadServer(read, serverId));
    }
    if (!document) throw notAChatServer();
    const before = document.state.global.members;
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
    await this.deps.grants.noteChange(
      serverId,
      channelsTouched(parsed, document.state.global),
    );
    const handle = await write.execute(serverId, "main", built);
    const { job } = await handle.readable;
    const outcomes = outcomesOf(job);
    for (const [i, action] of parsed.entries()) {
      if (action.type !== "REMOVE_CHANNEL" || outcomes[i]?.kind !== "applied")
        continue;
      // Reads already exclude deleted channels. Cleanup mustn't prevent grant changes.
      try {
        await saveChannelPicture(
          await this.deps.tables.channelPictures(),
          serverId,
          String(action.input.id),
          null,
        );
      } catch (error) {
        console.warn("[power-chat] couldn't remove a channel picture", error);
      }
    }
    const failed = outcomes.find((o) => o.kind !== "applied");
    // Who may see which private channel may have changed: mirror it
    // onto those channels' bucket documents. Also when an action failed after
    // all: the others count.
    const touched = channelsTouched(parsed, document.state.global);
    await this.deps.grants.followChange(read, serverId, touched, actor);
    const { members } = document.state.global;
    const renamed = failed
      ? []
      : before.filter(({ id, name }) =>
          members.some((member) => member.id === id && member.name !== name),
        );
    if (remembersNames) {
      // Before open apps are told: they ask for the names of before then.
      await this.rememberNames(serverId, renamed).catch((error: Error) =>
        console.warn(`[power-chat] couldn't remember a name: ${error.message}`),
      );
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
    return renamed.map(({ id }) => id);
  }

  private async rememberNames(
    serverId: string,
    members: ReadonlyArray<{ id: string; name: string }>,
  ): Promise<void> {
    if (members.length === 0) return;
    const db = await this.deps.tables.profiles();
    for (const { id, name } of members) {
      await rememberName(db, serverId, id, name, Date.now());
    }
  }
}
