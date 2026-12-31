/**
 * What this process remembers, for as long as it runs: messages that were just
 * written, buckets that are open, who is online and which windows are in use.
 * It stays through a reload of the code. Power Chat runs in one process, and
 * this is one of the reasons.
 */
import { ActiveWindows, BACKGROUND_SILENCE_MS } from "../active.js";
import type { CallBudget, GifDto } from "../attachments.js";
import type { Call } from "../calls.js";
import type { Allowance } from "../messages/allowance.js";
import { type Presence, PresenceBook } from "../presence.js";
import type { ScanResult } from "../scan.js";
import { ToldBook } from "../told.js";
import type { Pace } from "../voice.js";
import type { LoadedServer, MessageDto, OpenBucket } from "./types.js";

export type ChatCache = {
  /** The archive this process protected and gave its icon. */
  archiveTended?: string;
  serverDrives?: Map<string, string>;
  gifs?: Map<string, { at: number; gifs: GifDto[] }>;
  gifBudget?: CallBudget;
  scans?: Map<string, Promise<ScanResult>>;
  /** Seals the addresses that films are played from. */
  passKey?: Buffer;
  open: Map<string, OpenBucket>;
  recent: Map<string, MessageDto>;
  locks: Map<string, Promise<unknown>>;
  online?: PresenceBook;
  floors: Map<string, { minMs: number; minSequence: number }>;
  active?: ActiveWindows;
  chiming?: ActiveWindows;
  opened?: ActiveWindows;
  told?: ToldBook;
  callReactions?: Pace;
  /** Calls in conversations, by conversation. */
  calls?: Map<string, Call>;
  /** What each call writes into its conversation, until it is over. */
  callNotes?: Map<string, Promise<MessageDto | null>>;
  /** Whose app has asked for calls: it isn't from before there were any. */
  callAskers?: Set<string>;
  callStarts?: Pace;
  pushTests?: Pace;
  /** Which ids are conversations; the rest are chat servers. */
  conversationIds?: Map<string, boolean>;
  conversationStarts?: Pace;
  /** Previews closed or put back, by who did it. */
  previewChanges?: Pace;
  /** Messages pinned or unpinned, by who did it. */
  pinChanges?: Pace;
  /** How much each person wrote lately, by kind. */
  allowances?: { [what: string]: Allowance | undefined };
  /** Documents found in the archive drive. */
  archived?: Set<string>;
  /** Servers and conversations as the live events of everyone see them. */
  glances?: Map<string, { at: number; server: Promise<LoadedServer> }>;
  /** Buckets made just now, which the index may not list yet. */
  newBuckets?: Map<string, Set<string>>;
  /** Channels whose grants couldn't all be brought in line. */
  mirrorAgain?: Map<string, { serverId: string; channelId: string }>;
};

export const CACHE_KEY = Symbol.for("power-chat.cache");

export const RECENT_LIMIT = 5000;

/**
 * A channel's name in what is kept by channel. Its id alone doesn't say which:
 * whoever makes a chat chooses the ids of its channels, and may choose those
 * of another chat.
 */
export const channelKey = (serverId: string, channelId: string): string =>
  `${serverId}/${channelId}`;

/** What this process remembers; the same after a reload of the code. */
export function cache(): ChatCache {
  const holder = globalThis as { [CACHE_KEY]?: ChatCache };
  holder[CACHE_KEY] ??= {
    open: new Map(),
    recent: new Map(),
    locks: new Map(),
    floors: new Map(),
  };
  return holder[CACHE_KEY];
}

/** Who is using which chat, by {@link placeKey}; kept across a code reload. */
export function activeWindows(): ActiveWindows {
  return (cache().active ??= new ActiveWindows());
}

/** Devices on which an open window plays its own sound, by {@link deviceKey}. */
export function chimingDevices(): ActiveWindows {
  return (cache().chiming ??= new ActiveWindows(BACKGROUND_SILENCE_MS));
}

/** Windows that have a chat open, in use or not, by {@link placeKey}. */
export function openWindows(): ActiveWindows {
  return (cache().opened ??= new ActiveWindows(BACKGROUND_SILENCE_MS));
}

/** What told whom of a message, on which device. */
export function told(): ToldBook {
  return (cache().told ??= new ToldBook());
}

/** Who is online; on the cache, so a code reload keeps it. */
export function online(): PresenceBook {
  return (cache().online ??= new PresenceBook());
}

export function livePresence(serverId: string): Presence[] {
  return online().live(serverId, Date.now());
}

/** Someone in a server's chat, or with "" in any: they see their conversations. */
export const placeKey = (userId: string, serverId: string) =>
  `${userId}\n${serverId}`;

/** Someone can only speak for a device they are signed in on. */
export const deviceKey = (userId: string, serverId: string, endpoint: string) =>
  [userId, serverId, endpoint].join("\n");

/** Keeps a message that was just written, which the index may not have yet. */
export function remember(message: MessageDto): void {
  const recent = cache().recent;
  recent.delete(message.id);
  recent.set(message.id, message);
  if (recent.size > RECENT_LIMIT) {
    const oldest = recent.keys().next().value;
    if (oldest !== undefined) recent.delete(oldest);
  }
}

/** Runs `task` after every earlier task with the same key. */
export async function withLock<T>(
  key: string,
  task: () => Promise<T>,
): Promise<T> {
  const locks = cache().locks;
  const previous = locks.get(key) ?? Promise.resolve();
  const run = previous.then(task, task);
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  locks.set(key, settled);
  try {
    return await run;
  } finally {
    if (locks.get(key) === settled) locks.delete(key);
  }
}
