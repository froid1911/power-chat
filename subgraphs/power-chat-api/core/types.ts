/**
 * The shapes that the parts of the chat hand to each other: a server as it was
 * read, a message as the app gets it, and what it takes to change a document.
 */
import type { Context } from "@powerhousedao/reactor-api";
import type { PHDocument } from "document-model";
import type { ChatServer } from "../../../document-models/chat-server/index.js";
import type { AttachmentDto } from "../attachments.js";
import type { ConversationState } from "../conversations.js";
import type { ServerState } from "../permissions.js";

export type Clients = Context["clients"];

export type ReadClient = Clients["read"];

/** What it takes to read a server. */
export type Reads = Pick<ReadClient, "get">;

/** What it takes to change a document, in a request or without one. */
export type Changing = {
  read: ReadClient;
  write: {
    execute(
      id: string,
      branch: string,
      actions: Parameters<Clients["write"]["execute"]>[2],
    ): Promise<{ readable: Promise<{ job: unknown }> }>;
  };
};

/** What it takes to store a message, for which a bucket may have to be made. */
export type Storing = {
  read: ReadClient;
  write: {
    execute(...args: Parameters<Changing["write"]["execute"]>): Promise<{
      jobId: string;
      written: Promise<unknown>;
      readable: Promise<{ job: unknown }>;
    }>;
    create(
      document: PHDocument,
      driveId?: string,
    ): Promise<{
      documentId: string;
      written: Promise<unknown>;
      readable: Promise<unknown>;
    }>;
    isDocumentIdTaken(id: string): Promise<boolean>;
  };
};

export type ChatServerDocument = ReturnType<
  typeof ChatServer.utils.createDocument
>;

export type LoadedServer = {
  id: string;
  state: ServerState;
  version: number;
  /** Only a chat server's: a conversation is changed by its own calls. */
  document: ChatServerDocument | null;
  conversation: ConversationState | null;
};

export type ReplyDto = {
  id: string;
  authorId: string;
  authorName: string;
  authorColor: string | null;
  content: string;
  deleted: boolean;
  attachmentCount: number;
};

export type MessageDto = {
  id: string;
  serverId: string;
  channelId: string;
  bucketId: string;
  authorId: string;
  authorName: string;
  authorColor: string | null;
  content: string;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  replyToId: string | null;
  reply: ReplyDto | null;
  reactions: Array<{ emoji: string; count: number; userIds: string[] }>;
  attachments: AttachmentDto[];
};

export type MessageRow = {
  message_id: string;
  document_id: string;
  server_id: string;
  channel_id: string;
  author_id: string;
  author_name: string;
  author_color: string | null;
  content: string;
  created_at: string;
  edited_at: string | null;
  deleted: boolean;
  reply_to_id: string | null;
  attachments: string | null;
};

export type OpenBucket = {
  bucketId: string;
  sequence: number;
  count: number;
  capacity: number;
};
