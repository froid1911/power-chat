/**
 * Who may do what: use a server, read a channel, run a server, write to
 * someone. Almost every call asks here first.
 */
import {
  type Context,
  ForbiddenError,
  type Subgraph,
} from "@powerhousedao/reactor-api";
import { GraphQLError } from "graphql";
import { blocksOf, type ConversationState } from "../conversations.js";
import { notAChatServer } from "../core/documents.js";
import type { Tables } from "../core/tables.js";
import type { LoadedServer, MessageDto, Reads } from "../core/types.js";
import { banned, type Lockouts } from "../lockout.js";
import {
  type Door,
  guestsManage,
  type Refusal,
  refusalFor,
} from "../moderation.js";
import {
  can,
  isMember,
  type Permission,
  type ServerState,
  visibleChannelIds,
} from "../permissions.js";
import type { Servers } from "../places/servers.js";
import { RENOWN_ADDRESS } from "./addresses.js";
import type { Callers } from "./callers.js";

/** What {@link Access} needs of the rest of the chat. */
export type AccessDeps = {
  readonly clientsOf: Subgraph["clientsOf"];
  readonly assertCanRead: Subgraph["assertCanRead"];
  readonly authorizationService: Subgraph["authorizationService"];
  readonly tables: Pick<Tables, "personal">;
  readonly callers: Pick<Callers, "actor" | "actorFor" | "checksIdentity">;
  readonly servers: Pick<
    Servers,
    "isConversation" | "loadServer" | "serverDriveId"
  >;
  readonly door: Pick<Door, "rules">;
  readonly lockouts: Pick<Lockouts, "shutOut" | "shutOutWith">;
  /** Someone was let into a server: a ban that is over may have left traces. */
  readonly cameIn: (userId: string, serverId: string) => Promise<void>;
};

/** Lets callers through, or says why not. */
export class Access {
  constructor(private readonly deps: AccessDeps) {}

  /**
   * Lets a request through to a chat server its caller may use. A call that
   * also works on a conversation says "ANY"; the others refuse one, so that
   * a new call can't open conversations by an oversight.
   */
  async assertCanUseServer(
    serverId: string,
    request: Context,
    /** The id a guest says they have. */
    claimed?: string,
    takes: "SERVER" | "ANY" = "SERVER",
  ): Promise<void> {
    if (
      await this.deps.servers.isConversation(request.clients.read, serverId)
    ) {
      const why = await this.barred(serverId, request.user?.address, claimed);
      if (why === "BANNED") throw banned();
      if (why) throw new ForbiddenError("to use this conversation");
      if (takes !== "ANY") throw notAChatServer();
      return;
    }
    const driveId = await this.deps.servers
      .serverDriveId(request.clients.read, serverId)
      .catch(() => undefined);
    await this.deps.assertCanRead(driveId ?? serverId, request);
    const refusal = await this.refusal(
      serverId,
      request.user?.address,
      claimed,
    );
    if (refusal) {
      throw new GraphQLError(
        refusal === "BANNED"
          ? "You're banned from this chat."
          : "This chat is for signed-in people only.",
        { extensions: { code: refusal } },
      );
    }
    if (driveId)
      await this.deps.cameIn(
        this.deps.callers.actor(request, claimed ?? ""),
        serverId,
      );
  }

  /**
   * Why someone may not use a chat server or a conversation, or null. A
   * server is for whoever can read its drive and isn't kept out; Power Chat's
   * roles decide the rest. A conversation is for the people in it alone, by
   * their sign-in: a drive, a role or a guest's word opens none. Nor is one
   * open to whom a ban shuts out of it (see lockout.ts).
   */
  async barred(
    serverId: string,
    address: string | undefined,
    claimed?: string,
    /** Where it was read already. */
    loaded?: LoadedServer,
  ): Promise<Refusal | "FORBIDDEN" | null> {
    const read = this.deps.clientsOf(undefined).read;
    if (await this.deps.servers.isConversation(read, serverId)) {
      const { state } =
        loaded ?? (await this.deps.servers.loadServer(read, serverId));
      const person = this.deps.callers.checksIdentity()
        ? address
        : (address ?? claimed);
      if (!person || !isMember(state, person.toLowerCase())) return "FORBIDDEN";
      const out = await this.deps.lockouts.shutOut(
        person.toLowerCase(),
        serverId,
      );
      return out ? "BANNED" : null;
    }
    const driveId =
      (await this.deps.servers.serverDriveId(read, serverId)) ?? serverId;
    const canRead = await this.deps.authorizationService.canRead(
      driveId as Parameters<typeof this.deps.authorizationService.canRead>[0],
      address?.toLowerCase(),
    );
    if (!canRead) return "FORBIDDEN";
    return this.refusal(serverId, address, claimed);
  }

