/**
 * Conversations: direct ones and groups. Starting one, adding people, leaving,
 * and who can be written to at all.
 */
import { type Context, ForbiddenError } from "@powerhousedao/reactor-api";
import { GraphQLError } from "graphql";
import { Conversation } from "../../../document-models/conversation/index.js";
import type { Access } from "../access/access.js";
import { personIn, RENOWN_ADDRESS } from "../access/addresses.js";
import type { Callers } from "../access/callers.js";
import type { ChannelGrants } from "../access/channel-grants.js";
import { type Bots, isBotMember } from "../bots/index.js";
import {
  blocksOf,
  CONVERSATION_TYPE,
  conversationsOf,
  type ConversationState,
  directBetween,
  directPair,
  keepDirectPair,
  MAX_IN_CONVERSATION,
  openConversation,
} from "../conversations.js";
import { cache, withLock } from "../core/cache.js";
import { isMissingTable, outcomesOf, rejection } from "../core/documents.js";
import { changed } from "../core/events.js";
import type { Tables } from "../core/tables.js";
import { now } from "../core/time.js";
import type { Changing, Clients, ReadClient } from "../core/types.js";
import type { Lockouts } from "../lockout.js";
import { isMember, type ServerState } from "../permissions.js";
import type { ArchiveDrive } from "../places/archive-drive.js";
import type { Servers } from "../places/servers.js";
import { firstSeen, markRead } from "../reads.js";
import type { VoiceRooms } from "../rooms/voice-rooms.js";
import { Pace } from "../voice.js";

/** What {@link Talks} needs of the rest of the chat. */
export type TalksDeps = {
  readonly tables: Pick<Tables, "catchingUp" | "index" | "personal" | "reads">;
  readonly callers: Pick<Callers, "actor" | "checksIdentity">;
  readonly servers: Pick<Servers, "documentOrNull" | "loadServer">;
  readonly archive: Pick<ArchiveDrive, "archiveDriveId">;
  readonly grants: Pick<ChannelGrants, "mirrorConversation" | "noteChange">;
  readonly access: Pick<Access, "requireMember">;
  readonly voice: Pick<VoiceRooms, "checkVoice">;
  readonly lockouts: Pick<Lockouts, "shutOutAmong">;
  readonly bots: () => Pick<Bots, "whyNotTalk">;
};

/** Starts conversations, and changes them. */
export class Talks {
  constructor(private readonly deps: TalksDeps) {}

  /**
   * Who asks for conversations. Where identity is checked, only a signed-in
   * wallet: a guest's id is anyone's, and so would their messages be.
   */
  correspondent(request: Context, claimed: string): string {
    const userId = this.deps.callers.actor(request, claimed);
    if (
      !userId ||
      (this.deps.callers.checksIdentity() && !request.user?.address)
    ) {
      throw new GraphQLError("Sign in to use direct messages.", {
        extensions: { code: "SIGN_IN_REQUIRED" },
      });
    }
    return userId;
  }

  /**
   * The people to write to: members of a chat server the caller is in too,
   * signed in where that is checked, and nobody who blocked them.
   */
  private async reachable(
    read: ReadClient,
    serverId: string,
    actor: string,
    userIds: readonly string[],
    /** Who is in the conversation already. */
    present: readonly string[] = [],
  ): Promise<ServerState["members"]> {
    const state = await this.deps.access.requireMember(read, serverId, actor);
    const isGroup = userIds.length > 1 || present.length > 0;
    for (const id of new Set(userIds.map(personIn))) {
      if (!isBotMember(id) || !isMember(state, id)) continue;
      const why = await this.deps
        .bots()
        .whyNotTalk(serverId, id, actor, isGroup);
      if (why) {
        throw new GraphQLError(why, {
          extensions: { code: "NOT_DELIVERED" },
        });
      }
    }
    const { byThem, ofThem } = await blocksOf(
      await this.deps.tables.personal(),
      actor,
    );
    const ids = [...new Set(userIds.map(personIn))];
    // Nobody starts a conversation that a ban closes to them, or adds
    // someone who would get nothing of it.
    const out = await this.deps.lockouts.shutOutAmong([
      ...new Set([actor, ...ids, ...present]),
    ]);
    if (out.has(actor)) {
      // Not as banned: this chat may well have them, and the app would close it.
      throw new GraphQLError(
        "You were banned from a chat you shared with them, so you can't write to them.",
        { extensions: { code: "NOT_DELIVERED" } },
      );
    }
    if (ids.some((id) => out.has(id))) {
      throw new GraphQLError(
        "They are banned, so they can't be written to or added.",
        { extensions: { code: "NOT_DELIVERED" } },
      );
    }
    return ids
      .filter((id) => id !== actor)
      .map((id) => {
        const member = state.members.find((m) => personIn(m.id) === id);
        if (!member) throw new GraphQLError("They aren't in this chat.");
        if (
          this.deps.callers.checksIdentity() &&
          !RENOWN_ADDRESS.test(member.id) &&
          !isBotMember(member.id)
        ) {
          throw new GraphQLError(
            `${member.name} is a guest. Only signed-in people can get direct messages.`,
          );
        }
        if (byThem.has(member.id)) {
          throw new GraphQLError(
            `You blocked ${member.name}. Unblock them first.`,
            { extensions: { code: "NOT_DELIVERED" } },
          );
        }
        if (ofThem.has(member.id)) {
          throw new GraphQLError(
            `Messages to ${member.name} can't be delivered.`,
            { extensions: { code: "NOT_DELIVERED" } },
          );
        }
        return member;
      });
  }

