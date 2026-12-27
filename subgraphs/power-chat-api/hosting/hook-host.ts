/**
 * Connects webhooks with the chat, those that write into it and those that
 * tell a service of messages. See webhooks.ts and outgoing.ts.
 */
import type { Subgraph } from "@powerhousedao/reactor-api";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { serverWriter } from "../../../processors/message-index/server-writer.js";
import type { Access } from "../access/access.js";
import { RENOWN_ADDRESS } from "../access/addresses.js";
import type { Callers } from "../access/callers.js";
import { withLock } from "../core/cache.js";
import { isMarkedDeleted } from "../core/documents.js";
import { serverUpdated } from "../core/events.js";
import type { OwnWriter } from "../core/own-writer.js";
import { now } from "../core/time.js";
import type { Names } from "../members/names.js";
import type { Finding } from "../messages/finding.js";
import type { MessageStore } from "../messages/storing.js";
import type { Telling } from "../notices/telling.js";
import { hostsNamed, isKnownAddress, withoutAt } from "../outgoing-place.js";
import {
  OUTGOING_NAMESPACE,
  type OutgoingDB,
  setUpOutgoing,
} from "../outgoing-store.js";
import { Outgoing } from "../outgoing.js";
import type { Servers } from "../places/servers.js";
import type { Bots } from "../bots/index.js";
import {
  EVENTS_NAMESPACE,
  type EventsDB,
  setUpEvents,
} from "../events/event-store.js";
import { type Follower, Gathering } from "../events/gathering.js";
import type { Hearing } from "../spoken/hearing.js";
import type { Whereabouts } from "../spoken/whereabouts.js";
import {
  setUpWebhooks,
  WEBHOOKS_NAMESPACE,
  type WebhooksDB,
} from "../webhook-store.js";
import { Webhooks } from "../webhooks.js";
import { NotStored } from "../write-requests.js";
import type { ServerActs } from "./server-acts.js";

/** What {@link HookHost} needs of the rest of the chat. */
export type HookHostDeps = {
  readonly clientsOf: Subgraph["clientsOf"];
  readonly relationalDb: Subgraph["relationalDb"];
  readonly http: Subgraph["http"];
  readonly callers: Pick<Callers, "checksIdentity">;
  readonly servers: Pick<
    Servers,
    | "chatNow"
    | "glance"
    | "isChatGone"
    | "isThere"
    | "loadServer"
    | "serverDriveId"
  >;
  readonly ownWriter: Pick<OwnWriter, "unasked">;
  readonly finding: Pick<Finding, "findMessage">;
  readonly access: Pick<Access, "isOutOf" | "refusal">;
  readonly names: Pick<Names, "namesBefore" | "withFormerNames">;
  readonly messages: Pick<MessageStore, "storeMessage">;
  readonly telling: Pick<Telling, "notifyOf">;
  readonly acts: Pick<ServerActs, "reactAs" | "rewrite">;
  readonly whereabouts: Pick<Whereabouts, "allSurely" | "findSurely" | "into">;
  readonly bots: () => Pick<Bots, "namesIn" | "hookChanging">;
  /** What follows from what comes in, by the beginning of a listener's name. */
  readonly followers: () => Readonly<Record<string, Follower>>;
  readonly hearing: () => Pick<Hearing, "talkBegunBy">;
  readonly answersPath: () => string | null;
  readonly callsPath: () => string | null;
};

/** Holds the chat's webhooks. */
export class HookHost {
  constructor(private readonly deps: HookHostDeps) {}

  /** Through which services write into channels: see webhooks.ts. */
  get webhooks(): Webhooks {
    if (this.webhookBook) return this.webhookBook;
    let store: Promise<IRelationalDb<WebhooksDB>> | null = null;
    this.webhookBook = new Webhooks({
      db: () => {
        store ??= (async () => {
          const db =
            await this.deps.relationalDb.createNamespace<WebhooksDB>(
              WEBHOOKS_NAMESPACE,
            );
          await setUpWebhooks(db);
          return db;
        })().catch((error: unknown) => {
          store = null;
          throw error;
        });
        return store;
      },
      now: () => Date.now(),
      chat: async (serverId) => {
        try {
          const { state, document } = await this.deps.servers.glance(serverId);
          return isMarkedDeleted(document) ? null : state;
        } catch (error) {
          if (await this.deps.servers.isThere(serverId)) throw error;
          return null;
        }
      },
      isGone: (serverId) => this.deps.servers.isChatGone(serverId),
      isKeptOut: async (serverId, userId) =>
        (await this.deps.access.refusal(
          serverId,
          RENOWN_ADDRESS.test(userId) ? userId : undefined,
          userId,
        )) !== null,
      people: (serverId, state) =>
        this.deps.names.withFormerNames(serverId, state),
      formerNames: (serverId, state) =>
        this.deps.names.namesBefore(serverId, state),
      canPost: () => serverWriter() !== undefined,
      post: async (message, state) => {
        const clients = this.deps.ownWriter.unasked();
        if (!clients) throw new Error("the archive drive isn't ready");
        // Sent again, though it had arrived.
        if (
          message.mayBeThere &&
          (await this.deps.finding.findMessage(message.id))
        )
          return;
        const { message: stored, posted } =
          await this.deps.messages.storeMessage(
            clients,
            {
              ...message,
              createdAt: now(),
              into: await this.deps.whereabouts.into(message.id),
            },
            null,
          );
        if (posted) {
          this.deps.telling.notifyOf(stored, { state, conversation: null });
        }
      },
      coming: (message) => this.gathering.coming(message),
      changing: (webhookId, what) =>
        this.deps.bots().hookChanging(webhookId, what),
      changed: serverUpdated,
      lock: withLock,
      warn: (text) => console.warn(`[power-chat] ${text}`),
    });
    return this.webhookBook;
  }

