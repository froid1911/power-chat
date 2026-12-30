// From @powerhousedao/shared, a peer dependency every Switchboard provides. Not
// from reactor-browser: a Switchboard may not resolve that browser package for
// the packages it loads, and the API subgraph imports this processor.
import {
  createRelationalDb,
  type IRelationalDb,
  type ProcessorFilter,
  RelationalDbProcessor,
} from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import type { Insertable } from "kysely";
import {
  BUCKET_TYPE,
  CONVERSATION_TYPE,
  DRIVE_TYPE,
  INDEX_NAMESPACE,
  SERVER_TYPE,
  UNTRUSTED,
} from "./config.js";
import { up } from "./migrations.js";
import { isUnstorable, patiently } from "./patience.js";
import type {
  DB,
  IndexedAttachment,
  MessagesTable,
  ReactionsTable,
} from "./schema.js";

type BucketKey = { serverId: string; channelId: string };

type MessageRow = Insertable<MessagesTable>;

type InitInput = {
  serverId: string;
  channelId: string;
  sequence: number;
  capacity: number;
  openedAt: string;
};
type PostInput = {
  id: string;
  authorId: string;
  authorName: string;
  authorColor?: string | null;
  content: string;
  createdAt: string;
  replyToId?: string | null;
  attachments?: Array<{
    id: string;
    file: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    width?: number | null;
    height?: number | null;
  }> | null;
};
type EditInput = { id: string; content: string; editedAt: string };
type DeleteInput = { id: string; deletedAt: string };
type ReactionInput = { messageId: string; emoji: string; userId: string };
type ParticipantInput = {
  id: string;
  name: string;
  avatarColor?: string | null;
  joinedAt: string;
};
type StartInput = {
  kind: "DIRECT" | "GROUP";
  name?: string | null;
  createdBy: string;
  participants: ParticipantInput[];
};
type SealInput = { sealedAt: string };
type AddFileInput = { id: string; documentType?: string };

/** Deletes a document through the reactor; set by the factory in Switchboard. */
export type DeleteDocument = (documentId: string) => Promise<unknown>;

/** Whether a document is in the archive drive; set by the factory. */
export type IsArchived = (documentId: string) => Promise<boolean>;

/** What holds a document as its child, deleted drives too; set by the factory. */
export type HoldersOf = (
  documentId: string,
) => Promise<Array<{ id: string; isLive: boolean }>>;

const INSERT_CHUNK = 400;

const shown = (id: string): string =>
  id.startsWith(UNTRUSTED) ? id.slice(UNTRUSTED.length) : id;

/** What fits the index's columns for a person's name and color. */
const nameOf = (name: string): string => name.slice(0, 255);
const colorOf = (color: string | null | undefined): string | null =>
  color?.slice(0, 32) ?? null;

/** As the Conversation model cleans it. */
const cleanName = (name: string | null | undefined): string | null =>
  name?.trim().slice(0, 100) || null;

/**
 * Indexes every Message Bucket into one set of tables: buckets, messages and
 * reactions. It reads each operation's action input, never the bucket's whole
 * state, so indexing a message costs the same in an empty bucket as in a full
 * one. Writes are idempotent, because the host may deliver an operation twice.
 *
 * It also watches drives and chat servers: deleting a drive deletes its chat
 * server, and deleting a chat server or a conversation deletes its message
 * buckets, so no history is left behind in the archive.
 */
export class MessageIndex extends RelationalDbProcessor<DB> {
  deleteDocument?: DeleteDocument;
  isArchived?: IsArchived;
  holdersOf?: HoldersOf;
  private readonly bucketKeys = new Map<string, BucketKey>();

  constructor(
    namespace: string,
    filter: ProcessorFilter,
    db: IRelationalDb<DB>,
    /** The archive drive. */
    private readonly archiveId: string,
  ) {
    super(namespace, filter, db, archiveId);
  }

  /** "" for a document from the archive, else what hides it. */
  private async hiding(documentId: string): Promise<"" | typeof UNTRUSTED> {
    return (await this.isArchived?.(documentId)) ? "" : UNTRUSTED;
  }

