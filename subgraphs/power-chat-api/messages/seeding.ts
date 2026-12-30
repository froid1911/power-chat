/** Fills a server with messages nobody wrote, to try out how it scales. */
import { type Context, ForbiddenError } from "@powerhousedao/reactor-api";
import { generateId } from "document-model";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { MessageBucket } from "../../../document-models/message-bucket/index.js";
import { BUCKET_CAPACITY } from "../../../processors/message-index/config.js";
import type { Access } from "../access/access.js";
import type { Callers } from "../access/callers.js";
import { cache, channelKey } from "../core/cache.js";
import { serverUpdated } from "../core/events.js";
import type { Tables } from "../core/tables.js";
import { ms, now } from "../core/time.js";
import type { Clients } from "../core/types.js";
import { can, isMember, type ServerState } from "../permissions.js";
import type { Servers } from "../places/servers.js";
import { CAST, generateMessages } from "../seed-content.js";
import type { Buckets } from "./buckets.js";
import {
  type BucketAction,
  MAX_SEED_PER_CALL,
  runPool,
  SEED_WEIGHTS,
} from "./seed-runs.js";

/** What {@link Seeding} needs of the rest of the chat. */
export type SeedingDeps = {
  readonly tables: Pick<Tables, "index">;
  readonly callers: Pick<Callers, "actor">;
  readonly servers: Pick<Servers, "loadServer">;
  readonly access: Pick<Access, "assertCanUseServer" | "assertVouchedFor">;
  readonly buckets: Pick<Buckets, "createBucket">;
};

/** Writes a history that never was. */
export class Seeding {
  constructor(private readonly deps: SeedingDeps) {}

  /** Fills a server with messages, to try it out. */
  async seed(
    request: Context,
    args: { serverId: string; count: number; actorId: string },
  ) {
    await this.deps.access.assertCanUseServer(
      args.serverId,
      request,
      this.deps.callers.actor(request, args.actorId),
    );
    const start = performance.now();
    const clients = request.clients;
    const actor = this.deps.callers.actor(request, args.actorId);
    const { state } = await this.deps.servers.loadServer(
      clients.read,
      args.serverId,
    );
    if (!can(state, actor, "MANAGE_SERVER")) {
      throw new ForbiddenError("to seed history without MANAGE_SERVER");
    }
    this.deps.access.assertVouchedFor(request, state);
    await this.ensureCast(clients, args.serverId, state);
    const channels = state.channels.filter((c) => c.kind !== "VOICE");
    if (channels.length === 0) {
      return { written: 0, buckets: 0, tookMs: ms(start) };
    }
    const total = Math.min(Math.max(args.count, 0), MAX_SEED_PER_CALL);
    // Seed the template's channels only, so channels people add stay
    // theirs; a server without them gets every text channel seeded.
    const known = channels.map((c) =>
      Object.hasOwn(SEED_WEIGHTS, c.name) ? SEED_WEIGHTS[c.name] : 0,
    );
    const weights = known.some((w) => w > 0) ? known : channels.map(() => 1);
    const weightSum = weights.reduce((a, b) => a + b, 0);
    const plan = channels.map((channel, i) => ({
      channel,
      count: Math.floor((total * weights[i]) / weightSum),
    }));
    // Rounding leftovers go to the busiest channel, never to one
    // that gets no history.
    const leftover = total - plan.reduce((sum, p) => sum + p.count, 0);
    const busiest = weights.indexOf(Math.max(...weights));
    plan[busiest].count += leftover;
    let buckets = 0;
    const jobs: Array<() => Promise<void>> = [];
    for (const { channel, count } of plan) {
      if (count <= 0) continue;
      const floor = await this.channelFloor(args.serverId, channel.id);
      const messages = generateMessages(
        channel.name,
        count,
        floor.minMs - 60_000,
        generateId,
      );
      const chunks: (typeof messages)[] = [];
      for (let end = messages.length; end > 0; end -= BUCKET_CAPACITY) {
        chunks.push(messages.slice(Math.max(0, end - BUCKET_CAPACITY), end));
      }
      let sequence = floor.minSequence;
      for (const chunk of chunks) {
        sequence -= 1;
        const seq = sequence;
        buckets += 1;
        jobs.push(() =>
          this.writeSealedBucket(clients, args.serverId, channel, seq, chunk),
        );
      }
      cache().floors.set(channelKey(args.serverId, channel.id), {
        minMs: Date.parse(messages[0].createdAt),
        minSequence: sequence,
      });
    }
    await runPool(jobs, 2);
    return { written: total, buckets, tookMs: ms(start) };
  }

