/**
 * Decides who gets a push notification for a new message, and when. Posting
 * never waits for it, and nothing here can make posting fail.
 *
 * Each device has one notification per channel that updates in place. What
 * was sent when is kept in memory, like presence: a restart forgets it.
 */
import { mentions } from "../../editors/power-chat/lib/mentions.js";
import { channelTag } from "../../editors/power-chat/lib/push.js";
import type { Level, Subscription } from "./push-store.js";

/** Time to read a message, or delete it, before anyone is notified. */
const READING_TIME_MS = 5_000;
/**
 * And this much more, before another device of someone rings whose chat is
 * open somewhere: its sound has told them there, and they may be looking.
 */
const LOOKING_TIME_MS = 25_000;
/** At most one update of a channel's notification in this time. */
const UPDATE_EVERY_MS = 10_000;
/** Messages that aren't mentions make a sound at most this often. */
const SOUND_EVERY_MS = 30_000;
const RETRY_AFTER_MS = 10_000;
const MAX_TEXT = 140;
const MAX_PARALLEL = 20;
/** A channel's state is forgotten once it is this old. */
const FORGET_AFTER_MS = 6 * 60 * 60 * 1000;
const MAX_COUNTED = 100;

export type Posted = {
  id: string;
  serverId: string;
  driveId: string;
  channelId: string;
  channelName: string;
  authorId: string;
  authorName: string;
  content: string;
  createdAt: string;
  replyToAuthorId: string | null;
  hasFiles: boolean;
  /** With the names they had here before, if any. */
  members: Array<{ id: string; name: string; former?: string[] }>;
  /** Set for a message in no server's channel. */
  conversation?: "DIRECT" | "GROUP";
};

/** What Connect's push worker shows. */
export type PushPayload = {
  title: string;
  body: string;
  tag: string;
  path: string;
  icon: string;
  silent: boolean;
};

export type PushDeps = {
  now(): number;
  wait(ms: number): Promise<void>;
  subscriptions(serverId: string): Promise<Subscription[]>;
  levels(
    serverId: string,
    channelId: string,
    userIds: string[],
  ): Promise<Map<string, Level>>;
  /** Whether someone is using Power Chat right now, on any device. */
  isActive(userId: string): boolean;
  /** Whether the chat is open on this device and plays a sound itself. */
  isChiming(device: Subscription): boolean;
  /** Whether it is on any device of theirs, also one without notifications. */
  isHeard(device: Subscription): boolean;
  /** Up to when someone has read the channel. */
  lastRead(userId: string, channelId: string): Promise<string | null>;
  isDeleted(messageId: string): Promise<boolean>;
  /** Whether someone may still read the channel. */
  canSee(userId: string, message: Posted): Promise<boolean>;
  /** Resolves to the push service's HTTP status. */
  send(subscription: Subscription, payload: PushPayload): Promise<number>;
  remove(endpoint: string): Promise<void>;
};

/** One device's notification of one channel. */
type Thread = {
  /** When the messages it counts were posted, in that order. */
  times: string[];
  /** The same of the newest one it showed, or is about to. */
  newest: string;
  sentAt: number;
  soundAt: number;
  /** An update is on its way. */
  waiting: boolean;
  /** The newest message, until a notification shows it. */
  unsent: Posted | null;
};

/** Gone, or made for another key (403): it will never work again. */
const isGone = (status: number) => [403, 404, 410].includes(status);

