/**
 * The person's direct conversations and groups. One store for the page, like
 * the unread counts: the list in the app and the badge in Connect share it,
 * and it stays when another chat drive opens.
 */
import type { ChatApi, ChatEvent, Talk, TalkCall } from "./api.js";
import { isBanned } from "./bans.js";
import { isBot } from "./bot-ids.js";
import { callTag } from "./call-note.js";
import type { Channel, ServerState } from "./server.js";
import {
  createMarks,
  createOwnReads,
  noNotices,
  type Notices,
  notices,
} from "./notices.js";
import { pollWhileSeen } from "./poll.js";
import { channelTag } from "./push.js";

export type TalkSource = Pick<
  ChatApi,
  | "graphqlBase"
  | "viewerId"
  | "talks"
  | "talksCatchingUp"
  | "calls"
  | "myEvents"
  | "markRead"
>;
type EventListener = (event: ChatEvent) => void;

/** Tells this page apart from the person's others. */
const WINDOW_ID = crypto.randomUUID();
/** How often to ask again while the server catches up. */
export const CATCH_UP_MS = 10_000;
/** The same while there is a call, should news of it get lost. */
const CALL_POLL_MS = 5_000;

type Entry = {
  source: TalkSource;
  talks: Talk[] | null;
  /** Null until known, and where the server has no calls yet. */
  calls: TalkCall[] | null;
  /** While asking for them, until the answer to the latest question. */
  callsAsked: Promise<void> | null;
  callsStale: boolean;
  callsAgain: ReturnType<typeof setTimeout> | null;
  /** The server has more than it can list; asked again soon. */
  catchingUp: boolean;
  again: ReturnType<typeof setTimeout> | null;
  connected: boolean;
  listeners: Set<() => void>;
  events: Set<EventListener>;
  stop: () => void;
  /** An answer asked for before a change must not undo it. */
  version: number;
  /** Questions for the list so far, and the latest that was answered. */
  asked: number;
  answered: number;
  /** When it was last asked for, and when the one at hand was. */
  askedAt: number;
  listedAt: number;
  soon: ReturnType<typeof setTimeout> | null;
};

const keyOf = (source: TalkSource) =>
  `${source.graphqlBase}|${source.viewerId ?? ""}`;

