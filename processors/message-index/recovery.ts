import type { IProcessorHostModule } from "@powerhousedao/reactor-browser";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import type { OperationWithContext, PHDocumentHeader } from "document-model";
import { BUCKET_TYPE, CONVERSATION_TYPE, DRIVE_TYPE } from "./config.js";
import { indexWords } from "./migrations.js";
import { patiently } from "./patience.js";
import { MessageIndex } from "./processor.js";
import type { DB } from "./schema.js";
import { indexFailed } from "./trouble.js";

// Bump only when existing documents must be indexed again, after additive migrations.
const INDEX_VERSION = 1;
const types = [CONVERSATION_TYPE, BUCKET_TYPE, DRIVE_TYPE];

type View = {
  findByType(
    type: string,
    view: { branch: string; scopes: string[] },
    paging: { cursor: string; limit: number },
  ): Promise<{
    results: { header: PHDocumentHeader }[];
    nextCursor?: string | null;
  }>;
  exists(ids: string[], mode: "LiveOnly"): Promise<boolean[]>;
  appliedThrough?: number;
  initialized?: boolean;
  failedItem?: unknown;
  loadState?(): Promise<number | undefined>;
  watermark?: {
    refresh(): Promise<number>;
    status(): { head: number; settledThrough: number; indexHead?: number };
  };
};

export class RecoveringMessageIndex extends MessageIndex {
  private view!: View;
  private read!: IProcessorHostModule["read"];
  private queue = Promise.resolve();
  private stopped = false;
  recovery = Promise.resolve();

  start(module: IProcessorHostModule) {
    this.view = module.getReadModel<View>("document-view");
    this.read = module.read;
    // In the queue, as no message can be written while it is built.
    this.enqueue(() => indexWords(this.relationalDb)).catch((error) =>
      console.error("[power-chat] search stays slow until a restart:", error),
    );
    this.recovery = patiently(() => this.catchUp());
    this.recovery.catch((error) => {
      console.error("[power-chat] message index recovery failed:", error);
      indexFailed(error);
    });
  }

  // The host serializes deliveries. Let one document's recovery at a time
  // join the same queue, so live posts needn't wait for the whole archive.
  private enqueue(work: () => Promise<void>) {
    const run = this.queue.then(work);
    this.queue = run.catch(() => undefined);
    return run;
  }

  override async onDisconnect() {
    this.stopped = true;
    await this.queue;
  }

  override async clear() {
    await this.recovery.catch(() => undefined);
    await super.clear();
    await this.catchUp();
  }

  private async revision(id: string) {
    const row = await this.relationalDb
      .selectFrom("index_progress")
      .select("revision")
      .where("document_id", "=", id)
      .where("index_version", "=", INDEX_VERSION)
      .executeTakeFirst();
    return row?.revision ?? 0;
  }

  private async viewCaughtUp(): Promise<boolean> {
    if (this.view.initialized === false || this.view.failedItem !== undefined)
      return false;
    if (!this.view.watermark) return true;
    const settled = await this.view.watermark.refresh();
    const { head, indexHead } = this.view.watermark.status();
    const target = Math.max(settled, indexHead ?? head);
    const persisted = (await this.view.loadState?.()) ?? 0;
    const applied = Math.max(this.view.appliedThrough ?? 0, persisted);
    return applied >= target;
  }

  private async save(
    id: string,
    revision: number,
    db: IRelationalDb<DB> = this.relationalDb,
  ) {
    const progress = { index_version: INDEX_VERSION, revision };
    await db
      .insertInto("index_progress")
      .values({ document_id: id, ...progress })
      .onConflict((oc) => oc.column("document_id").doUpdateSet(progress))
      .execute();
  }

  private async fill(
    documentId: string,
    documentType: string,
    sinceRevision: number,
    through: number,
  ) {
    const context = {
      documentId,
      documentType,
      branch: "main",
      scope: "global",
      ordinal: 0,
    };
    const entries: OperationWithContext[] = [];
    let cursor = "";
    do {
      const page = await this.read.getOperations(
        documentId,
        { branch: "main", scopes: ["global"] },
        { sinceRevision },
        { cursor, limit: 500 },
      );
      for (const operation of page.results) {
        if (operation.index !== sinceRevision + entries.length)
          throw new Error(`Gap in message index history for ${documentId}`);
        entries.push({ operation, context });
      }
      cursor = page.nextCursor ?? "";
    } while (cursor);
    if (entries.length < through - sinceRevision)
      throw new Error(`Incomplete message index history for ${documentId}`);
    await this.replay(entries, (db) =>
      this.save(documentId, sinceRevision + entries.length, db),
    );
  }

  override async onOperations(operations: OperationWithContext[]) {
    try {
      await this.take(operations);
    } catch (error) {
      // The host gives it nothing more after this, until it is retried.
      indexFailed(error);
      throw error;
    }
  }

