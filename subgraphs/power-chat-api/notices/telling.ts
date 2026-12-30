/**
 * Telling people of a message who don't have the chat open:
 * {@link Telling.notifyOf} is called with every message that was stored.
 */
import type { Subgraph } from "@powerhousedao/reactor-api";
import {
  callEnded,
  isCallNote,
} from "../../../editors/power-chat/lib/call-note.js";
import type { Access } from "../access/access.js";
import type { Bots } from "../bots/index.js";
import { listening, publish } from "../bus.js";
import type { Task } from "../bots/kinds.js";
import { activeWindows, openWindows, placeKey, told } from "../core/cache.js";
import type { Tables } from "../core/tables.js";
import { now } from "../core/time.js";
import { together } from "../core/together.js";
import type { LoadedServer, MessageDto } from "../core/types.js";
import type { Names } from "../members/names.js";
import type { Finding } from "../messages/finding.js";
import { isMember, mentionsAll, visibleChannelIds } from "../permissions.js";
import type { Servers } from "../places/servers.js";
import { addDue, endDue, leftDue } from "../push-due.js";
import { isMeantFor, type Posted, PushSender } from "../push-send.js";
import { endSubscription, levelFor } from "../push-store.js";
import { readPositions } from "../reads.js";
import type { Devices } from "./devices.js";

/** Whoever has the chat in use may be reading a mention: time to mark it. */
const SEEN_WITHIN_MS = 3_000;
/** @everyone has many pages count: so much apart, and this much in all. */
const APART_MS = 20;
const SPREAD_MS = 1_500;

/** What {@link Telling} needs of the rest of the chat. */
export type TellingDeps = {
  readonly clientsOf: Subgraph["clientsOf"];
  readonly tables: Pick<Tables, "pushes" | "reads">;
  readonly servers: Pick<
    Servers,
    "isConversation" | "loadServer" | "serverDriveId"
  >;
  readonly finding: Pick<Finding, "findMessage">;
  readonly access: Pick<Access, "barred" | "isOutOf">;
  readonly names: Pick<Names, "withFormerNames">;
  readonly devices: Pick<Devices, "devicesFor" | "pushService">;
  readonly bots: () => Pick<Bots, "taskRow" | "tasksFor">;
  /** Whether this subgraph is stopped, or replaced after a change of the code. */
  readonly isClosed: () => boolean;
};

/** Sends notifications of messages, to whoever may and wants to know. */
export class Telling {
  constructor(private readonly deps: TellingDeps) {}

  /**
   * Notifies people of a new message, after the post was answered; or `only`
   * these, of one that they weren't told of yet. `place` is the chat or the
   * conversation it is in, as it was when the message was taken.
   */
  notifyOf(
    message: MessageDto,
    { state, conversation }: Pick<LoadedServer, "state" | "conversation">,
    only?: string[],
  ): void {
    const channel = state.channels.find((c) => c.id === message.channelId);
    void (async () => {
      const driveId = await this.iconDrive(message.serverId);
      const posted: Posted = {
        id: message.id,
        serverId: message.serverId,
        driveId,
        channelId: message.channelId,
        channelName: channel?.name ?? "channel",
        authorId: message.authorId,
        authorName: message.authorName,
        content: message.content,
        mentionsAll: mentionsAll(state)(message.authorId),
        createdAt: message.createdAt,
        replyToAuthorId: message.reply?.authorId ?? null,
        hasFiles: message.attachments.length > 0,
        members: await this.deps.names.withFormerNames(message.serverId, state),
        conversation: conversation?.kind ?? undefined,
      };
      if (!only && !conversation) void this.countAnew(posted);
      await this.pushSender.posted(posted, only);
    })().catch((error: unknown) => {
      console.warn(
        `[power-chat] couldn't notify of a message: ${(error as Error).message}`,
      );
    });
  }

  /**
   * Has the open pages of whoever a channel's message is meant for ask for
   * their count, muted or not: the number counts it all the same. It is stored
   * by now, and so counted, even where the index doesn't have it yet. Whoever
   * reads it as it comes isn't told: the number would only come and go.
   */
  private async countAnew(message: Posted): Promise<void> {
    const { serverId, channelId, authorId, members } = message;
    const open = listening();
    const meant = members.filter(
      ({ id }) => id !== authorId && open.has(id) && isMeantFor(message, id),
    );
    const spread = Math.min(SPREAD_MS, (meant.length - 1) * APART_MS);
    try {
      await Promise.all(
        meant.map(async ({ id }) => {
          if (spread > 0) await this.wait(Math.random() * spread);
          if (activeWindows().isActive(placeKey(id, serverId), Date.now())) {
            await this.wait(SEEN_WITHIN_MS);
            const reads = await this.asks.lastRead({ serverId, channelId }, id);
            if (message.createdAt <= (reads.get(id) ?? "")) return;
          }
          // Asked last: they may have lost the channel meanwhile.
          const { state } = await this.asks.server(serverId, null);
          if (!isMember(state, id)) return;
          if (!visibleChannelIds(state, id).has(channelId)) return;
          if (await this.deps.access.isOutOf(serverId, id)) return;
          publish({ kind: "MENTIONED", serverId, at: now(), only: id });
        }),
      );
    } catch {
      // Their pages ask by themselves soon.
    }
  }