export function createTalkStore(
  pollMs: number,
  settleMs: number,
  catchUpMs = CATCH_UP_MS,
  notices: Notices = noNotices,
) {
  const ownReads = createOwnReads();
  const marks = createMarks();
  const entries = new Map<string, Entry>();
  const told = (entry: Entry) => {
    for (const listener of entry.listeners) listener();
  };

  /** The notifications of a conversation: of messages, and a missed call. */
  const tagsOf = (entry: Entry, id: string): string[] => {
    const calling = entry.calls?.some((c) => c.conversationId === id);
    return [channelTag(id, id), ...(calling ? [] : [callTag(id)])];
  };

  const load = async (entry: Entry): Promise<void> => {
    const nth = ++entry.asked;
    const { version } = entry;
    const place = marks.ask();
    const askedAt = Date.now();
    entry.askedAt = askedAt;
    // Better no word of it than one that stays.
    const behind = entry.source.talksCatchingUp().catch(() => false);
    const show = async (talks: Talk[] | null): Promise<void> => {
      const catchingUp = await behind;
      // A newer question was answered first.
      if (nth < entry.answered) return;
      if (entry.catchingUp !== catchingUp) {
        entry.catchingUp = catchingUp;
        told(entry);
      }
      if (entry.again) clearTimeout(entry.again);
      entry.again =
        catchingUp && entry.listeners.size > 0
          ? setTimeout(() => void load(entry), catchUpMs)
          : null;
      if (!talks) return;
      if (version !== entry.version) {
        // Only this answer knew what else is new. A later one may be on its way.
        if (nth === entry.asked && entry.listeners.size > 0) loadSoon(entry);
        return;
      }
      entry.answered = nth;
      entry.listedAt = askedAt;
      // Where the server may not know yet what was read, the count here stands:
      // it has what came after.
      const here = new Map(entry.talks?.map((t) => [t.id, t.unread]));
      entry.talks = talks.map((t) =>
        marks.isNewerThan(place, t.id)
          ? { ...t, unread: here.get(t.id) ?? 0 }
          : t,
      );
      told(entry);
    };
    await new Promise<void>((shown) => {
      void notices
        .askTidily(
          async () => {
            const talks = await entry.source.talks();
            await show(talks);
            // The list is there. Only taking down notifications waits, for
            // whether one of them rings, if that is being asked too.
            shown();
            await entry.callsAsked;
            return talks;
          },
          (talks, tag) =>
            talks.some(
              (t) => t.unread === 0 && tagsOf(entry, t.id).includes(tag),
            ),
        )
        // Offline: keep what we have. Banned: there is nothing to have.
        .catch((error: unknown) => show(isBanned(error) ? [] : null))
        .finally(shown);
    });
  };
  /**
   * At once with each event: in a tab that nobody sees, a timer may take a
   * minute, and a call has stopped ringing by then.
   */
  const loadCalls = (entry: Entry): Promise<void> => {
    entry.callsStale = true;
    entry.callsAsked ??= askForCalls(entry).finally(() => {
      entry.callsAsked = null;
    });
    return entry.callsAsked;
  };
  const askForCalls = async (entry: Entry): Promise<void> => {
    do {
      entry.callsStale = false;
      const calls = await entry.source
        .calls(WINDOW_ID)
        .catch((error: unknown) => (isBanned(error) ? [] : entry.calls));
      if (JSON.stringify(calls) !== JSON.stringify(entry.calls)) {
        entry.calls = calls;
        told(entry);
      }
      // Another event may have come while asking.
    } while (entry.callsStale);
    if (entry.callsAgain) clearTimeout(entry.callsAgain);
    entry.callsAgain =
      entry.calls?.length && entry.listeners.size > 0
        ? setTimeout(() => void loadCalls(entry), CALL_POLL_MS)
        : null;
  };
  /** Several events in a row need one new list. */
  const loadSoon = (entry: Entry) => {
    entry.soon ??= setTimeout(() => {
      entry.soon = null;
      void load(entry);
    }, settleMs);
  };

  const onEvent = (entry: Entry, event: ChatEvent) => {
    count(entry, event);
    // Then who shows it: they may mark it read at once.
    for (const listener of entry.events) listener(event);
  };

  const count = (entry: Entry, event: ChatEvent) => {
    if (event.kind === "CONVERSATION_UPDATED") loadSoon(entry);
    if (event.kind === "CALL") void loadCalls(entry);
    if (event.kind === "READ" && !ownReads.has(event.serverId)) {
      // On another device: the list says how it is now.
      const isTalk = entry.talks?.some((t) => t.id === event.serverId);
      if (isTalk) loadSoon(entry);
    }
    if (event.kind !== "MESSAGE_CREATED" || !event.message) return;
    const known = entry.talks?.find((t) => t.id === event.serverId);
    // New, or closed until now.
    if (!known) {
      loadSoon(entry);
      return;
    }
    const mine = event.message.authorId === entry.source.viewerId;
    const talk = {
      ...known,
      lastMessageAt: event.message.createdAt,
      unread: mine ? 0 : known.unread + 1,
    };
    entry.version++;
    entry.talks = [
      talk,
      ...(entry.talks ?? []).filter((t) => t.id !== talk.id),
    ];
    told(entry);
  };

  const entryFor = (source: TalkSource): Entry => {
    const key = keyOf(source);
    const known = entries.get(key);
    if (known) return known;
    const entry: Entry = {
      source,
      talks: null,
      calls: null,
      callsAsked: null,
      callsStale: false,
      callsAgain: null,
      catchingUp: false,
      again: null,
      connected: false,
      listeners: new Set(),
      events: new Set(),
      stop: () => undefined,
      version: 0,
      asked: 0,
      answered: 0,
      askedAt: 0,
      listedAt: 0,
      soon: null,
    };
    entries.set(key, entry);
    return entry;
  };

  return {
    get: (source: TalkSource): Talk[] | null =>
      entries.get(keyOf(source))?.talks ?? null,
    /** The calls that ring or run; null where there can be none. */
    calls: (source: TalkSource): TalkCall[] | null =>
      entries.get(keyOf(source))?.calls ?? null,
    /** Resolves once they are known as they are now, not a moment ago. */
    refreshCalls: (source: TalkSource): Promise<void> =>
      loadCalls(entryFor(source)),
    catchingUp: (source: TalkSource): boolean =>
      entries.get(keyOf(source))?.catchingUp ?? false,
    connected: (source: TalkSource): boolean =>
      entries.get(keyOf(source))?.connected ?? false,

    /** Keeps the list up to date until the returned call. */
    watch(source: TalkSource, listener: () => void): () => void {
      const entry = entryFor(source);
      entry.listeners.add(listener);
      if (entry.listeners.size === 1) {
        const ask = () => {
          void load(entry);
          void loadCalls(entry);
        };
        ask();
        const timer = pollWhileSeen(ask, pollMs);
        const stopEvents = source.myEvents(
          (event) => onEvent(entry, event),
          (connected) => {
            // What came while the stream was down shows in the list.
            if (connected && !entry.connected) {
              loadSoon(entry);
              void loadCalls(entry);
            }
            entry.connected = connected;
            told(entry);
          },
        );
        entry.stop = () => {
          clearInterval(timer);
          if (entry.soon) clearTimeout(entry.soon);
          entry.soon = null;
          if (entry.again) clearTimeout(entry.again);
          entry.again = null;
          if (entry.callsAgain) clearTimeout(entry.callsAgain);
          entry.callsAgain = null;
          stopEvents();
          entry.connected = false;
        };
      }
      return () => {
        entry.listeners.delete(listener);
        if (entry.listeners.size === 0) entry.stop();
      };
    },

    /** Everything that happens in one's conversations. */
    onEvent(source: TalkSource, listener: EventListener): () => void {
      const entry = entryFor(source);
      entry.events.add(listener);
      return () => {
        entry.events.delete(listener);
      };
    },

    refresh: (source: TalkSource): Promise<void> => load(entryFor(source)),

    /** Asks for the list, unless that was done since then. */
    renew(source: TalkSource, since: number): void {
      const entry = entryFor(source);
      if (entry.askedAt < since) void load(entry);
    },
    /** When the list at hand was asked for; 0 without one. */
    listedAt: (source: TalkSource): number =>
      entries.get(keyOf(source))?.listedAt ?? 0,

    /** `seenTo` is how far down it shows, one's own messages too. */
    markRead(
      source: TalkSource,
      id: string,
      at?: string,
      seenTo?: string | null,
    ): void {
      const entry = entryFor(source);
      const talk = entry.talks?.find((t) => t.id === id);
      // More waits further down: the number stays until the server says the
      // new one, or it would go and come back with each page.
      const shown = seenTo ?? at;
      const isPart =
        !!talk?.unread && !!shown && shown < (talk.lastMessageAt ?? "");
      if (talk?.unread && !isPart) {
        entry.version++;
        entry.talks = (entry.talks ?? []).map((t) =>
          t.id === id ? { ...t, unread: 0 } : t,
        );
        told(entry);
      }
      ownReads.note(id);
      for (const tag of tagsOf(entry, id)) void notices.takeDown(tag);
      const sent = source.markRead(id, id, at);
      marks.note(id, sent);
      // What came in the meantime counts all the same, and so does what is
      // further down than the mark.
      const { answered } = entry;
      void sent.then(
        () => (isPart || entry.asked !== answered) && loadSoon(entry),
        () => undefined,
      );
    },
  };
}

