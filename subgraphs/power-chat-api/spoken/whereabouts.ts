/**
 * Finds messages where they were written to, and not only where they are
 * listed: the index can lag behind the documents, and after a restart nothing
 * else knows of a message. For whatever would do something twice, or not at
 * all, because a message seems not to be there.
 */
import type { Kysely } from "kysely";
import { remember } from "../core/cache.js";
import { isGone } from "../core/documents.js";
import type { MessageDto, Reads } from "../core/types.js";
import type { Finding } from "../messages/finding.js";
import type { MessageStore } from "../messages/storing.js";
import type { Into } from "../write-requests.js";
import { bucketsNoted, noteWrittenTo, type SpokenDB } from "./spoken-store.js";

export type WhereaboutsDeps = {
  db(): Promise<Kysely<SpokenDB>>;
  now(): number;
  read(): Reads;
  readonly finding: Pick<Finding, "findMessage" | "messagesNow">;
  readonly messages: Pick<MessageStore, "messageFromBucket">;
};

export class Whereabouts {
  constructor(private readonly deps: WhereaboutsDeps) {}

  /** For a message of a bot or a service, which may have been tried before. */
  async into(messageId: string): Promise<Into> {
    const db = await this.deps.db();
    const noted = await bucketsNoted(db, [messageId]);
    return {
      bucketId: noted.get(messageId) ?? null,
      note: (bucketId) =>
        noteWrittenTo(db, {
          message_id: messageId,
          bucket_id: bucketId,
          at: new Date(this.deps.now()).toISOString(),
        }),
    };
  }

  /** A message, from the document that is noted for it if it isn't listed. */
  async findSurely(
    messageId: string,
    bucketId?: string | null,
  ): Promise<MessageDto | undefined> {
    const listed = await this.deps.finding.findMessage(messageId);
    if (listed) return listed;
    return this.fromDocument(messageId, bucketId ?? undefined);
  }

  /** The same for several, each as it is right now. */
  async allSurely(messageIds: string[]): Promise<MessageDto[]> {
    const listed = await this.deps.finding.messagesNow(messageIds);
    if (listed.length === new Set(messageIds).size) return listed;
    const found = new Map(listed.map((message) => [message.id, message]));
    const missing = messageIds.filter((id) => !found.has(id));
    const noted = await bucketsNoted(await this.deps.db(), missing);
    for (const [id, bucketId] of noted) {
      const message = await this.fromDocument(id, bucketId);
      if (message) found.set(id, message);
    }
    return messageIds.flatMap((id) => found.get(id) ?? []);
  }

  private async fromDocument(
    messageId: string,
    bucketId: string | undefined,
  ): Promise<MessageDto | undefined> {
    const at =
      bucketId ??
      (await bucketsNoted(await this.deps.db(), [messageId])).get(messageId);
    if (!at) return undefined;
    const read = this.deps.read();
    try {
      const message = await this.deps.messages.messageFromBucket(
        read,
        at,
        messageId,
      );
      if (message) remember(message);
      return message;
    } catch (error) {
      if (isGone(error)) return undefined;
      throw error;
    }
  }
}