  async ensureCast(clients: Clients, serverId: string, state: ServerState) {
    const missing = CAST.filter((c) => !isMember(state, c.id));
    if (missing.length === 0) return;
    const at = now();
    const handle = await clients.write.execute(
      serverId,
      "main",
      missing.map((c) =>
        ChatServer.actions.addMember({
          id: c.id,
          name: c.name,
          avatarColor: c.color,
          // None: an older version acts for whoever claims to be one of them.
          roleIds: [],
          joinedAt: at,
        }),
      ),
    );
    await handle.readable;
    serverUpdated(serverId);
  }

  /** The oldest message time and lowest bucket sequence of a channel. */
  async channelFloor(
    serverId: string,
    channelId: string,
  ): Promise<{ minMs: number; minSequence: number }> {
    const known = cache().floors.get(channelKey(serverId, channelId));
    if (known) return known;
    const [oldest, lowest] = await Promise.all([
      this.deps.tables
        .index()
        .selectFrom("messages")
        .select("created_at")
        .where("server_id", "=", serverId)
        .where("channel_id", "=", channelId)
        .orderBy("created_at", "asc")
        .limit(1)
        .executeTakeFirst(),
      this.deps.tables
        .index()
        .selectFrom("buckets")
        .select("sequence")
        .where("server_id", "=", serverId)
        .where("channel_id", "=", channelId)
        .orderBy("sequence", "asc")
        .limit(1)
        .executeTakeFirst(),
    ]);
    return {
      minMs: oldest ? Date.parse(oldest.created_at) : Date.now(),
      minSequence: Math.min(lowest?.sequence ?? 0, 0),
    };
  }

  async writeSealedBucket(
    clients: Clients,
    serverId: string,
    channel: { id: string; name: string },
    sequence: number,
    messages: ReturnType<typeof generateMessages>,
  ): Promise<void> {
    const bucketId = await this.deps.buckets.createBucket(
      clients,
      serverId,
      channel.id,
      channel.name,
      sequence,
    );
    const { actions } = MessageBucket;
    // The reactor orders a job's actions by the time each action was created,
    // so the bucket's opening action must be created before its posts.
    const open = actions.initBucket({
      serverId,
      channelId: channel.id,
      sequence,
      capacity: BUCKET_CAPACITY,
      openedAt: messages[0]?.createdAt ?? now(),
    });
    const list: BucketAction[] = [open];
    for (const m of messages) {
      list.push(
        actions.postMessage({
          id: m.id,
          authorId: m.authorId,
          authorName: m.authorName,
          authorColor: m.authorColor,
          content: m.content,
          createdAt: m.createdAt,
          replyToId: m.replyToId ?? undefined,
        }),
      );
      for (const r of m.reactions) {
        list.push(
          actions.addReaction({
            messageId: m.id,
            emoji: r.emoji,
            userId: r.userId,
          }),
        );
      }
    }
    list.push(
      actions.sealBucket({ sealedAt: messages.at(-1)?.createdAt ?? now() }),
    );
    const handle = await clients.write.execute(bucketId, "main", list);
    // Wait until the read models hold the bucket: without this backpressure
    // a long seed outruns indexing and the backlog grows in memory.
    await handle.readable;
  }
}