  /** Starts a conversation, or finds the one two people have already. */
  async startConversation(
    clients: Clients,
    serverId: string,
    actor: string,
    userIds: readonly string[],
    name: string | null,
  ): Promise<string> {
    const others = await this.reachable(clients.read, serverId, actor, userIds);
    if (others.length === 0) throw new GraphQLError("Pick someone else.");
    if (others.length >= MAX_IN_CONVERSATION) {
      throw new GraphQLError(
        `A group has at most ${MAX_IN_CONVERSATION} people.`,
      );
    }
    const direct = others.length === 1;
    const key = [actor, ...others.map((m) => m.id)].sort().join(" ");
    return withLock(direct ? `direct:${key}` : `group:${actor}`, async () => {
      const personal = await this.deps.tables.personal();
      /** The one these two had, if it was deleted. */
      let gone: string | null = null;
      if (direct) {
        const kept = await directPair(personal, key);
        if (
          kept !== null &&
          (await this.deps.servers.documentOrNull(kept)) === null
        ) {
          gone = kept;
        }
        const known =
          kept !== gone ? kept : await this.findDirect(actor, others[0].id);
        if (known) {
          if (gone !== null) await keepDirectPair(personal, key, known, gone);
          await openConversation(personal, actor, known);
          return known;
        }
      }
      this.assertPace(actor);
      const { state } = await this.deps.servers.loadServer(
        clients.read,
        serverId,
      );
      const at = now();
      const participants = [
        ...state.members.filter((m) => m.id === actor),
        ...others,
      ].map((m) => ({
        id: m.id,
        name: m.name,
        avatarColor: m.avatarColor ?? null,
        joinedAt: at,
      }));
      const archive = await this.deps.archive.archiveDriveId(clients);
      const document = await clients.read.newDocument(CONVERSATION_TYPE, {
        name: direct ? "Direct conversation" : "Group",
      });
      const created = await clients.write.create(document, archive);
      await created.written;
      const id = created.documentId;
      await withLock(`server:${id}`, async () => {
        await this.deps.grants.noteChange(id, new Set([id]));
        const handle = await clients.write.execute(id, "main", [
          Conversation.actions.startConversation({
            kind: direct ? "DIRECT" : "GROUP",
            name,
            createdBy: actor,
            participants,
          }),
        ]);
        const { job } = await handle.readable;
        const failed = outcomesOf(job).find((o) => o.kind !== "applied");
        if (failed) throw rejection(failed);
        await this.deps.grants.mirrorConversation(clients.read, id, actor);
      });
      cache().conversationIds?.set(id, true);
      this.deps.tables.catchingUp.stored({
        id,
        channelId: id,
        // The other one hears of it with the first message.
        people: direct ? [actor] : participants.map((p) => p.id),
        at: { documentId: id, position: 0 },
      });
      if (direct) await keepDirectPair(personal, key, id, gone);
      await openConversation(personal, actor, id);
      await this.cameNow(
        id,
        participants.map((p) => p.id),
        at,
      );
      await this.untilListed(id, actor);
      changed({ kind: "CONVERSATION_UPDATED", serverId: id, at: now() });
      return id;
    });
  }

  private async findDirect(one: string, other: string): Promise<string | null> {
    try {
      return await directBetween(this.deps.tables.index(), one, other);
    } catch (error) {
      if (isMissingTable(error)) return null;
      throw error;
    }
  }

  /** Nobody pulls others into conversations without end. */
  private assertPace(actor: string): void {
    const starts = (cache().conversationStarts ??= new Pace(30, 3_600_000));
    if (starts.allows(actor, Date.now())) return;
    throw new GraphQLError(
      "That's a lot of new conversations. Try again later.",
    );
  }

