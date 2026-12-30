/**
 * Who may open the documents that a channel's messages lie in: the grants on
 * its buckets follow the channel's members, its roles and the bans.
 */
import type { Subgraph } from "@powerhousedao/reactor-api";
import { cache, channelKey, withLock } from "../core/cache.js";
import { isMissingTable } from "../core/documents.js";
import type { Tables } from "../core/tables.js";
import type { ReadClient } from "../core/types.js";
import type { Lockouts } from "../lockout.js";
import { endGrantsDue, grantsDue, noteGrantsDue } from "../moderation.js";
import { planBucketAccess } from "../permissions.js";
import type { Servers } from "../places/servers.js";

/** What {@link ChannelGrants} needs of the rest of the chat. */
export type ChannelGrantsDeps = {
  readonly clientsOf: Subgraph["clientsOf"];
  readonly documentPermissionService: Subgraph["documentPermissionService"];
  readonly tables: Pick<Tables, "index" | "moderation">;
  readonly servers: Pick<Servers, "loadServer">;
  readonly lockouts: Pick<Lockouts, "shutOutAmong">;
};

/** Brings the grants on a channel's buckets in line with who may read it. */
export class ChannelGrants {
  constructor(private readonly deps: ChannelGrantsDeps) {}

  /**
   * Mirrors a private channel's access list onto its bucket documents, on a
   * Switchboard with document permissions: each bucket is protected, and the
   * members who may see the channel get READ, so the reactor itself (sync,
   * Connect, the document API) serves those messages to them alone. Nobody
   * gets WRITE: every message still goes through this API. A channel that
   * turns public loses its grants; the archive's protection covers it.
   */
  mirrorChannel(
    read: ReadClient,
    serverId: string,
    channelId: string,
    grantedBy: string,
    bucketIds?: string[],
  ): Promise<void> {
    // One at a time, each with the members as they are by then: a slow one
    // must not give back what a later one took away.
    return withLock(`grants:${channelKey(serverId, channelId)}`, () =>
      this.mirrorChannelLocked(read, serverId, channelId, grantedBy, bucketIds),
    );
  }

  private async mirrorChannelLocked(
    read: ReadClient,
    serverId: string,
    channelId: string,
    grantedBy: string,
    bucketIds?: string[],
  ): Promise<void> {
    const service = this.deps.documentPermissionService;
    if (!service) return;
    const loaded = await this.deps.servers.loadServer(read, serverId);
    let { state } = loaded;
    if (loaded.conversation) {
      // Whom a ban shuts out of a conversation doesn't read its documents
      // past the API either, until the ban is lifted.
      const out = await this.deps.lockouts.shutOutAmong(
        state.members.map((m) => m.id),
      );
      const members = state.members.filter((m) => !out.has(m.id));
      state = { ...state, members };
    }
    const channel = state.channels.find((c) => c.id === channelId);
    let failed = false;
    let buckets = bucketIds;
    if (!buckets) {
      const key = channelKey(serverId, channelId);
      // One pass and one outcome for the conversation and all its buckets.
      const ids = new Set(loaded.conversation ? [serverId] : []);
      // A simultaneous cache cleanup may discover these before our query does.
      for (const id of cache().newBuckets?.get(key) ?? []) ids.add(id);
      try {
        const listed = await this.deps.tables
          .index()
          .selectFrom("buckets")
          .select("document_id")
          .where("server_id", "=", serverId)
          .where("channel_id", "=", channelId)
          .execute();
        const fresh = cache().newBuckets?.get(key);
        for (const { document_id } of listed) {
          ids.add(document_id);
          fresh?.delete(document_id);
        }
        if (fresh?.size === 0) cache().newBuckets?.delete(key);
      } catch (error) {
        // The archive may not exist yet. Still protect every known document,
        // but don't clear the note until we can account for all the buckets.
        failed = true;
        if (!isMissingTable(error))
          console.warn(
            `[power-chat] couldn't list buckets: ${(error as Error).message}`,
          );
      }
      buckets = [...ids];
    }
    for (const bucketId of buckets) {
      try {
        const current = await service.getDocumentPermissions(bucketId);
        const plan = planBucketAccess(state, channel, current);
        if (plan.protect) await service.setDocumentProtection(bucketId, true);
        for (const address of plan.revoke) {
          await service.revokePermission(bucketId, address);
        }
        for (const address of plan.grant) {
          await service.grantPermission(bucketId, address, "READ", grantedBy);
        }
        if (!plan.protect) {
          await service.setDocumentProtection(bucketId, false);
        }
      } catch (error) {
        failed = true;
        console.warn(
          `[power-chat] couldn't set the permissions of bucket ${bucketId}, trying again soon: ${(error as Error).message}`,
        );
      }
    }
    if (failed) this.tryAgain(serverId, channelId);
    else if (!bucketIds) {
      await endGrantsDue(
        await this.deps.tables.moderation(),
        serverId,
        channelId,
      );
      cache().mirrorAgain?.delete(channelKey(serverId, channelId));
    }
  }

