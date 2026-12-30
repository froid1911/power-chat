/** Who may set up bots, and who may have them do something. */
import { type Context, ForbiddenError } from "@powerhousedao/reactor-api";
import { GraphQLError } from "graphql";
import type { ChangesBy } from "../bots/changes.js";
import type { By } from "../bots/index.js";
import { type JobsBy, noJob } from "../bots/jobs.js";
import type { BotHost } from "../hosting/bot-host.js";
import {
  canPostIn,
  isMember,
  type ServerState,
  visibleChannelIds,
} from "../permissions.js";
import type { Servers } from "../places/servers.js";
import type { Access } from "./access.js";
import type { Callers } from "./callers.js";

/** What {@link BotCallers} needs of the rest of the chat. */
export type BotCallersDeps = {
  readonly callers: Pick<Callers, "actor">;
  readonly servers: Pick<Servers, "loadServer">;
  readonly access: Pick<
    Access,
    | "assertCanUseServer"
    | "assertNotBlocked"
    | "assertVouchedFor"
    | "moderator"
    | "viewOf"
  >;
  readonly botHost: Pick<BotHost, "bots">;
};

/** Lets callers through to the bots, or says why not. */
export class BotCallers {
  constructor(private readonly deps: BotCallersDeps) {}

  /** The caller of a call that only a chat's administrators may make. */
  async botKeeper(
    request: Context,
    { serverId, userId }: { serverId: string; userId: string },
  ): Promise<By> {
    const { state, actor } = await this.deps.access.moderator(
      request,
      serverId,
      userId,
      "ADMINISTRATOR",
    );
    return { serverId, state, actor };
  }

  /** Who does something with a standing job, in the place that it belongs to. */
  async jobsCaller(
    request: Context,
    { id, userId }: { id: string; userId: string },
  ): Promise<JobsBy> {
    // Their sign-in may be back in a moment: until then, no job is gone.
    if (!this.deps.callers.actor(request, userId)) {
      throw new GraphQLError("Sign in with Renown to do this.", {
        extensions: { code: "SIGN_IN_REQUIRED" },
      });
    }
    const serverId = await this.deps.botHost.bots.jobs.placeOf(id);
    if (serverId === null) throw noJob();
    const by = await this.placeCaller(request, serverId, userId).catch(
      (error: unknown) => {
        if (error instanceof ForbiddenError) return null;
        throw error;
      },
    );
    // One in a conversation of others is told like one that doesn't exist.
    if (!by) throw noJob();
    const vouch = (chat: ServerState) =>
      this.deps.access.assertVouchedFor(request, chat);
    return { ...by, vouch };
  }

  /** The caller in a chat or a conversation; null if they aren't in it. */
  private async placeCaller(
    request: Context,
    serverId: string,
    userId: string,
  ): Promise<ChangesBy | null> {
    const actor = this.deps.callers.actor(request, userId);
    await this.deps.access.assertCanUseServer(serverId, request, actor, "ANY");
    const { state } = await this.deps.access.viewOf(
      request.clients.read,
      serverId,
      actor,
    );
    return isMember(state, actor) ? { serverId, state, actor } : null;
  }

  /** The same for a change that a bot proposed; null for whoever can't see it. */
  async changesCaller(
    request: Context,
    { id, userId }: { id: string; userId: string },
  ): Promise<ChangesBy | null> {
    const serverId = await this.deps.botHost.bots.changes.placeOf(id);
    if (serverId === null) return null;
    try {
      const by = await this.placeCaller(request, serverId, userId);
      return by && { ...by, appKey: request.user?.appKey };
    } catch (error) {
      // A card can be linked anywhere: elsewhere it says nothing.
      if (error instanceof GraphQLError) return null;
      throw error;
    }
  }

  /** A bot's task, for whoever can read where it is. Null for all others. */
  async taskFor(request: Context, taskId: string, claimed: string) {
    const task = await this.deps.botHost.bots.taskRow(taskId);
    if (!task) return null;
    const { place_id: placeId, channel_id: channelId } = task;
    const { read } = request.clients;
    const viewer = this.deps.callers.actor(request, claimed);
    try {
      await this.deps.access.assertCanUseServer(
        placeId,
        request,
        viewer,
        "ANY",
      );
      const { state, conversation } = await this.deps.servers.loadServer(
        read,
        placeId,
      );
      const isTheirs =
        isMember(state, viewer) &&
        visibleChannelIds(state, viewer).has(channelId);
      return isTheirs ? { task, state, conversation, viewer } : null;
    } catch (error) {
      // Not even that it is there.
      const isRefusal =
        error instanceof GraphQLError || error instanceof ForbiddenError;
      if (isRefusal) return null;
      throw error;
    }
  }

  /** The same for whoever can write there, too. */
  async writerFor(request: Context, taskId: string, claimed: string) {
    const at = await this.taskFor(request, taskId, claimed);
    if (!at) {
      throw new GraphQLError("This task isn't there any more.", {
        extensions: { code: "TASK_NOT_FOUND" },
      });
    }
    const { state, viewer, conversation, task } = at;
    if (!canPostIn(state, viewer, task.channel_id)) {
      throw new ForbiddenError("to write in this channel");
    }
    await this.deps.access.assertNotBlocked(conversation, viewer);
    const name = state.members.find(({ id }) => id === viewer)?.name ?? "";
    return { ...at, person: { id: viewer, name } };
  }
}
