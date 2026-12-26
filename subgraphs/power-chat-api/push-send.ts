/**
 * Decides who gets a push notification for a new message, and when. Posting
 * never waits for it, and nothing here can make posting fail.
 *
 * Each device has one notification per channel that updates in place. What
 * was sent when is kept in memory, like presence: a restart forgets it. What
 * is still to be told isn't: see push-due.ts.
 */
import { mentions } from "../../editors/power-chat/lib/mentions.js";
import { plainText } from "../../editors/power-chat/lib/message-text.js";
import { citesAsText } from "./bots/cites.js";
import { channelTag } from "../../editors/power-chat/lib/push.js";
import type { Level, Subscription } from "./push-store.js";

/** Time to read a message, or delete it, before anyone is notified. */
const READING_TIME_MS = 5_000;
/**
 * And this much more, before another device of someone rings whose chat is
 * open somewhere: its sound has told them there, and they may be looking.
 */
const LOOKING_TIME_MS = 25_000;
/** Notifications within this time come together: one sound is enough. */
const TOGETHER_MS = 3_000;
/** At most one update of a channel's notification in this time. */
const UPDATE_EVERY_MS = 10_000;
/** Messages that aren't mentions make a sound at most this often. */
const SOUND_EVERY_MS = 30_000;
/** How often to look whether someone still uses the chat. */
const LOOK_AGAIN_MS = 5_000;
/** The pauses after which a push that wasn't taken is sent again. */
const RETRY_AFTER_MS = [10_000, 60_000, 5 * 60_000];
/**
 * An address has ended once the push service said so this often in a row, which
 * takes a minute by the pauses above, however many messages come: Google may
 * say it of a brand-new one for its first seconds.
 */
const GONE_AFTER = 3;
/** The longest pause that a push service may ask for. */
const MAX_PAUSE_MS = 15 * 60_000;
/**
 * How long a push service keeps it for a device that is off: a night for what
 * is meant for someone in person. Not longer, or a computer that starts in the
 * morning would show what they have long read on their phone.
 */
const TTL_SECONDS = { personal: 12 * 60 * 60, other: 4 * 60 * 60 };
const MAX_TEXT = 140;
const MAX_PARALLEL = 20;
/** A channel's state is forgotten once it is this old. */
const FORGET_AFTER_MS = 6 * 60 * 60 * 1000;
const MAX_COUNTED = 100;
/** So many of the newest may be shown, should a later one be deleted. */
const MAX_UNSENT = 5;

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
  /**
   * Set for what a bot's task asks someone, which is in its room and no
   * message: where it leads, the card, and what stands above it.
   */
  ask?: { taskId: string; cardId: string; title: string };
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

/** What a push service said. */
export type PushAnswer = {
  /** 0 when it didn't answer. */
  status: number;
  /** Its reason for refusing, in its own words. */
  reason?: string;
  /** When it wants to be asked again. */
  retryAfterMs?: number;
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
  /**
   * Whether someone is using a chat right now, on any device, that shows
   * them this message.
   */
  isActive(userId: string, message: Posted): boolean;
  /** Whether the chat is open on this device and plays a sound itself. */
  isChiming(device: Subscription): boolean;
  /** Whether it is on any device of theirs, also one without notifications. */
  isHeard(device: Subscription): boolean;
  /** Up to when someone has read the channel. */
  lastRead(userId: string, channelId: string): Promise<string | null>;
  /** A message as it is now, or null once it is deleted. */
  current(message: Posted): Promise<Posted | null>;
  /** Whether someone may still read the channel. */
  canSee(userId: string, message: Posted): Promise<boolean>;
  send(
    subscription: Subscription,
    payload: PushPayload,
    ttlSeconds: number,
  ): Promise<PushAnswer>;
  /** Forgets a device whose address will never work again. */
  remove(endpoint: string): Promise<void>;
  /**
   * Writes down who is still to be told, in case of a restart: people it is
   * meant for, or others who want to hear of every message.
   */
  due(message: Posted, userIds: string[], mentioned: boolean): Promise<void>;
  /** They were told, or don't need to be. */
  done(message: Posted, userIds: string[]): Promise<void>;
};

/** One device's notification of one channel. */
type Thread = {
  /** When the messages it counts were posted, in that order. */
  times: string[];
  /** The same of the newest one it showed, or is about to. */
  newest: string;
  sentAt: number;
  soundAt: number;
  /** The next update, once the pause since the last one is over. */
  update: Promise<void> | null;
  /** Its person uses the chat. They are told of what they left unread. */
  held: Held | null;
  /** One is on its way, or was refused and waits to be sent again. */
  telling: Promise<void> | null;
  /** What no notification has shown yet, the newest last. */
  unsent: News[];
  /** How often in a row it wasn't taken, and how often as an ended address. */
  failures: number;
  gone: number;
};
type News = {
  message: Posted;
  mentioned: boolean;
  /** How often it was refused. */
  tries: number;
};
/**
 * What waits for someone to leave the chat: the newest message that mentions
 * them, and the newest of the others since.
 */