export const talkStore = createTalkStore(60_000, 250, CATCH_UP_MS, notices);

/** What a conversation is called for the person looking. */
/** A group is called by its people: a bot that joins doesn't rename it. */
export function talkTitle(talk: Talk, me: string): string {
  if (talk.name) return talk.name;
  const others = talk.participants.filter(
    ({ userId }) => userId !== me && (talk.kind === "DIRECT" || !isBot(userId)),
  );
  return others.map((p) => p.userName).join(", ") || "Just you";
}

/** The bots in a group. */
export const botsIn = (talk: Talk) =>
  talk.kind === "GROUP"
    ? talk.participants.filter(({ userId }) => isBot(userId))
    : [];

/** How many are in it: "3 people and a bot". */
export function crowdOf(talk: Talk): string {
  const bots = botsIn(talk).length;
  const n = talk.participants.length - bots;
  const people = n === 1 ? "1 person" : `${n} people`;
  if (bots === 0) return people;
  return `${people} and ${bots === 1 ? "a bot" : `${bots} bots`}`;
}

/** The other one in a direct conversation. */
export function otherIn(talk: Talk, me: string) {
  return talk.kind === "DIRECT"
    ? talk.participants.find((p) => p.userId !== me)
    : undefined;
}

/** A conversation as the chat view reads a server: everyone may write, nobody manages. */
export function talkAsServer(
  talk: Talk,
  me: string,
): { state: ServerState; channel: Channel } {
  const channel: Channel = {
    id: talk.id,
    name: talkTitle(talk, me),
    kind: "TEXT",
    categoryId: null,
    topic: null,
    private: true,
    access: talk.participants.map((p) => ({
      memberId: p.userId,
      level: "WRITE",
    })),
  };
  const state: ServerState = {
    name: channel.name,
    description: null,
    iconColor: null,
    iconEmoji: null,
    categories: [],
    channels: [channel],
    roles: [
      {
        id: "everyone",
        name: "@everyone",
        color: "#a1a8b8",
        permissions: [
          "SEND_MESSAGES",
          "ADD_REACTIONS",
          "CONNECT_VOICE",
          "MENTION_EVERYONE",
        ],
        hoist: false,
      },
    ],
    members: talk.participants.map((p) => ({
      id: p.userId,
      name: p.userName,
      avatarColor: p.avatarColor,
      roleIds: [],
      joinedAt: talk.createdAt,
    })),
  };
  return { state, channel };
}

// Conversations count on one chat drive only, or the app icon would count
// each of them once per drive.
const BADGE_DRIVE = "power-chat:talks-drive";
const badgeListeners = new Set<() => void>();
export const badgeDrive = {
  subscribe: (listener: () => void): (() => void) => {
    badgeListeners.add(listener);
    return () => {
      badgeListeners.delete(listener);
    };
  },
  get: () => {
    try {
      return localStorage.getItem(BADGE_DRIVE);
    } catch {
      return null;
    }
  },
  set: (driveId: string) => {
    try {
      localStorage.setItem(BADGE_DRIVE, driveId);
    } catch {
      // Without storage they just don't count.
    }
    for (const listener of badgeListeners) listener();
  },
};