  /** Why someone isn't let into a server they could otherwise read. */
  async refusal(
    serverId: string,
    address: string | undefined,
    claimed?: string,
  ): Promise<Refusal | null> {
    return refusalFor(
      await this.deps.door.rules(serverId),
      { address, claimed },
      this.deps.callers.checksIdentity(),
    );
  }

  /** Whether someone can't use a chat or a conversation, whatever its members say. */
  async isOutOf(placeId: string, userId: string): Promise<boolean> {
    const address = RENOWN_ADDRESS.test(userId) ? userId : undefined;
    return (await this.barred(placeId, address, userId)) !== null;
  }

  /** What a viewer may see of a server: its state, and the channels they see. */
  async viewOf(
    read: Reads,
    serverId: string,
    viewer: string,
  ): Promise<{ state: ServerState; visible: Set<string> }> {
    const { state } = await this.deps.servers.loadServer(read, serverId);
    return { state, visible: visibleChannelIds(state, viewer) };
  }

  /** Refuses a private channel the viewer isn't on, and a deleted one. */
  async assertCanReadChannel(
    read: Reads,
    serverId: string,
    channelId: string,
    viewer: string,
  ): Promise<void> {
    const { visible } = await this.viewOf(read, serverId, viewer);
    if (!visible.has(channelId)) {
      throw new ForbiddenError("to read this channel");
    }
  }

  /**
   * Tells which messages someone may read: those in a server or conversation
   * that they may use, in a channel that they see. Asks once per server.
   */
  readerOf(
    address: string | undefined,
    claimed: string,
  ): (message: MessageDto) => Promise<boolean> {
    const servers = new Map<string, Promise<ReadonlySet<string>>>();
    const channelsOf = async (serverId: string) => {
      const barred = await this.barred(serverId, address, claimed).catch(
        () => "FORBIDDEN" as const,
      );
      if (barred) return new Set<string>();
      const { read } = this.deps.clientsOf(undefined);
      const { state } = await this.deps.servers.loadServer(read, serverId);
      return visibleChannelIds(
        state,
        this.deps.callers.actorFor(address, claimed),
      );
    };
    return async ({ serverId, channelId, deleted }) => {
      if (deleted) return false;
      let channels = servers.get(serverId);
      if (!channels) servers.set(serverId, (channels = channelsOf(serverId)));
      return (await channels).has(channelId);
    };
  }

  async requireMember(
    read: Reads,
    serverId: string,
    actor: string,
    permission?: Permission,
  ): Promise<ServerState> {
    const { state } = await this.deps.servers.loadServer(read, serverId);
    if (!isMember(state, actor)) {
      throw new ForbiddenError("to act on a server you haven't joined");
    }
    if (permission && !can(state, actor, permission)) {
      throw new ForbiddenError(`without the ${permission} permission`);
    }
    return state;
  }

  /** The caller, who must be allowed to manage the server, or whatever else is asked. */
  async moderator(
    request: Context,
    serverId: string,
    claimed: string,
    permission: Permission = "MANAGE_SERVER",
  ): Promise<{ state: ServerState; actor: string }> {
    const actor = this.deps.callers.actor(request, claimed);
    await this.assertCanUseServer(serverId, request, actor);
    const state = await this.requireMember(
      request.clients.read,
      serverId,
      actor,
      permission,
    );
    this.assertVouchedFor(request, state);
    return { state, actor };
  }

  /** Refuses to manage on the word of someone who only claims to be a guest. */
  assertVouchedFor(request: Context, state: ServerState): void {
    if (request.user?.address || !this.deps.callers.checksIdentity()) return;
    if (guestsManage(state)) return;
    throw new GraphQLError("Sign in with Renown to manage this chat.", {
      extensions: { code: "SIGN_IN_REQUIRED" },
    });
  }

  /** In a direct conversation nobody writes to who blocked them, or whom they blocked. */
  async assertNotBlocked(
    conversation: ConversationState | null,
    userId: string,
    to: "write" | "call" = "write",
  ): Promise<void> {
    if (conversation?.kind !== "DIRECT") return;
    const other = conversation.participants.find((p) => p.id !== userId);
    if (other) {
      if (await this.deps.lockouts.shutOutWith(other.id, [userId])) {
        throw new GraphQLError(
          to === "call"
            ? `${other.name} is banned and can't be called.`
            : `${other.name} is banned and doesn't get messages.`,
          { extensions: { code: "NOT_DELIVERED" } },
        );
      }
    }
    const { byThem, ofThem } = await blocksOf(
      await this.deps.tables.personal(),
      userId,
    );
    if (other && (byThem.has(other.id) || ofThem.has(other.id))) {
      // Who is blocked isn't told so, by the code neither.
      throw new GraphQLError(
        byThem.has(other.id)
          ? `You blocked ${other.name}. Unblock them to ${to}.`
          : to === "call"
            ? "This call can't be put through."
            : "This message can't be delivered.",
        { extensions: { code: "NOT_DELIVERED" } },
      );
    }
  }
}