  /** A person's place in a conversation counts from when they came. */
  private async cameNow(id: string, userIds: string[], at: string) {
    const reads = await this.deps.tables.reads();
    for (const userId of userIds) {
      if (isBotMember(userId)) continue;
      await firstSeen(reads, userId, id, at);
      // Also for someone who comes back: what was written meanwhile isn't new.
      await markRead(reads, { serverId: id, channelId: id, userId, at });
    }
  }

  /** Waits for the index, or the next request may not find the conversation. */
  private async untilListed(id: string, userId: string): Promise<void> {
    for (let i = 0; i < 40; i++) {
      const row = await this.deps.tables
        .index()
        .selectFrom("participants")
        .select("user_id")
        .where("document_id", "=", id)
        .where("user_id", "=", userId)
        .executeTakeFirst()
        .catch(() => undefined);
      if (row) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  /** Changes a conversation for someone in it; `change` checks the rest. */
  async changeConversation(
    clients: Changing,
    id: string,
    actor: string,
    change: (
      conversation: ConversationState,
    ) => Promise<Parameters<typeof Conversation.reducer>[1][]>,
  ): Promise<void> {
    await withLock(`server:${id}`, async () => {
      const { conversation } = await this.deps.servers.loadServer(
        clients.read,
        id,
      );
      if (!conversation?.participants.some((p) => p.id === actor)) {
        throw new ForbiddenError("to change this conversation");
      }
      const actions = await change(conversation);
      if (actions.length === 0) return;
      if (
        actions.some(
          ({ type }) =>
            type === "ADD_PARTICIPANT" || type === "REMOVE_PARTICIPANT",
        )
      ) {
        await this.deps.grants.noteChange(id, new Set([id]));
      }
      const handle = await clients.write.execute(id, "main", actions);
      const { job } = await handle.readable;
      const failed = outcomesOf(job).find((o) => o.kind !== "applied");
      cache().glances?.delete(id);
      await this.deps.grants.mirrorConversation(clients.read, id, actor);
      changed({
        kind: "CONVERSATION_UPDATED",
        serverId: id,
        // Whoever left hears of it once more.
        also: conversation.participants.map((p) => p.id),
        at: now(),
      });
      // Someone in a call may have lost their place there.
      void this.deps.voice.checkVoice();
      if (failed) throw rejection(failed);
    });
  }

  /** Adds members of a chat server to a group; they may read all of it. */
  async addToConversation(
    clients: Clients,
    id: string,
    serverId: string,
    actor: string,
    userIds: readonly string[],
  ): Promise<void> {
    const { state } = await this.deps.servers.loadServer(clients.read, id);
    const people = await this.reachable(
      clients.read,
      serverId,
      actor,
      userIds,
      state.members.map((member) => member.id),
    );
    this.assertPace(actor);
    const at = now();
    let added: typeof people = [];
    await this.changeConversation(clients, id, actor, ({ participants }) => {
      added = people.filter((m) => !participants.some((p) => p.id === m.id));
      if (participants.length + added.length > MAX_IN_CONVERSATION) {
        throw new GraphQLError(
          `A group has at most ${MAX_IN_CONVERSATION} people.`,
        );
      }
      return Promise.resolve(
        added.map((m) =>
          Conversation.actions.addParticipant({
            id: m.id,
            name: m.name,
            avatarColor: m.avatarColor ?? null,
            joinedAt: at,
          }),
        ),
      );
    });
    await this.cameNow(
      id,
      added.map((m) => m.id),
      at,
    );
  }

  /** Shows someone in their conversations by the name they just took. */
  async refreshNameOf(
    clients: Changing,
    serverId: string,
    userId: string,
  ): Promise<void> {
    const { state } = await this.deps.servers.loadServer(
      clients.read,
      serverId,
    );
    const member = state.members.find((m) => m.id === userId);
    if (!member) return;
    const outdated = (
      await conversationsOf(this.deps.tables.index(), userId, Infinity)
    ).filter((c) =>
      c.participants.some(
        (p) =>
          p.id === userId &&
          (p.name !== member.name ||
            p.avatarColor !== (member.avatarColor ?? null)),
      ),
    );
    for (const { id } of outdated) {
      await this.changeConversation(clients, id, userId, () =>
        Promise.resolve([
          Conversation.actions.updateParticipant({
            id: userId,
            name: member.name,
            avatarColor: member.avatarColor ?? null,
          }),
        ]),
      );
    }
  }

  /** {@link refreshNameOf}, which must not undo what it follows. */
  async renameInConversations(
    clients: Changing,
    serverId: string,
    userId: string,
  ): Promise<void> {
    await this.refreshNameOf(clients, serverId, userId).catch(
      (error: Error) => {
        if (isMissingTable(error)) return;
        console.warn(
          `[power-chat] couldn't rename someone in conversations: ${error.message}`,
        );
      },
    );
  }
}