  private take(operations: OperationWithContext[]) {
    return this.enqueue(() =>
      patiently(async () => {
        const heads = new Map<string, number>();
        const pending: OperationWithContext[] = [];
        const flush = async () => {
          const batch = pending.splice(0);
          const saved = [...heads];
          heads.clear();
          if (!batch.length && !saved.length) return;
          await this.replay(batch, async (db) => {
            for (const [id, revision] of saved)
              await this.save(id, revision, db);
          });
        };
        for (const entry of operations) {
          const {
            context: { documentId: id, documentType: type, scope, branch },
            operation,
          } = entry;
          if (branch !== "main") continue;
          const actionType = operation.action.type;
          if (
            !operation.deniedReason &&
            (actionType === "DELETE_DOCUMENT" ||
              actionType === "PURGE_DOCUMENT")
          ) {
            await flush();
            await super.onOperations([entry]);
            continue;
          }
          if (scope === "global" && types.includes(type)) {
            const next = heads.get(id) ?? (await this.revision(id));
            if (operation.index < next) continue;
            if (operation.index > next) {
              // A live change overtook the scan. Include it in the same transaction.
              await flush();
              // Asked first: caught up only after the look, the view may know it now.
              const settled = await this.viewCaughtUp();
              if (!(await this.view.exists([id], "LiveOnly"))[0]) {
                if (settled) continue;
                throw new Error(`Document view is behind while filling ${id}`);
              }
              await this.fill(id, type, next, operation.index + 1);
              continue;
            }
            heads.set(id, operation.index + 1);
          }
          pending.push(entry);
        }
        await flush();
      }),
    );
  }

  private async catchUp() {
    const db = this.relationalDb;
    const rows = await db
      .selectFrom("index_progress")
      .selectAll()
      .where("index_version", "=", INDEX_VERSION)
      .execute();
    const heads = new Map(rows.map((row) => [row.document_id, row.revision]));
    const failures: unknown[] = [];
    for (const type of types) {
      // Pages are offsets ordered by last change. Repeat a multi-page scan
      // until edits between pages no longer turn up an unseen document.
      const seen = new Set<string>();
      let previous;
      do {
        previous = seen.size;
        let cursor = "";
        let pages = 0;
        do {
          if (this.stopped) return;
          const page = await this.view.findByType(
            type,
            { branch: "main", scopes: ["header"] },
            { cursor, limit: 500 },
          );
          pages++;
          for (const { header } of page.results) {
            const id = header.id;
            if (seen.has(id)) continue;
            seen.add(id);
            const end = header.revision.global ?? 0;
            if ((heads.get(id) ?? 0) >= end) continue;
            if (this.stopped) return;
            await this.enqueue(async () => {
              const next = await this.revision(id);
              if (next < end && (await this.view.exists([id], "LiveOnly"))[0])
                await this.fill(id, type, next, end);
            }).catch((error) => failures.push(error));
          }
          cursor = page.nextCursor ?? "";
        } while (cursor);
        if (pages === 1) break;
      } while (seen.size > previous);
    }

    if (this.stopped) return;
    await this.cleanUp();
    if (failures.length)
      throw new AggregateError(failures, "Message index recovery incomplete");
  }

  private async missing(ids: string[]) {
    const missing = new Set<string>();
    for (let offset = 0; offset < ids.length; offset += 500) {
      const batch = ids.slice(offset, offset + 500);
      const live = await this.view.exists(batch, "LiveOnly");
      for (const [i, id] of batch.entries()) {
        if (live[i] === false) missing.add(id);
      }
    }
    return missing;
  }

  // A missing snapshot is enough to hide rows, never to dispatch deletions.
  // Only an actual deletion delivered by the host can do that.
  private async cleanUp() {
    if (!(await this.viewCaughtUp())) return;
    const db = this.relationalDb;
    await this.enqueue(() => this.placeServers());
    const servers = await db.selectFrom("servers").selectAll().execute();
    const buckets = await db
      .selectFrom("buckets")
      .select(["document_id", "server_id", "verified"])
      .execute();
    const conversations = await db
      .selectFrom("conversations")
      .select("document_id")
      .execute();
    const tracked = await db
      .selectFrom("index_progress")
      .select("document_id")
      .execute();
    const missing = await this.missing([
      ...new Set([
        ...servers.flatMap((row) => [row.drive_id, row.document_id]),
        ...buckets.filter((row) => row.verified).map((row) => row.server_id),
        ...buckets.map((row) => row.document_id),
        ...conversations.map((row) => row.document_id),
        ...tracked.map((row) => row.document_id),
      ]),
    ]);
    const orphaned = new Set<string>();
    for (const { document_id: serverId, drive_id: driveId } of servers) {
      if (!missing.has(driveId)) continue;
      const holders = (await this.holdersOf?.(serverId)) ?? [];
      if (holders.some(({ id }) => id === driveId)) orphaned.add(serverId);
    }
    for (const serverId of orphaned) missing.add(serverId);
    for (const bucket of buckets) {
      if (bucket.verified && missing.has(bucket.server_id))
        missing.add(bucket.document_id);
    }
    const toForget = [
      ...new Set([
        ...servers.map((row) => row.document_id),
        ...buckets.map((row) => row.document_id),
        ...conversations.map((row) => row.document_id),
        ...tracked.map((row) => row.document_id),
      ]),
    ];
    for (const documentId of toForget) {
      if (this.stopped) return;
      if (missing.has(documentId))
        await this.enqueue(() => this.forgetRows(documentId));
    }
  }
}