  private webhookBook: Webhooks | undefined;

  /** Gathers what comes in through them, so that something can follow. */
  get gathering(): Gathering {
    if (this.gatheringBook) return this.gatheringBook;
    let store: Promise<IRelationalDb<EventsDB>> | null = null;
    this.gatheringBook = new Gathering({
      db: () => {
        store ??= (async () => {
          const db =
            await this.deps.relationalDb.createNamespace<EventsDB>(
              EVENTS_NAMESPACE,
            );
          await setUpEvents(db);
          return db;
        })().catch((error: unknown) => {
          store = null;
          throw error;
        });
        return store;
      },
      now: () => Date.now(),
      followers: this.deps.followers,
      canPost: () => serverWriter() !== undefined,
      find: (ids) => this.deps.whereabouts.allSurely(ids),
      warn: (text) => console.warn(`[power-chat] ${text}`),
    });
    return this.gatheringBook;
  }

  private gatheringBook: Gathering | undefined;

  /** Through which messages go to services, and answers come: see outgoing.ts. */
  get outgoing(): Outgoing {
    if (this.outgoingBook) return this.outgoingBook;
    let store: Promise<IRelationalDb<OutgoingDB>> | null = null;
    const warn = (text: string) => console.warn(`[power-chat] ${text}`);
    this.outgoingBook = new Outgoing({
      db: () => {
        store ??= (async () => {
          const db =
            await this.deps.relationalDb.createNamespace<OutgoingDB>(
              OUTGOING_NAMESPACE,
            );
          await setUpOutgoing(db);
          return db;
        })().catch((error: unknown) => {
          store = null;
          throw error;
        });
        return store;
      },
      now: () => Date.now(),
      chat: (serverId) => this.deps.servers.chatNow(serverId),
      isGone: (serverId) => this.deps.servers.isChatGone(serverId),
      isShutOut: (serverId, userId) =>
        this.deps.access.isOutOf(serverId, userId),
      people: (serverId, state) =>
        this.deps.names.withFormerNames(serverId, state),
      formerNames: (serverId, state) =>
        this.deps.names.namesBefore(serverId, state),
      botsIn: (serverId) => this.deps.bots().namesIn(serverId),
      find: (messageId, bucketId) =>
        this.deps.whereabouts.findSurely(messageId, bucketId),
      talkBegunBy: (messageId) => this.deps.hearing().talkBegunBy(messageId),
      events: () => this.gathering,
      canPost: () => serverWriter() !== undefined,
      post: async ({ replyToId, ...message }, into) => {
        const clients = this.deps.ownWriter.unasked();
        if (!clients) throw new NotStored("the archive drive isn't ready");
        if (
          message.mayBeThere &&
          (await this.deps.finding.findMessage(message.id))
        )
          return;
        const place = await this.deps.servers.loadServer(
          clients.read,
          message.serverId,
        );
        const reply = replyToId
          ? await this.deps.whereabouts.findSurely(replyToId)
          : undefined;
        const { message: stored, posted } =
          await this.deps.messages.storeMessage(
            clients,
            {
              ...message,
              createdAt: now(),
              reply,
              into: into ?? (await this.deps.whereabouts.into(message.id)),
            },
            null,
          );
        if (posted) this.deps.telling.notifyOf(stored, place);
      },
      edit: (messageId, content) => this.deps.acts.rewrite(messageId, content),
      react: (messageId, emoji, userId) =>
        this.deps.acts.reactAs(messageId, emoji, userId),
      provesPeople: () => this.deps.callers.checksIdentity(),
      answersAt: () =>
        this.deps.answersPath() && this.knowsAddress()
          ? withoutAt(`${this.deps.http.baseUrl}${this.deps.answersPath()}`)
          : null,
      callsAt: () =>
        this.deps.callsPath() && this.knowsAddress()
          ? withoutAt(`${this.deps.http.baseUrl}${this.deps.callsPath()}`)
          : null,
      linkTo: async ({ id, serverId, channelId }) => {
        if (!this.knowsAddress()) return null;
        const { read } = this.deps.clientsOf(undefined);
        const driveId = await this.deps.servers.serverDriveId(read, serverId);
        if (!driveId) return null;
        const { slug } = (await read.get(driveId)).header;
        const query = new URLSearchParams({ channel: channelId, message: id });
        const { origin } = new URL(this.deps.http.baseUrl);
        return `${origin}/d/${encodeURIComponent(slug || driveId)}?${query}`;
      },
      named: hostsNamed(process.env, warn),
      changed: serverUpdated,
      lock: withLock,
      warn,
    });
    return this.outgoingBook;
  }

  private outgoingBook: Outgoing | undefined;

  /** Whether others can reach the address this server has for itself. */
  private knowsAddress(): boolean {
    return isKnownAddress(this.deps.http.baseUrl, process.env);
  }

  /** An answer of a service to a message, at the address made for that. */
  async takeAnswer(
    request: Request,
    { params, rawBody }: { params: Record<string, string>; rawBody?: Buffer },
  ): Promise<Response> {
    const wait = new URL(request.url).searchParams.get("wait") ?? "";
    const reply = await this.outgoing.answer(params.token, {
      raw: rawBody ?? Buffer.alloc(0),
      headers: Object.fromEntries(request.headers),
      wait: /^(?:true|1)$/i.test(wait),
    });
    return new Response(reply.body, {
      status: reply.status,
      headers: {
        ...(reply.contentType && { "content-type": reply.contentType }),
        ...reply.headers,
      },
    });
  }
}