  /** Shows a document that was hidden, once it is known to be the archive's. */
  private async trust(documentId: string): Promise<void> {
    const db = this.relationalDb;
    this.bucketKeys.delete(documentId);
    const bucket = await db
      .selectFrom("buckets")
      .select(["server_id", "channel_id"])
      .where("document_id", "=", documentId)
      .executeTakeFirst();
    if (bucket) {
      const ids = {
        server_id: shown(bucket.server_id),
        channel_id: shown(bucket.channel_id),
      };
      await db
        .updateTable("buckets")
        .set({ ...ids, verified: true })
        .where("document_id", "=", documentId)
        .execute();
      if (ids.server_id !== bucket.server_id) {
        await db
          .updateTable("messages")
          .set(ids)
          .where("document_id", "=", documentId)
          .execute();
      }
    }
    const people = await db
      .selectFrom("participants")
      .select("user_id")
      .where("document_id", "=", documentId)
      .where("user_id", "like", `${UNTRUSTED}%`)
      .execute();
    for (const { user_id } of people) {
      await db
        .updateTable("participants")
        .set({ user_id: shown(user_id) })
        .where("document_id", "=", documentId)
        .where("user_id", "=", user_id)
        .execute();
    }
  }

  /** Hides a bucket that isn't the archive's, with its messages. */
  private async distrust(documentId: string, key: BucketKey): Promise<void> {
    const ids = {
      server_id: `${UNTRUSTED}${key.serverId}`,
      channel_id: `${UNTRUSTED}${key.channelId}`,
    };
    for (const table of ["messages", "buckets"] as const) {
      await this.relationalDb
        .updateTable(table)
        .set(ids)
        .where("document_id", "=", documentId)
        .execute();
    }
    this.bucketKeys.delete(documentId);
  }

  /**
   * Looks up what isn't known to be the archive's: buckets indexed before
   * this was checked, and hidden ones, should the lookup have come too early.
   */
  async verify(): Promise<void> {
    if (!this.isArchived) return;
    const db = this.relationalDb;
    const buckets = await db
      .selectFrom("buckets")
      .select(["document_id", "server_id", "channel_id"])
      .where("verified", "=", false)
      .execute();
    for (const bucket of buckets) {
      if (await this.isArchived(bucket.document_id)) {
        await this.trust(bucket.document_id);
      } else if (!bucket.server_id.startsWith(UNTRUSTED)) {
        await this.distrust(bucket.document_id, {
          serverId: bucket.server_id,
          channelId: bucket.channel_id,
        });
        console.warn(
          `[power-chat] bucket ${bucket.document_id} isn't in the archive drive; its messages are hidden`,
        );
      }
    }
    const hidden = await db
      .selectFrom("participants")
      .select("document_id")
      .distinct()
      .where("user_id", "like", `${UNTRUSTED}%`)
      .execute();
    for (const { document_id } of hidden) {
      if (await this.isArchived(document_id)) await this.trust(document_id);
    }
  }

  /**
   * Notes which drive a chat server is in. Anyone may list any id in a drive
   * of their own, so `claimant`, which lists it, counts only if it holds it,
   * or while nothing does: the list may arrive before the relationship.
   */
  private async place(serverId: string, claimant?: string): Promise<void> {
    const db = this.relationalDb;
    const row = await db
      .selectFrom("servers")
      .select("drive_id")
      .where("document_id", "=", serverId)
      .executeTakeFirst();
    if (!row && !claimant) return;
    const live = ((await this.holdersOf?.(serverId)) ?? [])
      .filter((holder) => holder.isLive)
      .map((holder) => holder.id);
    if (row && live.includes(row.drive_id)) return;
    const isHeld = claimant !== undefined && live.includes(claimant);
    const driveId =
      isHeld || (!row && live.length === 0) ? claimant : row && live[0];
    if (!driveId) return;
    await db
      .insertInto("servers")
      .values({ document_id: serverId, drive_id: driveId })
      .onConflict((oc) =>
        oc.column("document_id").doUpdateSet({ drive_id: driveId }),
      )
      .execute();
  }

  /** Puts right what an older version noted, which believed every list. */
  protected async placeServers(): Promise<void> {
    const servers = await this.relationalDb
      .selectFrom("servers")
      .select("document_id")
      .execute();
    for (const server of servers) await this.place(server.document_id);
  }

  private pendingPosts: MessageRow[] = [];
  private pendingReactions: Array<Insertable<ReactionsTable>> = [];

  /**
   * Indexes operations. One that can't be indexed is left out: it must not
   * keep everyone's messages after it out as well.
   */
  async onOperations(operations: OperationWithContext[]): Promise<void> {
    await this.apply(operations);
  }

