/**
 * Telling people of a message who don't have the chat open:
 * {@link Telling.notifyOf} is called with every message that was stored.
 */
import type { Subgraph } from "@powerhousedao/reactor-api";
import { isCallNote } from "../../../editors/power-chat/lib/call-note.js";
import type { Access } from "../access/access.js";
import type { Bots } from "../bots/index.js";
import type { Task } from "../bots/kinds.js";
import { activeWindows, openWindows, placeKey, told } from "../core/cache.js";
import type { Tables } from "../core/tables.js";
import { ms, now } from "../core/time.js";
import type { MessageDto } from "../core/types.js";
import type { Names } from "../members/names.js";
import type { Finding } from "../messages/finding.js";
import { isMember, type ServerState } from "../permissions.js";
import type { Servers } from "../places/servers.js";
import { addDue, endDue, leftDue } from "../push-due.js";
import { type Posted, PushSender } from "../push-send.js";
import { endSubscription, levelFor } from "../push-store.js";
import type { Devices } from "./devices.js";

/** What {@link Telling} needs of the rest of the chat. */
export type TellingDeps = {
  readonly clientsOf: Subgraph["clientsOf"];
  readonly tables: Pick<Tables, "pushes" | "reads">;
  readonly servers: Pick<
    Servers,
    "isConversation" | "loadServer" | "serverDriveId"
  >;
  readonly finding: Pick<Finding, "findMessage">;
  readonly access: Pick<Access, "barred" | "viewOf">;
  readonly names: Pick<Names, "withFormerNames">;
  readonly devices: Pick<Devices, "devicesFor" | "pushService">;
  readonly bots: () => Pick<Bots, "taskRow">;
  /** Whether this subgraph is stopped, or replaced after a change of the code. */
  readonly isClosed: () => boolean;
};

/** Sends notifications of messages, to whoever may and wants to know. */
export class Telling {
  constructor(private readonly deps: TellingDeps) {}

  /**
   * Notifies people of a new message, after the post was answered; or `only`
   * these, of one that they weren't told of yet.
   */
  notifyOf(message: MessageDto, state: ServerState, only?: string[]): void {
    const channel = state.channels.find((c) => c.id === message.channelId);
    void (async () => {
      const read = this.deps.clientsOf(undefined).read;
      const driveId = await this.deps.servers.serverDriveId(
        read,
        message.serverId,
      );
      const { conversation } = await this.deps.servers.loadServer(
        read,
        message.serverId,
      );
      const posted: Posted = {
        id: message.id,
        serverId: message.serverId,
        driveId: driveId ?? message.serverId,
        channelId: message.channelId,
        channelName: channel?.name ?? "channel",
        authorId: message.authorId,
        authorName: message.authorName,
        content: message.content,
        createdAt: message.createdAt,
        replyToAuthorId: message.reply?.authorId ?? null,
        hasFiles: message.attachments.length > 0,
        members: await this.deps.names.withFormerNames(message.serverId, state),
        conversation: conversation?.kind ?? undefined,
      };
      await this.pushSender.posted(posted, only);
    })().catch((error: unknown) => {
      console.warn(
        `[power-chat] couldn't notify of a message: ${(error as Error).message}`,
      );
    });
  }

  /** Tells whoever a bot's task asks something, as if it had named them. */
  notifyOfAsk(task: Task, authorName: string): void {
    const { ask, serverId, channelId } = task;
    if (!ask) return;
    void (async () => {
      const read = this.deps.clientsOf(undefined).read;
      const { state, conversation } = await this.deps.servers.loadServer(
        read,
        serverId,
      );
      const channel = state.channels.find((c) => c.id === channelId);
      const posted: Posted = {
        id: ask.id,
        serverId,
        driveId:
          (await this.deps.servers.serverDriveId(read, serverId)) ?? serverId,
        channelId,
        channelName: channel?.name ?? "channel",
        authorId: task.botId,
        authorName,
        content: ask.question,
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

  private readonly pushSender = new PushSender({
    now: () => Date.now(),
    wait: (ms) =>
      new Promise((resolve) => {
        // A pending notification is no reason to keep a process alive. After a
        // code reload the next instance tells what is left; see push-due.ts.
        setTimeout(() => {
          if (!this.deps.isClosed()) resolve();
        }, ms).unref();
      }),
    subscriptions: (serverId) => this.deps.devices.devicesFor(serverId),
    levels: async (serverId, channelId, userIds) =>
      levelFor(
        await this.deps.tables.pushes(),
        serverId,
        channelId,
        userIds,
        now(),
        // Nobody writes in a conversation for no one in particular.
        (await this.deps.servers.isConversation(
          this.deps.clientsOf(undefined).read,
          serverId,
        ))
          ? "ALL"
          : undefined,
      ),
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
    lastRead: (userId, channelId) => this.lastRead(userId, channelId),
    current: async (message) => {
      if (message.ask) {
        const task = await this.deps.bots().taskRow(message.ask.taskId);
        return task?.ask_id === message.id ? message : null;
      }
      const found = await this.deps.finding.findMessage(message.id);
      if (found?.deleted) return null;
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
    done: async (message, userIds) =>
      endDue(await this.deps.tables.pushes(), message, userIds),
  });

  /** Asked when a push goes out, with the server and grants as they are then. */
  private async canStillSee(userId: string, message: Posted): Promise<boolean> {
    if (await this.deps.access.barred(message.serverId, userId)) return false;
    const { state, visible } = await this.deps.access.viewOf(
      this.deps.clientsOf(undefined).read,
      message.serverId,
      userId,
    );
    return isMember(state, userId) && visible.has(message.channelId);
  }

  /** Up to when someone has read a channel. */
  private async lastRead(
    userId: string,
    channelId: string,
  ): Promise<string | null> {
    const row = await (
      await this.deps.tables.reads()
    )
      .selectFrom("channel_reads")
      .select("last_read_at")
      .where("user_id", "=", userId)
      .where("channel_id", "=", channelId)
      .executeTakeFirst();
    return row?.last_read_at ?? null;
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
    const { serverId, channelId } = message;
    const read = this.deps.clientsOf(undefined).read;
    const isTalk = await this.deps.servers.isConversation(read, serverId);
    const at = placeKey(userId, isTalk ? "" : serverId);
    const lastRead = (await this.lastRead(userId, channelId)) ?? "";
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
        // The index may not have it yet: then the next start tells it.
        const message = await this.deps.finding.findMessage(messageId);
        if (!message) continue;
        const { state } = await this.deps.servers.loadServer(
          read,
          message.serverId,
        );
        this.notifyOf(message, state, userIds);
      } catch (error) {
        // Such as a chat that is gone. The others are told all the same.
        console.warn(
          `[power-chat] couldn't go on notifying: ${(error as Error).message}`,
        );
      }
    }
  }
}