  /** Tells whoever a bot's task asks something, as if it had named them. */
  notifyOfAsk(task: Task, authorName: string): void {
    const { ask, serverId, channelId } = task;
    if (!ask) return;
    void (async () => {
      const { state, conversation } = await this.pushSender.asked(() =>
        this.deps.servers.loadServer(
          this.deps.clientsOf(undefined).read,
          serverId,
        ),
      );
      const channel = state.channels.find((c) => c.id === channelId);
      const posted: Posted = {
        id: ask.id,
        serverId,
        driveId: await this.iconDrive(serverId),
        channelId,
        channelName: channel?.name ?? "channel",
        authorId: task.botId,
        authorName,
        content: ask.question,
        mentionsAll: false,
        createdAt: ask.at,
        replyToAuthorId: task.askerId,
        hasFiles: false,
        members: await this.deps.names.withFormerNames(serverId, state),
        conversation: conversation?.kind ?? undefined,
        ask: { taskId: task.id, cardId: task.messageId, title: task.title },
      };
      await this.pushSender.posted(posted, [task.askerId]);
    })().catch((error: unknown) => {
      console.warn(
        `[power-chat] couldn't notify of a question: ${(error as Error).message}`,
      );
    });
  }

  /** Whose icon a notification has. It comes without one sooner than not. */
  private async iconDrive(serverId: string): Promise<string> {
    const { read } = this.deps.clientsOf(undefined);
    const driveId = await this.deps.servers
      .serverDriveId(read, serverId)
      .catch(() => undefined);
    return driveId ?? serverId;
  }

  private wait(ms: number): Promise<void> {
    return new Promise((resolve) => {
      // A pending notification is no reason to keep a process alive. After a
      // code reload the next instance tells what is left; see push-due.ts.
      setTimeout(() => {
        if (!this.deps.isClosed()) resolve();
      }, ms).unref();
    });
  }

  private readonly pushSender = new PushSender({
    now: () => Date.now(),
    wait: (ms) => this.wait(ms),
    subscriptions: (serverId) => this.asks.devices(serverId, null),
    levels: (serverId, channelId, userIds) =>
      this.asks.levels({ serverId, channelId }, userIds),
    isActive: (userId, { serverId, conversation }) =>
      activeWindows().isActive(
        placeKey(userId, conversation ? "" : serverId),
        Date.now(),
      ),
    isOpen: ({ userId, serverId }) =>
      openWindows().isActive(placeKey(userId, serverId), Date.now()),
    isTold: (userId, { id }, endpoint) => told().isTold(userId, id, endpoint),
    pushing: ({ userId, endpoint }, messages, isOn) => {
      for (const { id } of messages) {
        told().byPush(userId, id, endpoint, Date.now(), isOn);
      }
    },
    lastRead: async (userId, serverId, channelId) =>
      (await this.asks.lastRead({ serverId, channelId }, userId)).get(userId) ??
      null,
    current: async (message) => {
      if (message.ask) {
        const task = await this.deps.bots().taskRow(message.ask.taskId);
        return task?.ask_id === message.id ? message : null;
      }
      const found = await this.asks.message(message.id, null);
      if (
        found &&
        (found.deleted ||
          found.serverId !== message.serverId ||
          found.channelId !== message.channelId)
      )
        return null;
      // A call's note says how it went for everyone, not for someone alone.
      if (!found || isCallNote(message.id)) return message;
      const hasFiles = found.attachments.length > 0;
      return { ...message, content: found.content, hasFiles };
    },
    canSee: (userId, message) => this.canStillSee(userId, message),
    send: (device, payload, ttl) =>
      this.deps.devices.pushService.send(device, payload, ttl),
    remove: async (endpoint) =>
      endSubscription(await this.deps.tables.pushes(), endpoint, now()),
    // Without it only a restart in between would lose the notification.
    due: async (message, userIds, mentioned) =>
      addDue(
        await this.deps.tables.pushes(),
        { ...message, mentioned },
        userIds,
      ).catch((error: Error) => console.warn(`[power-chat] ${error.message}`)),
    done: (message, userIds) => this.asks.done(message, userIds),
  });