  private async apply(operations: OperationWithContext[]): Promise<void> {
    try {
      await patiently(() => this.index(operations));
    } catch (error) {
      if (!isUnstorable(error)) throw error;
      if (operations.length === 1) {
        const [{ operation, context }] = operations;
        console.error(
          `[power-chat] left out of the message index: ${operation.action.type} ${operation.index} of ${context.documentId}:`,
          error,
        );
        return;
      }
      // It is in one half. Indexing the other one twice changes nothing.
      const half = Math.ceil(operations.length / 2);
      await this.apply(operations.slice(0, half));
      await this.apply(operations.slice(half));
    }
  }

  private async forget(documentId: string, documentType: string) {
    if (documentType === DRIVE_TYPE) {
      await this.removeDrive(documentId);
    } else if (documentType === SERVER_TYPE) {
      await this.removeServer(documentId, false);
    } else {
      // Its buckets have the conversation's id where others have the server's.
      if (documentType === CONVERSATION_TYPE)
        await this.removeServer(documentId, false);
      await this.forgetRows(documentId);
    }
  }

  protected async forgetRows(documentId: string) {
    this.bucketKeys.delete(documentId);
    await this.relationalDb.transaction().execute(async (trx) => {
      for (const table of [
        "reactions",
        "messages",
        "buckets",
        "participants",
        "conversations",
        "servers",
        "index_progress",
      ] as const) {
        await trx
          .deleteFrom(table)
          .where("document_id", "=", documentId)
          .execute();
      }
    });
  }

  /** Don't expose intermediate membership or message contents during recovery. */
  protected async replay(
    operations: OperationWithContext[],
    after?: (db: IRelationalDb<DB>) => Promise<void>,
  ) {
    const skipped = new Set<OperationWithContext>();
    let single = false;
    for (;;) {
      let current: OperationWithContext | undefined;
      try {
        await this.relationalDb.transaction().execute(async (transaction) => {
          const db = createRelationalDb<DB>(transaction);
          const writer = new MessageIndex(
            this.namespace,
            this.filter,
            db,
            this.archiveId,
          );
          writer.isArchived = this.isArchived;
          writer.holdersOf = this.holdersOf;
          if (!single) {
            await writer.index(operations);
          } else {
            for (const entry of operations) {
              if (skipped.has(entry)) continue;
              current = entry;
              await writer.index([entry]);
              current = undefined;
            }
          }
          await after?.(db);
        });
        break;
      } catch (error) {
        if (!isUnstorable(error)) throw error;
        // A bad value aborts the transaction. Retry one operation at a
        // time in a fresh transaction to identify it without a partial commit.
        if (single) {
          if (!current) throw error;
          skipped.add(current);
          console.error(
            `[power-chat] left out of the message index: ${current.operation.action.type} ${current.operation.index} of ${current.context.documentId}:`,
            error,
          );
        }
        single = true;
      }
    }
    for (const { operation, context } of operations) {
      this.bucketKeys.delete(context.documentId);
      if (operation.action.type === "ADD_RELATIONSHIP") {
        const { targetId } = operation.action.input as { targetId?: string };
        if (targetId) this.bucketKeys.delete(targetId);
      }
    }
  }

  override async clear() {
    this.bucketKeys.clear();
    await super.clear();
  }

