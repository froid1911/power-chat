/**
 * Connects the bots with the chat: where they read, how they post, and whom
 * they tell. What bots do and how they think lies in bots/ and bot-ai/.
 */
import type { Subgraph } from "@powerhousedao/reactor-api";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { generateId } from "document-model";
import { Conversation } from "../../../document-models/conversation/index.js";
import { MessageBucket } from "../../../document-models/message-bucket/index.js";
import { serverAttachments } from "../../../processors/message-index/server-attachments.js";
import { serverWriter } from "../../../processors/message-index/server-writer.js";
import type { Access } from "../access/access.js";
import type { Callers } from "../access/callers.js";
import * as botAi from "../bot-ai/index.js";
import { type BotDeps, Bots } from "../bots/index.js";
import {
  isBefore,
  isOnPage,
  pageOf,
  searchOf,
  timesOf,
} from "../bots/reading.js";
import { BOTS_NAMESPACE, type BotsDB, setUpBots } from "../bots/store.js";
import { publish } from "../bus.js";
import { cache, told, withLock } from "../core/cache.js";
import { isMissingTable } from "../core/documents.js";
import { serverUpdated } from "../core/events.js";
import type { OwnWriter } from "../core/own-writer.js";
import type { Tables } from "../core/tables.js";
import { now } from "../core/time.js";
import type { Files } from "../files/files.js";
import type { Names } from "../members/names.js";
import type { Finding } from "../messages/finding.js";
import type { MessageStore } from "../messages/storing.js";
import type { Door } from "../moderation.js";
import type { Telling } from "../notices/telling.js";
import type { Outgoing } from "../outgoing.js";
import type { Servers } from "../places/servers.js";
import { formerNames } from "../profile-store.js";
import { clamavConfig } from "../scan.js";
import type { Whereabouts } from "../spoken/whereabouts.js";
import type { Talks } from "../talks/talks.js";
import { reasonOf } from "../webhook-intake.js";
import { NotStored, surelyFailed } from "../write-requests.js";
import type { HookHost } from "./hook-host.js";
import type { OtherApps } from "./other-apps.js";
import type { ServerActs } from "./server-acts.js";

/** What {@link BotHost} needs of the rest of the chat. */
export type BotHostDeps = {
  readonly clientsOf: Subgraph["clientsOf"];
  readonly relationalDb: Subgraph["relationalDb"];
  readonly tables: Pick<Tables, "index" | "profiles">;
  readonly servers: Pick<
    Servers,
    "chatNow" | "glance" | "isChatGone" | "isThere" | "loadServer"
  >;
  readonly ownWriter: Pick<OwnWriter, "ready" | "unasked">;
  readonly finding: Pick<Finding, "findMessage" | "messagesNow">;
  readonly access: Pick<Access, "assertNotBlocked" | "isOutOf">;
  readonly names: Pick<Names, "withFormerNames">;
  readonly messages: Pick<MessageStore, "applyToMessage" | "storeMessage">;
  readonly telling: Pick<Telling, "notifyOf" | "notifyOfAsk">;
  readonly outgoing: () => Pick<Outgoing, "words">;
  readonly whereabouts: Pick<Whereabouts, "allSurely" | "findSurely" | "into">;
  readonly talks: Pick<Talks, "changeConversation">;
  readonly files: Pick<Files, "verdictFor">;
  readonly apps: Pick<OtherApps, "otherApps">;
  readonly acts: Pick<ServerActs, "changeForBots" | "reactAs">;
  readonly door: Pick<Door, "rules">;
  readonly callers: Pick<Callers, "checksIdentity">;
  readonly hooks: () => Pick<HookHost, "webhooks" | "gathering">;
};

/** Before the first message there is no index. */
function noneYet(error: unknown): string[] {
  if (isMissingTable(error)) return [];
  throw error;
}

/** Holds the chat's bots. */
export class BotHost {
  constructor(private readonly deps: BotHostDeps) {}

