/**
 * The documents that messages lie in: a channel has one open bucket at a time,
 * and a full one is sealed.
 */
import { GraphQLError } from "graphql";
import { MessageBucket } from "../../../document-models/message-bucket/index.js";
import {
  ARCHIVE_DRIVE_SLUG,
  BUCKET_CAPACITY,
} from "../../../processors/message-index/config.js";
import type { ChannelGrants } from "../access/channel-grants.js";
import { ArchiveDeletedError } from "../archive.js";
import { cache, channelKey, withLock } from "../core/cache.js";
import type { Tables } from "../core/tables.js";
import { now } from "../core/time.js";
import type { OpenBucket, Storing } from "../core/types.js";
import type { ArchiveDrive } from "../places/archive-drive.js";
import type { Servers } from "../places/servers.js";

/** What {@link Buckets} needs of the rest of the chat. */
export type BucketsDeps = {
  readonly tables: Pick<Tables, "index">;
  readonly servers: Pick<Servers, "isArchived">;
  readonly archive: Pick<ArchiveDrive, "archiveDriveId">;
  readonly grants: Pick<ChannelGrants, "mirrorChannel">;
};

/** Makes buckets, and finds room in them. */
export class Buckets {
  constructor(private readonly deps: BucketsDeps) {}

  async createBucket(
    clients: Storing,
    serverId: string,
    channelId: string,
    channelName: string,
    sequence: number,
  ): Promise<string> {
    const archive = await this.deps.archive
      .archiveDriveId(clients)
      .catch((error: Error) => {
        if (error instanceof ArchiveDeletedError) throw error;
        console.warn(
          `[power-chat] couldn't set up the archive drive: ${error.message}`,
        );
        throw new GraphQLError(
          `Messages can't be stored: Power Chat's archive drive (${ARCHIVE_DRIVE_SLUG}) couldn't be set up. ${error.message}`,
          { extensions: { code: "ARCHIVE_UNAVAILABLE" } },
        );
      });
    const document = await clients.read.newDocument(
      "powerchat/message-bucket",
      { name: `#${channelName} · bucket ${sequence}` },
    );
    const created = await clients.write.create(document, archive);
    await created.written;
    return created.documentId;
  }

  /** What the index lists by now is no longer kept here, of any channel. */
  private async forgetListed(): Promise<void> {
    const fresh = cache().newBuckets;
    const ids = [...(fresh?.values() ?? [])].flatMap((set) => [...set]);
    if (!fresh || ids.length === 0) return;
    const listed = await this.deps.tables
      .index()
      .selectFrom("buckets")
      .select(["document_id", "server_id", "channel_id"])
      .where("document_id", "in", ids)
      .execute();
    for (const { document_id, server_id, channel_id } of listed) {
      const key = channelKey(server_id, channel_id);
      fresh.get(key)?.delete(document_id);
      if (fresh.get(key)?.size === 0) fresh.delete(key);
    }
  }

  /** The bucket the next message of a channel goes to, opening one when needed. */
  async reserveSlot(
    clients: Storing,
    serverId: string,
    channelId: string,
    channelName: string,
  ): Promise<OpenBucket> {
    const key = channelKey(serverId, channelId);
    return withLock(`channel:${key}`, async () => {
      const open = cache().open.get(key);
      if (open && open.count < open.capacity) {
        open.count += 1;
        return open;
      }
      let sequence = 0;
      let full = open?.bucketId;
      if (open) {
        sequence = open.sequence + 1;
      } else {
        const latest = await this.deps.tables
          .index()
          .selectFrom("buckets")
          .selectAll()
          .where("server_id", "=", serverId)
          .where("channel_id", "=", channelId)
          .orderBy("sequence", "desc")
          .limit(1)
          .executeTakeFirst();
        if (
          latest &&
          !latest.sealed &&
          (await this.deps.servers.isArchived(clients.read, latest.document_id))
        ) {
          const doc = await clients.read.get(latest.document_id);
          if (MessageBucket.utils.isDocumentOfType(doc)) {
            const state = doc.state.global;
            if (!state.sealed && state.messages.length < state.capacity) {
              const resumed = {
                bucketId: latest.document_id,
                sequence: latest.sequence,
                count: state.messages.length + 1,
                capacity: state.capacity,
              };
              cache().open.set(key, resumed);
              return resumed;
            }
            if (!state.sealed) full = latest.document_id;
          }
        }
        sequence = latest ? Math.max(latest.sequence + 1, 0) : 0;
      }
      if (full) {
        // Seal the full bucket; nothing waits on it.
        void clients.write
          .execute(full, "main", [
            MessageBucket.actions.sealBucket({ sealedAt: now() }),
          ])
          .catch(() => undefined);
      }
      const bucketId = await this.createBucket(
        clients,
        serverId,
        channelId,
        channelName,
        sequence,
      );
      const opening = await clients.write.execute(bucketId, "main", [
        MessageBucket.actions.initBucket({
          serverId,
          channelId,
          sequence,
          capacity: BUCKET_CAPACITY,
          openedAt: now(),
        }),
      ]);
      await opening.written;
      // Once per bucket, and no reason to refuse a message.
      await this.forgetListed().catch(() => undefined);
      // Known here until the index lists it: someone may leave meanwhile.
      const newBuckets = (cache().newBuckets ??= new Map<
        string,
        Set<string>
      >());
      newBuckets.set(
        key,
        (newBuckets.get(key) ?? new Set<string>()).add(bucketId),
      );
      // A private channel's new bucket is protected before any message lands.
      await this.deps.grants.mirrorChannel(
        clients.read,
        serverId,
        channelId,
        "power-chat",
        [bucketId],
      );
      const fresh = {
        bucketId,
        sequence,
        count: 1,
        capacity: BUCKET_CAPACITY,
      };
      cache().open.set(key, fresh);
      return fresh;
    });
  }
}