  private async index(operations: OperationWithContext[]): Promise<void> {
    this.pendingPosts = [];
    this.pendingReactions = [];
    for (const { operation, context } of operations) {
      if (operation.deniedReason) continue;
      const type = operation.action.type;

      if (type === "DELETE_DOCUMENT" || type === "PURGE_DOCUMENT") {
        await this.flush();
        const input = operation.action.input as { documentId?: string };
        const documentId = input.documentId ?? context.documentId;
        await this.forget(documentId, context.documentType);
        continue;
      }

      // The API put a document into the archive: whatever it says counts.
      if (
        type === "ADD_RELATIONSHIP" &&
        !operation.error &&
        context.documentId === this.archiveId
      ) {
        const { targetId } = operation.action.input as { targetId?: string };
        await this.flush();
        if (targetId) await this.trust(targetId);
        continue;
      }

      if (
        (type === "ADD_RELATIONSHIP" || type === "REMOVE_RELATIONSHIP") &&
        !operation.error
      ) {
        const { targetId } = operation.action.input as { targetId?: string };
        if (targetId) await this.place(targetId);
        continue;
      }

      // A rejected operation changed nothing, so it indexes nothing.
      if (context.scope !== "global" || operation.error) continue;

      if (context.documentType === DRIVE_TYPE) {
        if (type === "ADD_FILE") {
          const file = operation.action.input as AddFileInput;
          if (file.documentType === SERVER_TYPE) {
            await this.flush();
            await this.place(file.id, context.documentId);
          }
        }
        continue;
      }
      if (context.documentType === CONVERSATION_TYPE) {
        await this.applyToConversation(
          context.documentId,
          type,
          operation.action.input,
          operation.timestampUtcMs,
        );
        continue;
      }
      if (context.documentType !== BUCKET_TYPE) continue;

      if (type === "POST_MESSAGE") {
        const row = await this.messageRow(
          context.documentId,
          operation.action.input as PostInput,
        );
        if (row) this.pendingPosts.push(row);
        if (this.pendingPosts.length >= INSERT_CHUNK) await this.flush();
        continue;
      }

      // Adding a reaction commutes with posts, so it waits in the same batch.
      if (type === "ADD_REACTION") {
        const reaction = operation.action.input as ReactionInput;
        this.pendingReactions.push({
          message_id: reaction.messageId,
          emoji: reaction.emoji,
          user_id: reaction.userId,
          document_id: context.documentId,
        });
        if (this.pendingReactions.length >= INSERT_CHUNK) await this.flush();
        continue;
      }

      await this.flush();
      await this.applyOperation(
        context.documentId,
        type,
        operation.action.input,
      );
    }
    await this.flush();
  }

  /** Keeps who is in a conversation, so that people find their own. */
  private async applyToConversation(
    documentId: string,
    type: string,
    input: unknown,
    at: string,
  ): Promise<void> {
    const db = this.relationalDb;
    const hiding = await this.hiding(documentId);
    const row = (person: ParticipantInput) => ({
      document_id: documentId,
      user_id: `${hiding}${person.id}`,
      name: nameOf(person.name),
      avatar_color: colorOf(person.avatarColor),
      joined_at: person.joinedAt,
    });
    switch (type) {
      case "START_CONVERSATION": {
        const start = input as StartInput;
        const startedAt =
          start.participants[0]?.joinedAt ?? new Date(at).toISOString();
        await db
          .insertInto("conversations")
          .values({
            document_id: documentId,
            kind: start.kind,
            name: start.kind === "GROUP" ? cleanName(start.name) : null,
            created_by: start.createdBy,
            created_at: startedAt,
          })
          .onConflict((oc) => oc.column("document_id").doNothing())
          .execute();
        await db
          .insertInto("participants")
          .values(start.participants.map(row))
          .onConflict((oc) =>
            oc.columns(["document_id", "user_id"]).doNothing(),
          )
          .execute();
        return;
      }
      case "ADD_PARTICIPANT":
        await db
          .insertInto("participants")
          .values(row(input as ParticipantInput))
          .onConflict((oc) =>
            oc.columns(["document_id", "user_id"]).doNothing(),
          )
          .execute();
        return;
      case "REMOVE_PARTICIPANT":
        await db
          .deleteFrom("participants")
          .where("document_id", "=", documentId)
          .where("user_id", "=", `${hiding}${(input as { id: string }).id}`)
          .execute();
        return;
      case "UPDATE_PARTICIPANT": {
        const person = input as Omit<ParticipantInput, "joinedAt">;
        await db
          .updateTable("participants")
          .set({
            name: nameOf(person.name),
            avatar_color: colorOf(person.avatarColor),
          })
          .where("document_id", "=", documentId)
          .where("user_id", "=", `${hiding}${person.id}`)
          .execute();
        return;
      }
      case "RENAME_CONVERSATION":
        await db
          .updateTable("conversations")
          .set({ name: cleanName((input as { name?: string | null }).name) })
          .where("document_id", "=", documentId)
          .execute();
        return;
      default:
        return;
    }
  }