type Held = { mention?: Waiting; other?: Waiting };
type Waiting = { resolve(): void; reject(error: unknown): void };

/**
 * Whether an address will never work again: it ended, or it was made for
 * another key (403). A 403 may also be about the token that this server signed,
 * say with a clock that is wrong: "permission denied: invalid JWT" at Google,
 * "BadJwtToken" at Apple. The device can't help that.
 */
export const isGone = ({ status, reason = "" }: PushAnswer): boolean =>
  status === 404 ||
  status === 410 ||
  (status === 403 && !/permission denied|jwt|^bad/i.test(reason));

/**
 * Whether it may be taken later: too many, broken for now, or no answer. And a
 * server whose token is refused (401, 403) may get its clock set right.
 */
const mayPass = ({ status }: PushAnswer) =>
  [0, 401, 403, 429].includes(status) || status >= 500;

export class PushSender {
  private readonly threads = new Map<string, Thread>();
  /** The people who use a chat and have news waiting, until they stop. */
  private readonly using = new Map<string, Promise<void>>();
  /** When each device last made a sound, by its address. */
  private readonly rang = new Map<string, number>();
  private running = 0;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly deps: PushDeps) {}

  /**
   * Notifies whoever should hear of a message that was just posted. After a
   * restart, only those who are still to be told.
   */
  async posted(message: Posted, only?: string[]): Promise<void> {
    const { deps } = this;
    const hearers = await this.hearersOf(message, only);
    const everyone = only ?? [...hearers.keys()];
    if (everyone.length === 0) return;
    if (!only) await this.writeDown(message, hearers);

    if (hearers.size > 0) await deps.wait(READING_TIME_MS);
    if (hearers.size === 0 || !(await deps.current(message))) {
      return deps.done(message, everyone);
    }
    this.forgetOld();
    await Promise.all(
      [...hearers].map(async ([userId, { mentioned, devices }]) => {
        await Promise.all(
          devices.map((device) => this.reach(device, message, mentioned)),
        );
        await deps.done(message, [userId]);
      }),
    );
    // Whoever no longer wants to hear of it doesn't wait any more either.
    if (only) await deps.done(message, only);
  }

  private async writeDown(
    message: Posted,
    hearers: Map<string, { mentioned: boolean }>,
  ): Promise<void> {
    for (const meant of [true, false]) {
      const people = [...hearers].filter(([, h]) => h.mentioned === meant);
      if (people.length === 0) continue;
      await this.deps.due(
        message,
        people.map(([userId]) => userId),
        meant,
      );
    }
  }

  /** Who hears of it, on which devices, and whether it mentions them. */
  private async hearersOf(message: Posted, only?: string[]) {
    const { deps } = this;
    const hearers = new Map<
      string,
      { mentioned: boolean; devices: Subscription[] }
    >();
    const listeners = (await deps.subscriptions(message.serverId)).filter(
      (s) =>
        s.userId !== message.authorId && (!only || only.includes(s.userId)),
    );
    if (listeners.length === 0) return hearers;
    const members = new Set(message.members.map((m) => m.id));
    const userIds = [...new Set(listeners.map((s) => s.userId))];
    const levels = await deps.levels(
      message.serverId,
      message.channelId,
      userIds,
    );
    for (const userId of userIds) {
      const level = levels.get(userId) ?? "MENTIONS";
      if (!members.has(userId) || level === "NOTHING") continue;
      const mentioned = isMeantFor(message, userId);
      if (!mentioned && level !== "ALL") continue;
      const devices = listeners.filter((s) => s.userId === userId);
      hearers.set(userId, { mentioned, devices });
    }
    return hearers;
  }

  /** Tells one device, after one where the chat is open had its time. */
  private async reach(
    device: Subscription,
    message: Posted,
    mentioned: boolean,
  ): Promise<void> {
    const { deps } = this;
    if (deps.isHeard(device) && !deps.isChiming(device)) {
      const until = deps.now() + LOOKING_TIME_MS;
      // Closed there, it needs no more time. Two looks: it may only reload.
      for (let looks = 0; looks < 2 && deps.now() < until;) {
        await deps.wait(LOOK_AGAIN_MS);
        looks = deps.isHeard(device) ? 0 : looks + 1;
      }
      if (!(await deps.current(message))) return;
    }
    await this.notify(device, message, mentioned);
  }

  /** Shows the message on a device now, or with the channel's next update. */
  private notify(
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
        update: null,
        held: null,
        telling: null,
        unsent: [],
        failures: 0,
        gone: 0,
      };
      this.threads.set(key, thread);
    }
    const { createdAt } = message;
    thread.times = [...thread.times, createdAt].sort().slice(-MAX_COUNTED);
    // This one waited while the chat was open elsewhere, and a later one came
    // first: that stays on the screen, and this only counts.
    if (!mentioned && !thread.held && createdAt < thread.newest) {
      return Promise.resolve();
    }
    if (createdAt > thread.newest) thread.newest = createdAt;
    const news = { message, mentioned, tries: 0 };
    thread.unsent = newestOf([...thread.unsent, news]);
    return this.next(device, thread, mentioned);
  }

  /** Tells of what is unsent: a mention now, others not too often. */
  private next(
    device: Subscription,
    thread: Thread,
    mentioned: boolean,
  ): Promise<void> {
    const { deps } = this;
    if (mentioned) return this.show(device, thread, true);
    if (thread.update) return thread.update;
    const pause = thread.sentAt + UPDATE_EVERY_MS - deps.now();
    if (pause <= 0) return this.show(device, thread, false);
    thread.update = deps.wait(pause).then(() => {
      thread.update = null;
      return this.show(device, thread, false);
    });
    return thread.update;
  }

  /**
   * Tells a device what is new in a channel. Whoever uses the chat sees it
   * there; but they may leave without having read it, so it is kept for then.
   */
  private show(
    device: Subscription,
    thread: Thread,
    /** Whether someone waits for this to tell of a mention. */
    mentioned: boolean,
  ): Promise<void> {
    // It goes along with the one that is sent again, or right after this one.
    if (thread.telling) return thread.telling;
    if (!thread.held) {
      const message = thread.unsent.at(-1)?.message;
      // A mention may have told of it while an update waited.
      if (!message) return Promise.resolve();
      if (!this.deps.isActive(device.userId, message)) {
        return this.tell(device, thread);
      }
      const held: Held = {};
      thread.held = held;
      void this.untilAway(device.userId, message)
        .then(() => {
          thread.held = null;
          return this.tell(device, thread);
        })
        .then(
          () => [held.mention, held.other].forEach((it) => it?.resolve()),
          (error) =>
            [held.mention, held.other].forEach((it) => it?.reject(error)),
        );
    }
    // Some use a chat all day: a message only waits until the next one does,
    // which stands for all before it. But for a mention only another does.
    const { held } = thread;
    held.other?.resolve();
    held.other = undefined;
    if (mentioned) held.mention?.resolve();
    return new Promise((resolve, reject) => {
      held[mentioned ? "mention" : "other"] = { resolve, reject };
    });
  }

  /** Until someone has stopped using the chat, however long that takes. */
  private untilAway(userId: string, message: Posted): Promise<void> {
    const key = `${userId}\n${message.conversation ? "" : message.serverId}`;
    let away = this.using.get(key);
    if (!away) {
      away = (async () => {
        // Away for two looks in a row: a glance at another window isn't it.
        for (let looks = 0; looks < 2;) {
          await this.deps.wait(LOOK_AGAIN_MS);
          looks = this.deps.isActive(userId, message) ? 0 : looks + 1;
        }
        this.using.delete(key);
      })();
      this.using.set(key, away);
    }
    return away;
  }

  /**
   * Sends a channel's notification, one at a time: what comes while it is on
   * its way, or waits to be sent again, is told after it or with it.
   */
  private tell(device: Subscription, thread: Thread): Promise<void> {
    const telling = (async () => {
      try {
        const pause = await this.send(device, thread);
        if (pause > 0) await this.deps.wait(pause);
      } finally {
        thread.telling = null;
      }
      const { unsent } = thread;
      if (unsent.length === 0) return;
      await this.next(device, thread, unsent.some(isMention));
    })();
    thread.telling = telling;
    return telling;
  }

  /**
   * Sends a channel's notification as it stands, if it is still wanted. The
   * answer is how long to wait before it is sent again, or 0.
   */
  private async send(
    { userId, endpoint }: Subscription,
    thread: Thread,
  ): Promise<number> {
    const { deps } = this;
    const { unsent, soundAt } = thread;
    if (unsent.length === 0) return 0;
    thread.unsent = [];
    const { serverId, channelId } = unsent[0].message;
    const read = (await deps.lastRead(userId, channelId)) ?? "";
    thread.times = thread.times.filter((time) => time > read);
    const unread = await this.wanted(
      userId,
      unsent.filter(({ message }) => message.createdAt > read),
    );
    // The newest that is meant for them, else the newest.
    const news = unread.findLast(isMention) ?? unread.at(-1);
    if (!news) return 0;
    const { message, mentioned } = news;
    if (!(await deps.canSee(userId, message))) return 0;
    // Asked for again: it may have changed since, such as by signing out.
    const device = (await deps.subscriptions(serverId)).find(
      (s) => s.userId === userId && s.endpoint === endpoint,
    );
    if (!device) return 0;
    const now = deps.now();
    const isQuiet =
      deps.isChiming(device) ||
      // Such as when they leave the chat with news in many channels.
      now - (this.rang.get(endpoint) ?? -Infinity) < TOGETHER_MS ||
      (!mentioned && now - soundAt < SOUND_EVERY_MS);
    thread.sentAt = now;
    if (mentioned || now - soundAt >= SOUND_EVERY_MS) thread.soundAt = now;
    if (!isQuiet) this.rang.set(endpoint, now);
    const count = mentioned ? 1 : thread.times.length;
    const personal = mentioned || message.conversation !== undefined;
    const answer = await this.limited(() =>
      deps.send(
        device,
        payloadOf(message, device, count, isQuiet),
        personal ? TTL_SECONDS.personal : TTL_SECONDS.other,
      ),
    ).catch((): PushAnswer => ({ status: 0 }));
    if (answer.status >= 200 && answer.status < 300) {
      thread.failures = 0;
      thread.gone = 0;
      return 0;
    }

    // Nobody heard anything yet.
    thread.soundAt = soundAt;
    thread.gone = isGone(answer) ? thread.gone + 1 : 0;
    if (thread.gone === GONE_AFTER) {
      thread.unsent = [];
      await deps.remove(endpoint);
      return 0;
    }
    // Each is given up after its own last try, whatever came before it.
    const again = unread
      .map((it) => ({ ...it, tries: it.tries + 1 }))
      .filter(({ tries }) => tries <= RETRY_AFTER_MS.length);
    const isOver = thread.gone === 0 && !mayPass(answer);
    if (!isOver) thread.unsent = newestOf([...again, ...thread.unsent]);
    if (isOver || thread.unsent.length === 0) {
      thread.failures = 0;
      return 0;
    }
    const pause = RETRY_AFTER_MS[thread.failures] ?? RETRY_AFTER_MS.at(-1)!;
    thread.failures++;
    return Math.min(Math.max(pause, answer.retryAfterMs ?? 0), MAX_PAUSE_MS);
  }

  /**
   * What someone still wants to hear of, as it is now: messages are edited and
   * deleted while they wait, and people change what they want to hear.
   */
  private async wanted(userId: string, waiting: News[]): Promise<News[]> {
    const { deps } = this;
    if (waiting.length === 0) return [];
    const { serverId, channelId } = waiting[0].message;
    const levels = await deps.levels(serverId, channelId, [userId]);
    const level = levels.get(userId) ?? "MENTIONS";
    if (level === "NOTHING") return [];
    const now = await Promise.all(
      waiting.map(({ message }) => deps.current(message)),
    );
    return waiting.flatMap((news, i) => {
      const message = now[i];
      if (!message) return [];
      const mentioned = isMeantFor(message, userId);
      if (!mentioned && level !== "ALL") return [];
      return [{ ...news, message, mentioned }];
    });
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
    for (const [endpoint, at] of this.rang) {
      if (at < cutoff) this.rang.delete(endpoint);
    }
    for (const [key, thread] of this.threads) {
      const newest = Date.parse(thread.times.at(-1) ?? "") || 0;
      const busy = thread.update ?? thread.held ?? thread.telling;
      if (!busy && newest < cutoff) this.threads.delete(key);
    }
  }
}

