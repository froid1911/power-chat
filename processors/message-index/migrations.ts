import type { IRelationalDb } from "@powerhousedao/reactor-browser";
import { namespaceSchemaOf } from "@powerhousedao/shared/processors";
import { sql } from "kysely";
import { wordsOfContent } from "./words.js";

/**
 * The message index. Each table has a `document_id` column (the bucket), so
 * deleting a bucket deletes its rows.
 */
export async function up(db: IRelationalDb<any>): Promise<void> {
  await db.schema
    .createTable("index_progress")
    .addColumn("document_id", "varchar(255)", (col) => col.primaryKey())
    .addColumn("index_version", "integer", (col) => col.notNull())
    .addColumn("revision", "integer", (col) => col.notNull())
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("buckets")
    .addColumn("document_id", "varchar(255)", (col) => col.primaryKey())
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("sequence", "integer", (col) => col.notNull())
    .addColumn("capacity", "integer", (col) => col.notNull())
    .addColumn("message_count", "integer", (col) => col.notNull().defaultTo(0))
    .addColumn("sealed", "boolean", (col) => col.notNull().defaultTo(false))
    .addColumn("opened_at", "varchar(32)", (col) => col.notNull())
    .addColumn("sealed_at", "varchar(32)")
    .ifNotExists()
    .execute();

  await db.schema
    .createIndex("buckets_channel_sequence")
    .ifNotExists()
    .on("buckets")
    .columns(["channel_id", "sequence"])
    .execute();

  await db.schema
    .createTable("messages")
    .addColumn("message_id", "varchar(255)", (col) => col.primaryKey())
    .addColumn("document_id", "varchar(255)", (col) => col.notNull())
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("author_id", "varchar(255)", (col) => col.notNull())
    .addColumn("author_name", "varchar(255)", (col) => col.notNull())
    .addColumn("author_color", "varchar(32)")
    .addColumn("content", "text", (col) => col.notNull())
    .addColumn("created_at", "varchar(32)", (col) => col.notNull())
    .addColumn("edited_at", "varchar(32)")
    .addColumn("deleted", "boolean", (col) => col.notNull().defaultTo(false))
    .addColumn("reply_to_id", "varchar(255)")
    .ifNotExists()
    .execute();

  // Keyset paging: the newest page of a channel, then the page before a cursor.
  await db.schema
    .createIndex("messages_channel_time")
    .ifNotExists()
    .on("messages")
    .columns(["channel_id", "created_at", "message_id"])
    .execute();

  await db.schema
    .createIndex("messages_document")
    .ifNotExists()
    .on("messages")
    .column("document_id")
    .execute();

  // Full-text search in older versions, which may run beside this one.
  await db.schema
    .createIndex("messages_search")
    .ifNotExists()
    .on("messages")
    .using("gin")
    .expression(sql`to_tsvector('simple', content)`)
    .execute();

  // What waits for someone: answers to them, and messages that may name them.
  // Few messages are either, so these are small.
  await db.schema
    .createIndex("messages_replies")
    .ifNotExists()
    .on("messages")
    .columns(["channel_id", "created_at"])
    .where(sql.ref("reply_to_id"), "is not", null)
    .execute();
  await db.schema
    .createIndex("messages_naming")
    .ifNotExists()
    .on("messages")
    .columns(["channel_id", "created_at"])
    .where(sql<boolean>`content like '%@%'`)
    .execute();

  // The newest matches of a search, without sorting all of them.
  await db.schema
    .createIndex("messages_server_time")
    .ifNotExists()
    .on("messages")
    .columns(["server_id", "created_at"])
    .execute();

  // Which drive each chat server lives in, so deleting a drive can delete
  // the server and its history.
  await db.schema
    .createTable("servers")
    .addColumn("document_id", "varchar(255)", (col) => col.primaryKey())
    .addColumn("drive_id", "varchar(255)", (col) => col.notNull())
    .ifNotExists()
    .execute();

  await db.schema
    .createIndex("servers_drive")
    .ifNotExists()
    .on("servers")
    .column("drive_id")
    .execute();

  await db.schema
    .createTable("reactions")
    .addColumn("message_id", "varchar(255)", (col) => col.notNull())
    .addColumn("emoji", "varchar(64)", (col) => col.notNull())
    .addColumn("user_id", "varchar(255)", (col) => col.notNull())
    .addColumn("document_id", "varchar(255)", (col) => col.notNull())
    .addPrimaryKeyConstraint("reactions_pk", ["message_id", "emoji", "user_id"])
    .ifNotExists()
    .execute();

  // Direct conversations and groups (1.10.0).
  await db.schema
    .createTable("conversations")
    .addColumn("document_id", "varchar(255)", (col) => col.primaryKey())
    .addColumn("kind", "varchar(16)", (col) => col.notNull())
    .addColumn("name", "varchar(255)")
    .addColumn("created_by", "varchar(255)", (col) => col.notNull())
    .addColumn("created_at", "varchar(32)", (col) => col.notNull())
    .ifNotExists()
    .execute();
  await db.schema
    .createTable("participants")
    .addColumn("document_id", "varchar(255)", (col) => col.notNull())
    .addColumn("user_id", "varchar(255)", (col) => col.notNull())
    .addColumn("name", "varchar(255)", (col) => col.notNull())
    .addColumn("avatar_color", "varchar(32)")
    .addColumn("joined_at", "varchar(32)", (col) => col.notNull())
    .addPrimaryKeyConstraint("participants_pk", ["document_id", "user_id"])
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("participants_user")
    .ifNotExists()
    .on("participants")
    .column("user_id")
    .execute();

  // Files sent with a message (1.1.0). Indexes made before keep their rows
  // and gain the column.
  // A raw statement isn't namespaced for us: name the namespace's table.
  const schema = namespaceSchemaOf(db);
  const messages = schema ? sql.id(schema, "messages") : sql.id("messages");
  // Buckets indexed before 1.10.0 are looked up in the archive once.
  const buckets = schema ? sql.id(schema, "buckets") : sql.id("buckets");
  await sql`alter table ${buckets} add column if not exists verified boolean not null default false`.execute(
    db,
  );
  await sql`alter table ${messages} add column if not exists attachments text`.execute(
    db,
  );
}

/**
 * The index for full-text search over every message ever posted. Not part of
 * `up`, which everything waits for: old messages take a moment, and a search
 * finds them without it too, only slower.
 */
export async function indexWords(db: IRelationalDb<any>): Promise<void> {
  await db.schema
    .createIndex("messages_words")
    .ifNotExists()
    .on("messages")
    .using("gin")
    .expression(wordsOfContent)
    .execute();
}