  /**
   * Applies an operation on one bucket. A change counts only for a message of
   * that same bucket: anyone may keep a bucket of their own, with any ids.
   */
  private async applyOperation(
    documentId: string,
    type: string,
    input: unknown,
  ): Promise<void> {
    const db = this.relationalDb;
    switch (type) {
      case "INIT_BUCKET": {
        const init = input as InitInput;
        const hiding = await this.hiding(documentId);
        const key = {
          serverId: `${hiding}${init.serverId}`,
          channelId: `${hiding}${init.channelId}`,
        };
        this.bucketKeys.set(documentId, key);
        await db
          .insertInto("buckets")
          .values({
            document_id: documentId,
            server_id: key.serverId,
            channel_id: key.channelId,
            verified: !hiding,
            sequence: init.sequence,
            capacity: init.capacity,
            opened_at: init.openedAt,
          })
          .onConflict((oc) => oc.column("document_id").doNothing())
          .execute();
        return;
      }
      case "EDIT_MESSAGE": {
        const edit = input as EditInput;
        await db
          .updateTable("messages")
          .set({ content: edit.content.trim(), edited_at: edit.editedAt })
          .where("message_id", "=", edit.id)
          .where("document_id", "=", documentId)
          .where("deleted", "=", false)
          .execute();
        return;
      }
      case "DELETE_MESSAGE": {
        const del = input as DeleteInput;
        await db
          .updateTable("messages")
          .set({
            deleted: true,
            content: "",
            attachments: null,
            edited_at: del.deletedAt,
          })
          .where("message_id", "=", del.id)
          .where("document_id", "=", documentId)
          .execute();
        await db
          .deleteFrom("reactions")
          .where("message_id", "=", del.id)
          .where("document_id", "=", documentId)
          .execute();
        return;
      }
      case "REMOVE_REACTION": {
        const reaction = input as ReactionInput;
        await db
          .deleteFrom("reactions")
          .where("message_id", "=", reaction.messageId)
          .where("document_id", "=", documentId)
          .where("emoji", "=", reaction.emoji)
          .where("user_id", "=", reaction.userId)
          .execute();
        return;
      }
      case "SEAL_BUCKET": {
        const seal = input as SealInput;
        await db
          .updateTable("buckets")
          .set({ sealed: true, sealed_at: seal.sealedAt })
          .where("document_id", "=", documentId)
          .where("sealed", "=", false)
          .execute();
        return;
      }
      default:
        return;
    }
  }

  private async messageRow(
    documentId: string,
    post: PostInput,
  ): Promise<MessageRow | undefined> {
    const key = await this.bucketKey(documentId);
    if (!key) {
      console.error(
        `[power-chat] left out of the message index: message ${post.id}, for its bucket ${documentId} isn't in it`,
      );
      return undefined;
    }
    return {
      message_id: post.id,
      document_id: documentId,
      server_id: key.serverId,
      channel_id: key.channelId,
      author_id: post.authorId,
      author_name: nameOf(post.authorName),
      author_color: colorOf(post.authorColor),
      content: post.content.trim(),
      created_at: post.createdAt,
      edited_at: null,
      deleted: false,
      reply_to_id: post.replyToId ?? null,
      attachments: post.attachments?.length
        ? JSON.stringify(
            post.attachments.map((a): IndexedAttachment => ({
              id: a.id,
              ref: a.file,
              fileName: a.fileName.trim(),
              mimeType: a.mimeType.toLowerCase(),
              sizeBytes: a.sizeBytes,
              width: a.width ?? null,
              height: a.height ?? null,
            })),
          )
        : null,
    };
  }

  private async bucketKey(documentId: string): Promise<BucketKey | undefined> {
    const cached = this.bucketKeys.get(documentId);
    if (cached) return cached;
    const row = await this.relationalDb
      .selectFrom("buckets")
      .select(["server_id", "channel_id"])
      .where("document_id", "=", documentId)
      .executeTakeFirst();
    if (!row) return undefined;
    const key = { serverId: row.server_id, channelId: row.channel_id };
    this.bucketKeys.set(documentId, key);
    return key;
  }

  /** Inserts the buffered posts and reactions. */
  private async flush(): Promise<void> {
    await this.flushPosts();
    if (this.pendingReactions.length === 0) return;
    const reactions = this.pendingReactions;
    this.pendingReactions = [];
    const messages = await this.relationalDb
      .selectFrom("messages")
      .select(["message_id", "document_id"])
      .where("message_id", "in", [
        ...new Set(reactions.map((reaction) => reaction.message_id)),
      ])
      .execute();
    const bucketOf = new Map(
      messages.map((m) => [m.message_id, m.document_id]),
    );
    const rows = reactions.filter(
      (reaction) => bucketOf.get(reaction.message_id) === reaction.document_id,
    );
    if (rows.length === 0) return;
    await this.relationalDb
      .insertInto("reactions")
      .values(rows)
      .onConflict((oc) =>
        oc.columns(["message_id", "emoji", "user_id"]).doNothing(),
      )
      .execute();
  }