const isMention = ({ mentioned }: { mentioned: boolean }) => mentioned;

/** Whether a message answers someone, or names them. */
function isMeantFor(message: Posted, userId: string): boolean {
  if (message.replyToAuthorId === userId) return true;
  const person = message.members.find((m) => m.id === userId);
  if (!person) return false;
  const others = message.members.filter((m) => m !== person);
  return mentions(message.content, {
    ...person,
    others: others.map((m) => m.name),
  });
}

/** Few, in order, and never without the last one that is meant for them. */
function newestOf(news: News[]): News[] {
  const sorted = news.toSorted((a, b) =>
    a.message.createdAt.localeCompare(b.message.createdAt),
  );
  const kept = sorted.slice(-MAX_UNSENT);
  const mention = sorted.findLast(isMention);
  return !mention || kept.includes(mention) ? kept : [mention, ...kept];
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
    plainText(citesAsText(message.content)).trim() ||
    (message.hasFiles ? "Sent a file" : "");
  const at = message.ask
    ? `&message=${encodeURIComponent(message.ask.cardId)}`
    : "";
  const query = `${conversation ? "dm" : "channel"}=${encodeURIComponent(message.channelId)}${at}`;
  return {
    ...(device.hideText
      ? {
          title: conversation ? "New message" : `New message in ${channel}`,
          body: "",
        }
      : message.ask
        ? {
            title: shorten(
              `${message.authorName} needs you: ${message.ask.title}`,
            ),
            body: shorten(text),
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