  /**
   * What is asked for each device that a message goes to. They come to the same
   * question at the same moment, so it is asked once for all of them.
   */
  private readonly asks = {
    devices: together(
      (serverId: string) => serverId,
      (serverId) => this.deps.devices.devicesFor(serverId),
    ),
    levels: together(
      (at: { serverId: string; channelId: string }) =>
        `${at.serverId}\n${at.channelId}`,
      async ({ serverId, channelId }, userIds: string[][]) =>
        levelFor(
          await this.deps.tables.pushes(),
          serverId,
          channelId,
          [...new Set(userIds.flat())],
          now(),
          // Nobody writes in a conversation for no one in particular.
          (await this.deps.servers.isConversation(
            this.deps.clientsOf(undefined).read,
            serverId,
          ))
            ? "ALL"
            : undefined,
        ),
    ),
    lastRead: together(
      (at: { serverId: string; channelId: string }) =>
        `${at.serverId}\n${at.channelId}`,
      (at, userIds: string[]) => this.lastReads(userIds, at),
    ),
    message: together(
      (messageId: string) => messageId,
      (messageId) => this.deps.finding.findMessage(messageId),
    ),
    server: together(
      (serverId: string) => serverId,
      (serverId) =>
        this.deps.servers.loadServer(
          this.deps.clientsOf(undefined).read,
          serverId,
        ),
    ),
    done: together(
      (message: Posted) => `${message.id}\n${message.channelId}`,
      async (message, userIds: string[][]) =>
        endDue(await this.deps.tables.pushes(), message, userIds.flat()),
    ),
  };

  /** Asked when a push goes out, with the server and grants as they are then. */
  private async canStillSee(userId: string, message: Posted): Promise<boolean> {
    const { serverId, channelId } = message;
    // Who is let into a conversation is said by the conversation itself.
    const loaded = message.conversation
      ? await this.asks.server(serverId, null)
      : undefined;
    if (await this.deps.access.barred(serverId, userId, undefined, loaded)) {
      return false;
    }
    const { state } = loaded ?? (await this.asks.server(serverId, null));
    return (
      isMember(state, userId) && visibleChannelIds(state, userId).has(channelId)
    );
  }

  /** Up to when someone has read a channel. */
  private async lastRead(
    userId: string,
    at: { serverId: string; channelId: string },
  ): Promise<string | null> {
    return (await this.lastReads([userId], at)).get(userId) ?? null;
  }

  /** {@link lastRead} of several; who never read it isn't among them. */
  private async lastReads(
    userIds: string[],
    { serverId, channelId }: { serverId: string; channelId: string },
  ): Promise<Map<string, string>> {
    const rows = await readPositions(await this.deps.tables.reads())
      .select(["user_id", "last_read_at"])
      .where("user_id", "in", userIds)
      .where("server_id", "=", serverId)
      .where("channel_id", "=", channelId)
      .execute();
    return new Map(rows.map((row) => [row.user_id, row.last_read_at]));
  }

  /**
   * Whether an open page may tell its person of a message now. Of all their
   * pages in one browser and the push that would come there, only one does.
   */
  async mayTell(
    userId: string,
    page: {
      messageId: string;
      device: string;
      windowId: string;
      inFront: boolean;
    },
  ): Promise<boolean> {
    const { messageId, device, windowId, inFront } = page;
    if (!device || device.length > 1024) return false;
    // What it reported a moment ago may no longer be so.
    if (!inFront) activeWindows().end(windowId);
    const message = await this.deps.finding.findMessage(messageId);
    if (!message || message.deleted) return false;
    if (told().isQuiet(messageId)) return false;
    const { serverId } = message;
    const read = this.deps.clientsOf(undefined).read;
    const isTalk = await this.deps.servers.isConversation(read, serverId);
    const at = placeKey(userId, isTalk ? "" : serverId);
    const lastRead = (await this.lastRead(userId, message)) ?? "";
    if (message.createdAt <= lastRead) return false;
    // They use it in another window, which tells them. Whatever they leave
    // unread there is pushed once they stop.
    if (!inFront && activeWindows().isActive(at, Date.now())) return false;
    return told().byPage(userId, messageId, device, Date.now());
  }

  /** Tells what was still to be told when the Switchboard stopped. */
  async resumePushes(startedAt: string): Promise<void> {
    const db = await this.deps.tables.pushes();
    const read = this.deps.clientsOf(undefined).read;
    for (const { messageId, userIds } of await leftDue(db, startedAt)) {
      try {
        const message = await this.deps.finding.findMessage(messageId);
        const [task] = message
          ? []
          : await this.deps
              .bots()
              .tasksFor(
                { states: ["ASKING"] },
                (row) => row.ask_id === messageId,
              );
        const serverId = message?.serverId ?? task?.serverId;
        // The index may not have it yet: then the next start tells it.
        if (!serverId) continue;
        const place = await this.deps.servers.loadServer(read, serverId);
        if (task) {
          const bot = place.state.members.find(({ id }) => id === task.botId);
          this.notifyOfAsk(task, bot?.name ?? "A bot");
        } else if (message) {
          // Only whoever missed a call is told of its note.
          const content = isCallNote(messageId)
            ? callEnded("MISSED", 0)
            : message.content;
          this.notifyOf({ ...message, content }, place, userIds);
        }
      } catch (error) {
        // Such as a chat that is gone. The others are told all the same.
        console.warn(
          `[power-chat] couldn't go on notifying: ${(error as Error).message}`,
        );
      }
    }
  }
}
