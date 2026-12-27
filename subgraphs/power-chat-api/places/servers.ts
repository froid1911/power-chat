/**
 * Chat servers and conversations as documents: reading them, telling them
 * apart, and whether they are still there.
 */
import { ForbiddenError, type Subgraph } from "@powerhousedao/reactor-api";
import { GraphQLError } from "graphql";
import {
  ChatServer,
  chatServerUpgradeManifest,
} from "../../../document-models/chat-server/index.js";
import { Conversation } from "../../../document-models/conversation/index.js";
import { ARCHIVE_DRIVE_SLUG } from "../../../processors/message-index/config.js";
import { asServer, CONVERSATION_TYPE } from "../conversations.js";
import { cache } from "../core/cache.js";
import { isMarkedDeleted, isNotThere } from "../core/documents.js";
import type { LoadedServer, ReadClient, Reads } from "../core/types.js";
import type { ServerState } from "../permissions.js";

/** How old a server may be that live events go by. */
const GLANCE_MS = 3000;

/** What {@link Servers} needs of the rest of the chat. */
export type ServersDeps = {
  readonly clientsOf: Subgraph["clientsOf"];
};

/** Reads servers and conversations. */
export class Servers {
  constructor(private readonly deps: ServersDeps) {}

  async loadServer(read: Reads, serverId: string): Promise<LoadedServer> {
    const document = await read.get(serverId).catch((error: unknown) => {
      if (!isNotThere(error)) throw error;
      throw new GraphQLError("This chat was deleted.", {
        extensions: { code: "CHAT_DELETED" },
      });
    });
    if (Conversation.utils.isDocumentOfType(document)) {
      const conversation = document.state.global;
      return {
        id: document.header.id,
        state: asServer(document.header.id, conversation),
        version: chatServerUpgradeManifest.latestVersion,
        document: null,
        conversation,
      };
    }
    if (!ChatServer.utils.isDocumentOfType(document)) {
      throw new GraphQLError("The document is not a chat server.", {
        extensions: { code: "NOT_A_CHAT_SERVER" },
      });
    }
    const version =
      (document.state as { document?: { version?: number } }).document
        ?.version ?? 1;
    return {
      id: document.header.id,
      state: document.state.global,
      version,
      document,
      conversation: null,
    };
  }

  /**
   * Moves a server to the latest Chat Server version before it changes, so
   * the latest rules apply to the change: from version 2, member names are
   * unique. The upgrade keeps the state as it is.
   */
  async upgradeServer(
    write: {
      upgradeDocument(id: string, toVersion?: number): Promise<unknown>;
    },
    serverId: string,
    version: number,
  ): Promise<void> {
    const latest = chatServerUpgradeManifest.latestVersion;
    if (version >= latest) return;
    await write.upgradeDocument(serverId, latest);
  }

  /** A document, or null once it is deleted; any other failure is one. */
  async documentOrNull(id: string) {
    try {
      const document = await this.deps.clientsOf(undefined).read.get(id);
      return isMarkedDeleted(document) ? null : document;
    } catch (error) {
      if (isNotThere(error)) return null;
      throw error;
    }
  }

  /** The chat drive a server lives in, or undefined when it has none. */
  async serverDriveId(
    read: ReadClient,
    serverId: string,
  ): Promise<string | undefined> {
    const drives = (cache().serverDrives ??= new Map<string, string>());
    const known = drives.get(serverId);
    if (known) return known;
    const parents = await read.getIncomingRelationships(serverId, "child");
    const drive = parents.results.find((doc) =>
      doc.header.documentType.endsWith("-drive"),
    );
    if (drive) drives.set(serverId, drive.header.id);
    return drive?.header.id;
  }

  /**
   * Whether the API itself made a document: it is in the archive drive, where
   * nobody else can write. Anyone may create one of any type elsewhere, and
   * have it claim to be a channel's or someone's conversation.
   */
  async isArchived(read: ReadClient, documentId: string): Promise<boolean> {
    const known = (cache().archived ??= new Set<string>());
    if (known.has(documentId)) return true;
    const archive = await read
      .resolveIdOrSlug(ARCHIVE_DRIVE_SLUG)
      .catch(() => undefined);
    if (!archive) return false;
    const parents = await read.getIncomingRelationships(documentId, "child");
    const is = parents.results.some((doc) => doc.header.id === archive);
    if (is) known.add(documentId);
    return is;
  }

  /** Whether an id is a conversation's; asked of the document once. */
  async isConversation(read: ReadClient, id: string): Promise<boolean> {
    const known = (cache().conversationIds ??= new Map<string, boolean>());
    const before = known.get(id);
    if (before !== undefined) return before;
    let type: string;
    try {
      type = (await read.get(id)).header.documentType;
    } catch (error) {
      // Not there: the checks that follow say so. Any other failure must not
      // make a conversation pass for a server.
      if (isNotThere(error)) return false;
      throw error;
    }
    if (type !== CONVERSATION_TYPE) {
      known.set(id, false);
      return false;
    }
    if (!(await this.isArchived(read, id))) {
      throw new ForbiddenError("to use this conversation");
    }
    known.set(id, true);
    return true;
  }

  /** Whether a document is there. Only what the reactor says is gone isn't, and no failure to look. */
  async isThere(id: string): Promise<boolean> {
    try {
      await this.deps.clientsOf(undefined).read.get(id);
      return true;
    } catch (error) {
      return !/document (not found|\S{20,} (not found|was deleted|has been deleted))/i.test(
        String(error),
      );
    }
  }

  /**
   * A server or conversation for deciding who gets a live event: read once
   * for all the windows that are open, at most every few seconds, and again
   * after it changed.
   */
  glance(serverId: string): Promise<LoadedServer> {
    const glances = (cache().glances ??= new Map<
      string,
      { at: number; server: Promise<LoadedServer> }
    >());
    const known = glances.get(serverId);
    if (known && Date.now() - known.at < GLANCE_MS) return known.server;
    const glance = {
      at: Date.now(),
      server: this.loadServer(this.deps.clientsOf(undefined).read, serverId),
    };
    glances.delete(serverId);
    glances.set(serverId, glance);
    glance.server.catch(() => {
      if (glances.get(serverId) === glance) glances.delete(serverId);
    });
    for (const oldest of glances.keys()) {
      if (glances.size <= 2000) break;
      glances.delete(oldest);
    }
    return glance.server;
  }

  /** A chat as it is right now; null once it is deleted. */
  async chatNow(serverId: string): Promise<ServerState | null> {
    try {
      const { read } = this.deps.clientsOf(undefined);
      const { state, document } = await this.loadServer(read, serverId);
      return isMarkedDeleted(document) ? null : state;
    } catch (error) {
      if (await this.isThere(serverId)) throw error;
      return null;
    }
  }

  /** Whether a chat is certainly gone, and not only out of reach. */
  async isChatGone(serverId: string): Promise<boolean> {
    if (!(await this.isThere(serverId))) return true;
    return isMarkedDeleted(
      await this.deps.clientsOf(undefined).read.get(serverId),
    );
  }
}
