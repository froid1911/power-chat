/**
 * The drive that holds every chat's messages, "power-chat-archive". It is made
 * with the first message, and only this package may write in it.
 */
import type { Subgraph } from "@powerhousedao/reactor-api";
import { setDriveIcon } from "@powerhousedao/shared/document-drive";
import type { PHDocument } from "document-model";
import { archiveIconToSet } from "../../../editors/power-chat/kit/app-icon.js";
import {
  ARCHIVE_DRIVE_NAME,
  ARCHIVE_DRIVE_SLUG,
} from "../../../processors/message-index/config.js";
import {
  type ArchiveDeps,
  type ArchiveReads,
  openArchive,
} from "../archive.js";
import { keepValue, keptValue } from "../conversations.js";
import { cache, withLock } from "../core/cache.js";
import { isNotThere } from "../core/documents.js";
import type { Tables } from "../core/tables.js";
import type { Storing } from "../core/types.js";
import type { Servers } from "./servers.js";

/** What {@link ArchiveDrive} needs of the rest of the chat. */
export type ArchiveDriveDeps = {
  readonly documentPermissionService: Subgraph["documentPermissionService"];
  readonly tables: Pick<Tables, "personal">;
  readonly servers: Pick<Servers, "documentOrNull">;
  readonly reactorClient: Subgraph["reactorClient"];
};

/** Finds the archive drive, or makes it. */
export class ArchiveDrive {
  constructor(private readonly deps: ArchiveDriveDeps) {}

  /**
   * The archive drive that holds every Message Bucket. A project that
   * installs this package doesn't declare it, so the first write creates it;
   * the Message Index processor attaches to it by its slug.
   */
  async archiveDriveId(clients: Storing): Promise<string> {
    const id = await this.resolveArchive(clients);
    // Once per process, so an archive someone else made gets both too.
    if (cache().archiveTended !== id) {
      // Raw reads of the archive would bypass private channels: only
      // Switchboard reads it, so it is protected where permissions exist.
      try {
        await this.deps.documentPermissionService?.setDocumentProtection(
          id,
          true,
        );
        cache().archiveTended = id;
      } catch (error) {
        console.warn(
          `[power-chat] couldn't protect the archive drive: ${(error as Error).message}`,
        );
      }
      try {
        await this.giveIcon(
          clients,
          await clients.read.get(id),
          archiveIconToSet,
        );
      } catch {
        // The tile keeps Connect's default.
      }
    }
    return id;
  }

  archiveReads({ read }: Pick<Storing, "read">): ArchiveReads {
    return {
      find: async () => {
        let id: string;
        try {
          id = await read.resolveIdOrSlug(ARCHIVE_DRIVE_SLUG);
        } catch (error) {
          if (isNotThere(error)) return null;
          throw error;
        }
        return (await this.deps.servers.documentOrNull(id)) === null
          ? null
          : id;
      },
      kept: async () => keptValue(await this.deps.tables.personal(), "archive"),
      // A query may not touch its request's write client, not even to ask this.
      wasThere: (id) => this.deps.reactorClient.write.isDocumentIdTaken(id),
    };
  }

  /** Finds the archive drive, creating it when there never was one. */
  private resolveArchive(clients: Storing): Promise<string> {
    const { read, write } = clients;
    const deps: ArchiveDeps = {
      ...this.archiveReads(clients),
      create: async () => {
        // The slug goes in the header before the drive is created: the
        // processor host reads a drive's header once, when the drive appears.
        const drive = await read.newDocument("powerhouse/document-drive", {
          name: ARCHIVE_DRIVE_NAME,
        });
        drive.header.slug = ARCHIVE_DRIVE_SLUG;
        const created = await write.create(drive);
        await created.readable;
        return created.documentId;
      },
      keep: async (id) =>
        keepValue(await this.deps.tables.personal(), "archive", id),
    };
    return withLock("archive-drive", () =>
      openArchive(deps, ARCHIVE_DRIVE_SLUG),
    );
  }

  /**
   * Gives a drive an icon when `pick` returns one. Only document drives carry
   * an icon; a refusal leaves the default tile, which isn't worth failing for.
   */
  async giveIcon(
    clients: Storing,
    drive: PHDocument,
    pick: (current: string | null | undefined) => string | null,
  ): Promise<void> {
    if (drive.header.documentType !== "powerhouse/document-drive") return;
    const state = drive.state as { global?: { icon?: string | null } };
    const icon = pick(state.global?.icon);
    if (!icon) return;
    try {
      const handle = await clients.write.execute(drive.header.id, "main", [
        setDriveIcon({ icon }),
      ]);
      await handle.written;
    } catch (error) {
      // The tile keeps Connect's default; say why, so it can be fixed.
      console.warn(
        `[power-chat] couldn't set the icon of drive ${drive.header.id}: ${(error as Error).message}`,
      );
    }
  }
}