export class PushSender {
  private readonly threads = new Map<string, Thread>();
  private running = 0;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly deps: PushDeps) {}

  /** Notifies whoever should hear of a message that was just posted. */
  async posted(message: Posted): Promise<void> {
    const { deps } = this;
    const listeners = (await deps.subscriptions(message.serverId)).filter(
      (s) => s.userId !== message.authorId,
    );
    if (listeners.length === 0) return;
    const people = new Map(message.members.map((m) => [m.id, m]));
    const userIds = [...new Set(listeners.map((s) => s.userId))];
    const levels = await deps.levels(
      message.serverId,
      message.channelId,
      userIds,
    );
    /** Who hears of it, and whether it mentions them. */
    const hearers = new Map<string, boolean>();
    for (const userId of userIds) {
      const person = people.get(userId);
      const level = levels.get(userId) ?? "MENTIONS";
      if (person === undefined || level === "NOTHING") continue;
      const mentioned =
        message.replyToAuthorId === userId ||
        mentions(message.content, {
          ...person,
          others: message.members
            .filter((m) => m.id !== userId)
            .map((m) => m.name),
        });
      if (mentioned || level === "ALL") hearers.set(userId, mentioned);
    }
    if (hearers.size === 0) return;

    await deps.wait(READING_TIME_MS);
    if (await deps.isDeleted(message.id)) return;
    this.forgetOld();
    await Promise.all(
      listeners.map(async (device) => {
        const mentioned = hearers.get(device.userId);
        if (mentioned === undefined) return;
        if (deps.isHeard(device) && !deps.isChiming(device)) {
          await deps.wait(LOOKING_TIME_MS);
          if (await deps.isDeleted(message.id)) return;
        }
        await this.notify(device, message, mentioned);
      }),
    );
  }

  /** Shows the message on a device now, or with the channel's next update. */
  private async notify(
    device: Subscription,
    message: Posted,
    mentioned: boolean,
  ): Promise<void> {
    const { deps } = this;
    const key = `${device.endpoint}\n${message.serverId}\n${message.channelId}`;
    let thread = this.threads.get(key);
    if (!thread) {
      thread = {
        times: [],
        newest: "",
        sentAt: -Infinity,
        soundAt: -Infinity,
        waiting: false,
        unsent: null,
      };
      this.threads.set(key, thread);
    }
    const { createdAt } = message;
    thread.times = [...thread.times, createdAt].sort().slice(-MAX_COUNTED);
    // This one waited while the chat was open elsewhere, and a later one came
    // first: that stays on the screen, and this only counts.
    if (!mentioned && createdAt < thread.newest) return;
    if (createdAt > thread.newest) thread.newest = createdAt;
    thread.unsent = message;
    if (mentioned) return this.show(device, thread, true);
    if (thread.waiting) return;

    const pause = thread.sentAt + UPDATE_EVERY_MS - deps.now();
    if (pause > 0) {
      thread.waiting = true;
      await deps.wait(pause);
      thread.waiting = false;
    }
    await this.show(device, thread, false);
  }

  /** Sends a channel's notification as it stands, if it is still wanted. */
  private async show(
    { userId, endpoint }: Subscription,
    thread: Thread,
    mentioned: boolean,
  ): Promise<void> {
    const { deps } = this;
    const message = thread.unsent;
    // A mention may have shown it while an update waited.
    if (!message) return;
    thread.unsent = null;
    if (deps.isActive(userId)) return;
    const read = (await deps.lastRead(userId, message.channelId)) ?? "";
    thread.times = thread.times.filter((time) => time > read);
    if (thread.times.length === 0) return;
    if (!(await deps.canSee(userId, message))) return;
    // Asked for again: it may have changed since, such as by signing out.
    const device = (await deps.subscriptions(message.serverId)).find(
      (s) => s.userId === userId && s.endpoint === endpoint,
    );
    if (!device) return;
    const now = deps.now();
    const silent = !mentioned && now - thread.soundAt < SOUND_EVERY_MS;
    thread.sentAt = now;
    if (!silent) thread.soundAt = now;
    const count = mentioned ? 1 : thread.times.length;
    await this.deliver(
      device,
      payloadOf(message, device, count, silent || deps.isChiming(device)),
    );
  }

  private async deliver(
    device: Subscription,
    payload: PushPayload,
  ): Promise<void> {
    const attempt = () =>
      this.limited(() => this.deps.send(device, payload)).catch(() => 0);
    const first = await attempt();
    if (first >= 200 && first < 300) return;
    // Google has answered 410 for a brand-new subscription: ask twice.
    if (!isGone(first) && first !== 0 && first < 500) return;
    await this.deps.wait(RETRY_AFTER_MS);
    const second = await attempt();
    if (isGone(first) && isGone(second)) {
      await this.deps.remove(device.endpoint);
    }
  }

  private async limited<T>(job: () => Promise<T>): Promise<T> {
    if (this.running >= MAX_PARALLEL) {
      await new Promise<void>((go) => this.queue.push(go));
    } else {
      this.running++;
    }
    try {
      return await job();
    } finally {
      // The next in line takes over this one's place.
      const next = this.queue.shift();
      if (next) next();
      else this.running--;
    }
  }

  private forgetOld(): void {
    const cutoff = this.deps.now() - FORGET_AFTER_MS;
    for (const [key, thread] of this.threads) {
      const newest = Date.parse(thread.times.at(-1) ?? "") || 0;
      if (!thread.waiting && newest < cutoff) this.threads.delete(key);
    }
  }
}

function payloadOf(
  message: Posted,
  device: Subscription,
  count: number,
  silent: boolean,
): PushPayload {
  const { conversation } = message;
  const channel = conversation
    ? message.channelName
    : `#${message.channelName}`;
  const text =
    message.content.trim() || (message.hasFiles ? "Sent a file" : "");
  const query = `${conversation ? "dm" : "channel"}=${encodeURIComponent(message.channelId)}`;
  return {
    ...(device.hideText
      ? {
          title: conversation ? "New message" : `New message in ${channel}`,
          body: "",
        }
      : count > 1
        ? {
            title: `${conversation === "DIRECT" ? message.authorName : channel}: ${count} new messages`,
            body: shorten(`${message.authorName}: ${text}`),
          }
        : {
            title:
              conversation === "DIRECT"
                ? message.authorName
                : `${message.authorName} in ${channel}`,
            body: shorten(text),
          }),
    tag: channelTag(message.serverId, message.channelId),
    path: `${device.drivePath}?${query}`,
    icon: device.iconDriveId ?? message.driveId,
    silent,
  };
}

function shorten(text: string): string {
  const characters = [...text];
  if (characters.length <= MAX_TEXT) return text;
  return `${characters.slice(0, MAX_TEXT - 1).join("")}…`;
}