  /** Inserts the buffered posts, and recounts their buckets. */
  private async flushPosts(): Promise<void> {
    if (this.pendingPosts.length === 0) return;
    const rows = this.pendingPosts;
    this.pendingPosts = [];
    const insert = () =>
      this.relationalDb
        .insertInto("messages")
        .values(rows)
        .onConflict((oc) => oc.column("message_id").doNothing())
        .returning("message_id")
        .execute();
    const added = await insert();
    if (added.length < rows.length && (await this.dropCopies(rows)))
      await insert();
    const buckets = [...new Set(rows.map((row) => row.document_id))];
    for (const documentId of buckets) {
      const { count } = await this.relationalDb
        .selectFrom("messages")
        .select((eb) => eb.fn.countAll<number>().as("count"))
        .where("document_id", "=", documentId)
        .executeTakeFirstOrThrow();
      await this.relationalDb
        .updateTable("buckets")
        .set({ message_count: Number(count) })
        .where("document_id", "=", documentId)
        .execute();
    }
  }

  /** Makes room for the archive's messages where a hidden one has their id. */
  private async dropCopies(rows: MessageRow[]): Promise<boolean> {
    const ids = rows
      .filter((row) => !row.server_id.startsWith(UNTRUSTED))
      .map((row) => row.message_id);
    if (ids.length === 0) return false;
    const copies = await this.relationalDb
      .selectFrom("messages")
      .select(["message_id", "document_id"])
      .where("message_id", "in", ids)
      .where("server_id", "like", `${UNTRUSTED}%`)
      .execute();
    for (const copy of copies) {
      for (const table of ["reactions", "messages"] as const) {
        await this.relationalDb
          .deleteFrom(table)
          .where("message_id", "=", copy.message_id)
          .where("document_id", "=", copy.document_id)
          .execute();
      }
    }
    return copies.length > 0;
  }

  /** Deletes the chat servers that only a deleted drive held, with their history. */
  private async removeDrive(driveId: string): Promise<void> {
    const servers = await this.relationalDb
      .selectFrom("servers")
      .select("document_id")
      .where("drive_id", "=", driveId)
      .execute();
    for (const { document_id: serverId } of servers) {
      const holders = (await this.holdersOf?.(serverId)) ?? [];
      const other = holders.find(({ id, isLive }) => isLive && id !== driveId);
      if (other) {
        await this.relationalDb
          .updateTable("servers")
          .set({ drive_id: other.id })
          .where("document_id", "=", serverId)
          .execute();
      } else if (holders.some(({ id }) => id === driveId)) {
        await this.removeServer(serverId, true);
      } else {
        await this.relationalDb
          .deleteFrom("servers")
          .where("document_id", "=", serverId)
          .execute();
      }
    }
    await this.forgetRows(driveId);
  }

  /**
   * Deletes a chat server's message buckets, and the server itself when its
   * drive went first. The rows go at once; the buckets' own deletions arrive
   * later and find nothing left to erase.
   */
  private async removeServer(
    serverId: string,
    deleteServer: boolean,
  ): Promise<void> {
    const buckets = await this.relationalDb
      .selectFrom("buckets")
      .select("document_id")
      .where("server_id", "=", serverId)
      .execute();
    for (const bucket of buckets) {
      await this.forgetRows(bucket.document_id);
      await this.tryDelete(bucket.document_id);
    }
    if (deleteServer) await this.tryDelete(serverId);
    await this.relationalDb
      .deleteFrom("servers")
      .where("document_id", "=", serverId)
      .execute();
  }

  /** Deletes a document, ignoring one that is already gone. */
  private async tryDelete(documentId: string): Promise<void> {
    if (!this.deleteDocument) return;
    try {
      await this.deleteDocument(documentId);
    } catch (error) {
      // Already deleted, or deleted by someone else first.
      if (/not found|does not exist|deleted/i.test(String(error))) return;
      // Its rows are gone, so nothing finds it again: say which one it is.
      console.error(
        `[power-chat] document ${documentId} of a deleted chat is still there:`,
        error,
      );
    }
  }

  onDisconnect(): Promise<void> {
    return Promise.resolve();
  }

  /** One namespace for all drives: every drive's instance shares the rows. */
  static override getNamespace(_driveId: string): string {
    return INDEX_NAMESPACE;
  }

  override async initAndUpgrade(): Promise<void> {
    await up(this.relationalDb);
    await this.verify();
    await this.placeServers();
  }
}
