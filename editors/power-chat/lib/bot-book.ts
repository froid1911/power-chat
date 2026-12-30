/**
 * What is known of the bots in the open chats. A chat is asked once when it
 * opens, and again when something about it changed.
 */
import type { ChatApi } from "./api.js";
import {
  type AiBot,
  askDirectory,
  type Directory,
  type KnownBot,
  type Seeing,
  servicesAmong,
  type ServiceBot,
  unlisted,
} from "./bot-directory.js";
import { isPicture } from "./webhooks.js";

/** Several changes at once are one question. */
const GATHER_MS = 300;
/** After a question that failed; the last one counts from then on. */
const AGAIN_MS = [5_000, 20_000, 60_000, 5 * 60_000];

export type KnownBots = ReadonlyMap<string, KnownBot>;
export type AiBots = ReadonlyMap<string, AiBot>;
const NONE: readonly KnownBot[] = [];

export class BotBook {
  private readonly chats = new Map<string, readonly KnownBot[]>();
  /** Services that no chat lists, known by what they wrote. */
  private readonly met = new Map<string, ServiceBot>();
  private all: KnownBots = new Map();
  private ai: AiBots = new Map();
  private readonly seeing = new Map<string, Seeing>();
  private readonly listeners = new Set<() => void>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly asked = new Map<string, number>();
  /** How often in a row a chat couldn't be read, and when it is asked again. */
  private readonly failed = new Map<string, number>();
  private readonly retries = new Map<string, ReturnType<typeof setTimeout>>();
  /** The chats on the screen. */
  private readonly open = new Set<string>();
  /** The chats whose services were read once; what others have isn't known. */
  private readonly haveServices = new Set<string>();
  /** The chats whose services couldn't be read when it asked last. */
  private readonly unsure = new Set<string>();

  constructor(
    private readonly read: (
      serverId: string,
      seeing: Seeing,
      before: readonly KnownBot[],
    ) => Promise<Directory>,
  ) {}

  /** Every bot that is known; the same object until one of them changes. */
  readonly known = (): KnownBots => this.all;

  /** Those of them that an AI answers for, by their ids as members. */
  readonly knownAi = (): AiBots => this.ai;

  /** The bots of one chat; the same list until one of them changes. */
  of(serverId: string): readonly KnownBot[] {
    return this.chats.get(serverId) ?? NONE;
  }

  /** Whether what it knows of a chat's services may be wrong by now. */
  isUnsure(serverId: string): boolean {
    return this.unsure.has(serverId);
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** A bot's picture; null without one, undefined until that is known. */
  pictureOf(id: string): string | null | undefined {
    const bot = this.all.get(id);
    return bot && (isPicture(bot.picture) ? bot.picture : null);
  }

  /** A chat is on the screen, until what it gives back is called. */
  follow(serverId: string): () => void {
    this.open.add(serverId);
    return () => void this.open.delete(serverId);
  }

  /**
   * Asks for those of one chat, with what whoever looks can see there, or
   * could the last time. Without an answer, what was known stays, and it asks
   * again by itself.
   */
  async look(serverId: string, now?: Seeing): Promise<void> {
    if (now) this.seeing.set(serverId, now);
    const seeing = this.seeing.get(serverId);
    if (!seeing) return;
    const nth = (this.asked.get(serverId) ?? 0) + 1;
    this.asked.set(serverId, nth);
    const before = this.of(serverId);
    clearTimeout(this.retries.get(serverId));
    const read = await this.read(serverId, seeing, before).catch(() => null);
    // A newer question will say it better.
    if (this.asked.get(serverId) !== nth) return;
    if (!read || read.unread.length > 0) this.lookAgain(serverId);
    else this.failed.delete(serverId);
    const wasUnsure = this.unsure.has(serverId);
    if (seeing.hasServices && (!read || read.unread.includes("SERVICE")))
      this.unsure.add(serverId);
    else this.unsure.delete(serverId);
    // What is known of the bots stays the same objects.
    if (wasUnsure !== this.unsure.has(serverId)) this.notify();
    if (!read) return;
    const { bots, unread } = read;
    const isFirst =
      !unread.includes("SERVICE") && !this.haveServices.has(serverId);
    if (isFirst) this.haveServices.add(serverId);
    if (JSON.stringify(before) === JSON.stringify(bots)) {
      // Those met before are unlisted now, which wasn't known.
      if (isFirst && this.met.size > 0) this.tell();
      return;
    }
    this.chats.set(serverId, bots);
    // Asleep or gone since, its old messages are still those of a bot.
    for (const { id, kind, name, color } of before)
      if (kind === "SERVICE") this.met.set(id, unlisted(id, name, color));
    this.tell();
  }

  /** After a question that failed: soon at first, then more seldom. */
  private lookAgain(serverId: string): void {
    const times = this.failed.get(serverId) ?? 0;
    // Closed, it had its tries, and is asked anew once it opens. Until then it
    // isn't forgotten: a service of the other chats may be one of its own.
    if (times >= AGAIN_MS.length && !this.open.has(serverId)) return;
    this.failed.set(serverId, times + 1);
    clearTimeout(this.retries.get(serverId));
    const nth = this.asked.get(serverId);
    const again = () => {
      if (this.asked.get(serverId) !== nth) return;
      if (typeof document === "undefined" || !document.hidden)
        void this.look(serverId);
      else document.addEventListener("visibilitychange", again, { once: true });
    };
    this.retries.set(
      serverId,
      setTimeout(again, AGAIN_MS[Math.min(times, AGAIN_MS.length - 1)]),
    );
  }

  /** Asks again, in a moment. */
  lookSoon(serverId: string, withinMs = GATHER_MS): void {
    if (this.timers.has(serverId)) return;
    this.timers.set(
      serverId,
      setTimeout(() => {
        this.timers.delete(serverId);
        void this.look(serverId);
      }, withinMs),
    );
  }

  /** Learns from what is on show which webhooks are services. */
  meet(messages: Parameters<typeof servicesAmong>[0]): void {
    let isNew = false;
    for (const { id, name, color } of servicesAmong(messages)) {
      const before = this.met.get(id);
      // A reaction doesn't say what it is called; an answer does.
      if (before && (name === null || before.name !== "")) continue;
      this.met.set(id, unlisted(id, name ?? "", color));
      isNew = true;
    }
    if (isNew) this.tell();
  }

  private tell(): void {
    const isRead =
      this.haveServices.size > 0 &&
      [...this.seeing.keys()].every((id) => this.haveServices.has(id));
    this.all = new Map<string, KnownBot>([
      ...[...this.met].map(
        ([id, bot]) =>
          [id, isRead ? bot : { ...bot, isUnread: true as const }] as const,
      ),
      ...[...this.chats.values()].flat().map((bot) => [bot.id, bot] as const),
    ]);
    this.ai = new Map(
      [...this.all.values()].flatMap((bot) =>
        bot.kind === "AI" ? [[bot.id, bot] as const] : [],
      ),
    );
    this.notify();
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

const books = new Map<string, BotBook>();

/** One book for all chats of a person: a bot looks the same in each. */
export function botBookFor(api: ChatApi): BotBook {
  const key = `${api.graphqlBase}|${api.viewerId ?? ""}`;
  let book = books.get(key);
  if (!book) {
    book = new BotBook((serverId, seeing, before) =>
      askDirectory(api, serverId, seeing, before),
    );
    books.set(key, book);
  }
  return book;
}