  /**
   * Before a change to who may read these channels: should the process end
   * before their grants follow, the next start sees to it.
   */
  async noteChange(serverId: string, channelIds: Set<string>): Promise<void> {
    if (!this.deps.documentPermissionService || channelIds.size === 0) return;
    try {
      await noteGrantsDue(
        await this.deps.tables.moderation(),
        [...channelIds].map((channelId) => ({ serverId, channelId })),
      );
    } catch (error) {
      console.warn(
        `[power-chat] couldn't note whose permissions change: ${(error as Error).message}`,
      );
    }
  }

  /**
   * After it: brings each of them in line, whatever becomes of the others.
   * What fails is tried again until it works.
   */
  async followChange(
    read: ReadClient,
    serverId: string,
    channelIds: Set<string>,
    actor: string,
  ): Promise<void> {
    for (const channelId of channelIds) {
      try {
        await this.mirrorChannel(read, serverId, channelId, actor);
      } catch (error) {
        this.tryAgain(serverId, channelId);
        console.warn(
          `[power-chat] couldn't set the permissions of a channel, trying again soon: ${(error as Error).message}`,
        );
      }
    }
  }

  private tryAgain(serverId: string, channelId: string): void {
    const again = (cache().mirrorAgain ??= new Map<
      string,
      { serverId: string; channelId: string }
    >());
    again.set(channelKey(serverId, channelId), { serverId, channelId });
  }

  private lookupFailed = false;

  /** After a start: what the last one left undone is tried again. */
  async catchUp(): Promise<void> {
    if (!this.deps.documentPermissionService) return;
    try {
      const left = await grantsDue(await this.deps.tables.moderation());
      this.lookupFailed = false;
      for (const { serverId, channelId } of left) {
        this.tryAgain(serverId, channelId);
      }
    } catch (error) {
      this.lookupFailed = true;
      console.warn(
        `[power-chat] couldn't look up which permissions are left to set: ${(error as Error).message}`,
      );
    }
  }

  /** Lets the people in a conversation, and nobody else, read its documents. */
  async mirrorConversation(
    read: ReadClient,
    id: string,
    actor: string,
  ): Promise<void> {
    await this.followChange(read, id, new Set([id]), actor);
  }

  /** Brings grants in line that couldn't be before. */
  async retryMirrors(): Promise<void> {
    if (this.lookupFailed) await this.catchUp();
    const read = this.deps.clientsOf(undefined).read;
    for (const { serverId, channelId } of cache().mirrorAgain?.values() ?? []) {
      try {
        // A retry mustn't clear a new note between the note and the write.
        await withLock(`server:${serverId}`, () =>
          this.mirrorChannel(read, serverId, channelId, "power-chat"),
        );
      } catch (error) {
        console.warn(
          `[power-chat] couldn't set permissions: ${(error as Error).message}`,
        );
      }
    }
  }
}
