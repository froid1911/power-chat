import type { ColumnType } from "kysely";

export type Generated<T> =
  T extends ColumnType<infer S, infer I, infer U>
    ? ColumnType<S, I | undefined, U>
    : ColumnType<T, T | undefined, T>;

export interface BucketsTable {
  capacity: number;
  channel_id: string;
  document_id: string;
  message_count: Generated<number>;
  opened_at: string;
  sealed: Generated<boolean>;
  sealed_at: string | null;
  sequence: number;
  server_id: string;
  /** Whether it was found in the archive drive; see `UNTRUSTED`. */
  verified: Generated<boolean>;
}

export interface MessagesTable {
  author_color: string | null;
  author_id: string;
  author_name: string;
  channel_id: string;
  content: string;
  created_at: string;
  deleted: Generated<boolean>;
  document_id: string;
  edited_at: string | null;
  message_id: string;
  reply_to_id: string | null;
  server_id: string;
  /** The message's files as JSON, see `IndexedAttachment`; null without files. */
  attachments: string | null;
}

/** One file of a message, as the index keeps it. */
export interface IndexedAttachment {
  id: string;
  ref: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
}

export interface ReactionsTable {
  document_id: string;
  emoji: string;
  message_id: string;
  user_id: string;
}

export interface ServersTable {
  document_id: string;
  drive_id: string;
}

/** Direct conversations and groups. */
export interface ConversationsTable {
  document_id: string;
  kind: "DIRECT" | "GROUP";
  name: string | null;
  created_by: string;
  created_at: string;
}

/** Who is in which conversation, to find a person's own. */
export interface ParticipantsTable {
  document_id: string;
  user_id: string;
  name: string;
  avatar_color: string | null;
  joined_at: string;
}

export interface DB {
  index_progress: {
    document_id: string;
    index_version: number;
    revision: number;
  };
  conversations: ConversationsTable;
  participants: ParticipantsTable;
  buckets: BucketsTable;
  messages: MessagesTable;
  reactions: ReactionsTable;
  servers: ServersTable;
}