  /** The chat's bots, their settings and their work: see bots/. */
  get bots(): Bots {
    if (this.botBook) return this.botBook;
    let store: Promise<IRelationalDb<BotsDB>> | null = null;
    const read = () => this.deps.clientsOf(undefined).read;
    this.botBook = new Bots({
      apps: this.deps.apps.otherApps,
      db: () => {
        store ??= (async () => {
          const db =
            await this.deps.relationalDb.createNamespace<BotsDB>(
              BOTS_NAMESPACE,
            );
          await setUpBots(db);
          return db;
        })().catch((error: unknown) => {
          store = null;
          throw error;
        });
        return store;
      },
      now: () => Date.now(),
      ai: this.botAi,
      chat: (serverId) => this.deps.servers.chatNow(serverId),
      conversation: async (id) => {
        try {
          return (await this.deps.servers.loadServer(read(), id)).conversation;
        } catch (error) {
          if (await this.deps.servers.isThere(id)) throw error;
          return null;
        }
      },
      glance: async (id) => (await this.deps.servers.glance(id)).conversation,
      isGone: (serverId) => this.deps.servers.isChatGone(serverId),
      isShutOut: (placeId, userId) => this.deps.access.isOutOf(placeId, userId),
      isBanned: async (serverId, userId) =>
        (await this.deps.door.rules(serverId)).banned.has(userId),
      isBlocked: async (conversation, userId) => {
        try {
          await this.deps.access.assertNotBlocked(conversation, userId);
          return false;
        } catch (error) {
          const { extensions } = error as { extensions?: { code?: unknown } };
          if (extensions?.code === "NOT_DELIVERED") return true;
          throw error;
        }
      },
      people: (serverId, state) =>
        this.deps.names.withFormerNames(serverId, state),
      formerNames: async (serverId, { members }) =>
        formerNames(await this.deps.tables.profiles(), serverId, members),
      wordsIn: (serverId, hearing) =>
        this.deps.outgoing().words(serverId, hearing),
      change: (serverId, changes) =>
        this.deps.acts.changeForBots(serverId, changes),
      changeGroup: (groupId, actor, change) =>
        this.deps.talks.changeConversation(
          this.deps.ownWriter.ready(),
          groupId,
          actor,
          (group) => {
            const { id } = change;
            const isIn = group.participants.some((one) => one.id === id);
            const { actions } = Conversation;
            if (change.is === "leave") {
              return Promise.resolve(
                isIn ? [actions.removeParticipant({ id })] : [],
              );
            }
            const { name, color: avatarColor } = change;
            return Promise.resolve(
              isIn
                ? []
                : [
                    actions.addParticipant({
                      id,
                      name,
                      avatarColor,
                      joinedAt: now(),
                    }),
                  ],
            );
          },
        ),
      canPost: () => serverWriter() !== undefined,
      find: (ids) => this.deps.whereabouts.allSurely(ids),
      page: async (of) => {
        const listed = await pageOf(this.deps.tables.index(), of).catch(
          noneYet,
        );
        // The last ones may not be in the index yet.
        const recent = [...cache().recent.values()].filter(
          (m) =>
            m.serverId === of.serverId &&
            m.channelId === of.channelId &&
            isOnPage(of, m),
        );
        const ids = new Set([...listed, ...recent.map((m) => m.id)]);
        const messages = (await this.deps.finding.messagesNow([...ids]))
          .filter((m) => !m.deleted)
          .sort((a, b) => (isBefore(a, b) ? -1 : 1));
        return of.after
          ? messages.slice(0, of.limit)
          : messages.slice(-of.limit);
      },
      search: async (what) =>
        this.deps.finding.messagesNow(
          await searchOf(this.deps.tables.index(), what),
        ),
      times: (what) => timesOf(this.deps.tables.index(), what).catch(noneYet),
      bytesOf: async (message, file) => {
        const client = serverAttachments();
        const whole = (
          await this.deps.finding.findMessage(message.id)
        )?.attachments.find(({ id }) => id === file.id);
        if (!client || !whole) throw new Error("The file isn't there");
        const scanner = clamavConfig();
        if (scanner) {
          const { bucketId } = message;
          const verdict = await this.deps.files.verdictFor(
            client,
            bucketId,
            whole,
            scanner,
          );
          if (!verdict.clean) throw new Error("The file looks infected");
        }
        const { blob } = await client.downloadBlob({
          documentId: message.bucketId,
          ref: whole.ref as `attachment://v${number}:${string}`,
        });
        return new Uint8Array(await blob.arrayBuffer());
      },
      store: async (serverId, { fileName, mimeType, bytes, width, height }) => {
        const client = serverAttachments();
        if (!client) throw new Error("This Switchboard doesn't take files");
        const file = new Blob([new Uint8Array(bytes)], { type: mimeType });
        const preprocessed = await client.preprocess(file, {
          fileName,
          mimeType,
          documentId: serverId,
        });
        await client.upload({ preprocessed });
        const { ref, sizeBytes } = preprocessed;
        const id = generateId();
        return { id, ref, fileName, mimeType, sizeBytes, width, height };
      },
      post: async ({ replyTo, files, isQuiet = false, ...message }) => {
        let mayBeThere = false;
        try {
          const clients = this.deps.ownWriter.unasked();
          if (!clients) throw new NotStored("the archive drive isn't ready");
          // Before a restart it had arrived already.
          if (await this.deps.finding.findMessage(message.id)) return;
          const { state, conversation } = await this.deps.servers.loadServer(
            clients.read,
            message.serverId,
          );
          // Before anyone's page hears of it.
          if (isQuiet) told().hush(message.id);
          const reply = replyTo
            ? await this.deps.whereabouts.findSurely(replyTo.id)
            : undefined;
          const into = await this.deps.whereabouts.into(message.id);
          mayBeThere = into.bucketId !== null;
          const { message: stored, posted } =
            await this.deps.messages.storeMessage(
              clients,
              {
                ...message,
                reply,
                into: {
                  ...into,
                  // The last thing before it is written.
                  note: async (bucketId) => {
                    await into.note(bucketId);
                    mayBeThere = true;
                  },
                },
                files: files.map(({ ref, ...file }) => ({
                  ...file,
                  file: ref as `attachment://v${number}:${string}`,
                })),
                mayBeThere: true,
              },
              conversation,
            );
          if (posted && !isQuiet) {
            this.deps.telling.notifyOf(stored, { state, conversation });
          }
        } catch (error) {
          if (mayBeThere || surelyFailed(error)) throw error;
          throw new NotStored(reasonOf(error), { cause: error });
        }
      },
      edit: async (id, content) => {
        const clients = this.deps.ownWriter.unasked();
        const message = await this.deps.whereabouts.findSurely(id);
        if (!clients) throw new Error("the archive drive isn't ready");
        if (!message || message.deleted || message.content === content) return;
        const editedAt = now();
        await this.deps.messages.applyToMessage(
          clients,
          message,
          MessageBucket.actions.editMessage({ id, content, editedAt }),
          "MESSAGE_UPDATED",
        );
      },
      bytesOfStored: async (documentId, { ref }) => {
        const client = serverAttachments();
        if (!client) throw new Error("This Switchboard doesn't take files");
        const { blob } = await client.downloadBlob({
          documentId,
          ref: ref as `attachment://v${number}:${string}`,
        });
        return new Uint8Array(await blob.arrayBuffer());
      },
      tellTask: (botTask) => {
        const { serverId, channelId } = botTask;
        publish({ kind: "BOT_TASK", serverId, channelId, botTask, at: now() });
      },
      needs: (task, botName) => this.deps.telling.notifyOfAsk(task, botName),
      react: ({ id }, emoji, userId) =>
        this.deps.acts.reactAs(id, emoji, userId),
      jobEnded: (end) => this.bots.jobEnded(end),
      jobsChanged: (serverId, channelId) =>
        publish({ kind: "BOT_JOB", serverId, channelId, at: now() }),
      changeTold: (serverId, channelId, messageId, changeId) =>
        publish({
          kind: "BOT_CHANGE",
          serverId,
          channelId,
          messageId,
          changeId,
          at: now(),
        }),
      provesPeople: () => this.deps.callers.checksIdentity(),
      hasWebhooks: () => this.deps.hooks().webhooks.hasBegun,
      hook: (webhookId) => this.deps.hooks().webhooks.facts(webhookId),
      events: () => this.deps.hooks().gathering,
      tell: (botWork) => {
        const { serverId, channelId } = botWork;
        publish({ kind: "BOT_WORK", serverId, channelId, botWork, at: now() });
      },
      changed: serverUpdated,
      lock: withLock,
      warn: (text) => console.warn(`[power-chat] ${text}`),
    });
    return this.botBook;
  }

  private botBook: Bots | undefined;

  /** What bots think with; tests put another in its place. */
  botAi: BotDeps["ai"] = botAi;
}
