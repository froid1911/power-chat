/**
 * What the server does in a chat for its bots and for services: members that
 * come and go, and reactions.
 */
import { GraphQLError } from "graphql";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { MessageBucket } from "../../../document-models/message-bucket/index.js";
import type { MemberChange } from "../bots/index.js";
import { withLock } from "../core/cache.js";
import { outcomesOf, rejection } from "../core/documents.js";
import { serverUpdated } from "../core/events.js";
import type { OwnWriter } from "../core/own-writer.js";
import type { Tables } from "../core/tables.js";
import { now } from "../core/time.js";
import { nameRefusal } from "../members/naming.js";
import type { Finding } from "../messages/finding.js";
import type { MessageStore } from "../messages/storing.js";
import type { Servers } from "../places/servers.js";
import { rememberName } from "../profile-store.js";
import type { Whereabouts } from "../spoken/whereabouts.js";
import type { Talks } from "../talks/talks.js";

/** What {@link ServerActs} needs of the rest of the chat. */
export type ServerActsDeps = {
  readonly tables: Pick<Tables, "profiles">;
  readonly servers: Pick<Servers, "loadServer">;
  readonly ownWriter: Pick<OwnWriter, "ready" | "unasked">;
  readonly finding: Pick<Finding, "findMessage">;
  readonly whereabouts: Pick<Whereabouts, "findSurely">;
  readonly messages: Pick<MessageStore, "applyToMessage">;
  readonly talks: Pick<Talks, "renameInConversations">;
};

/** Acts in chats without a caller. */
export class ServerActs {
  constructor(private readonly deps: ServerActsDeps) {}

  /** Has a bot join, leave or be renamed, as nobody but the server may. */
  async changeForBots(
    serverId: string,
    changes: readonly MemberChange[],
  ): Promise<void> {
    const clients = this.deps.ownWriter.ready();
    const former: Array<{ id: string; name: string }> = [];
    await withLock(`server:${serverId}`, async () => {
      const { state } = await this.deps.servers.loadServer(
        clients.read,
        serverId,
      );
      type Built = Parameters<typeof clients.write.execute>[2];
      const built = changes.flatMap((change): Built => {
        const { actions } = ChatServer;
        const { id } = change;
        const known = state.members.find((m) => m.id === id);
        switch (change.is) {
          case "join":
          case "rename": {
            const { name, color } = change;
            const refusal = nameRefusal(state, id, name);
            if (refusal) {
              throw new GraphQLError(refusal, {
                extensions: { code: "NAME_TAKEN" },
              });
            }
            if (known && known.name !== name) former.push(known);
            if (known) {
              const avatarColor = color ?? undefined;
              return [actions.updateMember({ id, name, avatarColor })];
            }
            return change.is === "join"
              ? [
                  actions.addMember({
                    id,
                    name,
                    avatarColor: color,
                    joinedAt: now(),
                  }),
                ]
              : [];
          }
          case "leave":
            return known ? [actions.removeMember({ id })] : [];
          case "access": {
            const { channelId, level } = change;
            return [
              level === null
                ? actions.removeChannelAccess({ channelId, memberId: id })
                : actions.setChannelAccess({ channelId, memberId: id, level }),
            ];
          }
        }
      });
      if (built.length === 0) return;
      const handle = await clients.write.execute(serverId, "main", built);
      const { job } = await handle.readable;
      const failed = outcomesOf(job).find((o) => o.kind !== "applied");
      serverUpdated(serverId);
      if (failed) throw rejection(failed);
      for (const { id, name } of former) {
        await rememberName(
          await this.deps.tables.profiles(),
          serverId,
          id,
          name,
          Date.now(),
        );
      }
    });
    for (const { id } of former) {
      await this.deps.talks.renameInConversations(clients, serverId, id);
    }
  }

  /** Writes a service's message anew. It is theirs: that was checked. */
  async rewrite(messageId: string, content: string): Promise<void> {
    const clients = this.deps.ownWriter.ready();
    const message = await this.deps.whereabouts.findSurely(messageId);
    if (!message) throw new Error("The message is gone");
    await this.deps.messages.applyToMessage(
      clients,
      message,
      MessageBucket.actions.editMessage({
        ...{ id: messageId, content, editedAt: now() },
      }),
      "MESSAGE_UPDATED",
    );
  }

  /** Has a bot or a webhook react to a message. */
  async reactAs(messageId: string, emoji: string, userId: string) {
    const clients = this.deps.ownWriter.unasked();
    const message = await this.deps.finding.findMessage(messageId);
    if (!clients || !message) throw new Error("The message is gone");
    await this.deps.messages.applyToMessage(
      clients,
      message,
      MessageBucket.actions.addReaction({ messageId, emoji, userId }),
      "MESSAGE_UPDATED",
    );
  }
}
