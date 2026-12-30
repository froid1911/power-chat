/**
 * Unread messages and mentions per server, for the person looking: the
 * channel dots and mention counts in the app, and the drive's badge in
 * Connect's home page and sidebar.
 *
 * One store at module level serves both, so they share one request per
 * server and the badge clears the moment the app marks a channel read. A
 * watched server is asked again every 30 seconds, less often in the
 * background, when the window gets focus, and when the server says that a
 * message mentions them; the app's live events count new messages in between.
 */
import { useUser } from "@powerhousedao/reactor-browser";
import type { DriveBadge } from "document-model";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { ChatApi, type Unread, useGraphqlBase } from "./api.js";
import { isBanned } from "./bans.js";
import { useIncomingCalls } from "./call-card.js";
import { AVATAR_COLORS, useMe } from "./identity.js";
import {
  createMarks,
  createOwnReads,
  noNotices,
  type Notices,
  notices,
} from "./notices.js";
import { picturesAt } from "./pictures.js";
import { pollWhileSeen } from "./poll.js";
import { channelTag } from "./push.js";
import { shortId } from "./server.js";
import { badgeDrive, talkStore } from "./talks.js";
import { useUnlock } from "./unlock.js";
import { useRenownBase } from "./use-renown-base.js";
import { useTalks } from "./use-talks.js";
import { usePushRenewal, usePushSignOut } from "./push-browser.js";

/** What the store needs of the API client. */
export type UnreadSource = Pick<
  ChatApi,
  "graphqlBase" | "viewerId" | "unread" | "markRead"
>;

type Entry = {
  value: Unread | null;
  listeners: Set<() => void>;
  timer: ReturnType<typeof setInterval> | null;
  source: UnreadSource;
  serverId: string;
  /** Bumped by every change made here, so a slower answer can't undo it. */
  version: number;
  asking: boolean;
  /** Asked again while a question was open: ask once more when it's answered. */
  again: boolean;
  /** Until it is asked again because an answer came too late. */
  soon: ReturnType<typeof setTimeout> | null;
  /** The latest mention that was heard of. */
  mention: object | null;
};

/** In a lively channel each answer may come too late: a pause between them. */
const SETTLE_MS = 250;

const keyOf = (source: UnreadSource, serverId: string) =>
  `${source.graphqlBase}|${serverId}|${source.viewerId ?? ""}`;

/** Sets one channel's counts and keeps the totals in step. */
function withChannel(
  value: Unread,
  channelId: string,
  change: (counts: { unread: number; mentions: number }) => {
    unread: number;
    mentions: number;
  },
): Unread {
  const channels = value.channels.map((c) =>
    c.channelId === channelId ? { ...c, ...change(c) } : c,
  );
  return {
    ...value,
    channels,
    unread: channels.reduce((sum, c) => sum + (c.muted ? 0 : c.unread), 0),
    mentions: channels.reduce((sum, c) => sum + c.mentions, 0),
  };
}

export function createUnreadStore(
  pollMs: number,
  notices: Notices = noNotices,
) {
  const entries = new Map<string, Entry>();
  const ownReads = createOwnReads();
  const marks = createMarks();
  /** The servers whose chat is open here and hears every message. */
  const counting = new Set<string>();

  const emit = (entry: Entry) => {
    for (const listener of entry.listeners) listener();
  };

  const ask = (entry: Entry) => {
    if (entry.asking) {
      entry.again = true;
      return;
    }
    entry.asking = true;
    entry.again = false;
    if (entry.soon) clearTimeout(entry.soon);
    entry.soon = null;
    const version = entry.version;
    const place = marks.ask();
    notices
      .askTidily(
        () => entry.source.unread(entry.serverId),
        ({ channels }, tag) =>
          channels.some(
            ({ channelId, unread }) =>
              unread === 0 && tag === channelTag(entry.serverId, channelId),
          ),
      )
      .then((value) => {
        // Changed here since the question was asked: the next answer counts.
        if (entry.version !== version) {
          if (entry.listeners.size > 0)
            entry.soon = setTimeout(() => ask(entry), SETTLE_MS);
          return;
        }
        // Where the server may not know yet what was read, the count here
        // stands: it has what came after.
        const here = entry.value?.channels;
        entry.value = value.channels
          .filter(({ channelId }) => marks.isNewerThan(place, channelId))
          .reduce((all, { channelId }) => {
            const known = here?.find((c) => c.channelId === channelId);
            const { unread = 0, mentions = 0 } = known ?? {};
            return withChannel(all, channelId, () => ({ unread, mentions }));
          }, value);
        emit(entry);
      })
      .catch((error: unknown) => {
        // Offline or refused: keep what we have and try at the next poll.
        // But nothing waits for someone who is banned.
        if (!isBanned(error) || !entry.value) return;
        entry.value = null;
        emit(entry);
      })
      .finally(() => {
        entry.asking = false;
        if (entry.again) ask(entry);
      });
  };

  const change = (
    source: UnreadSource,
    serverId: string,
    update: (value: Unread) => Unread,
  ) => {
    const entry = entries.get(keyOf(source, serverId));
    if (!entry?.value) return undefined;
    entry.version++;
    entry.value = update(entry.value);
    emit(entry);
    return entry;
  };

  const refreshAll = () => {
    for (const entry of entries.values()) {
      if (entry.listeners.size > 0) ask(entry);
    }
  };
  let windowWatched = false;
  const watchWindow = () => {
    if (windowWatched || typeof window === "undefined") return;
    windowWatched = true;
    window.addEventListener("focus", refreshAll);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) refreshAll();
    });
  };

  return {
    /** Follows a server's counts; returns the function that stops following. */
    watch(source: UnreadSource, serverId: string, listener: () => void) {
      const key = keyOf(source, serverId);
      let entry = entries.get(key);
      if (!entry) {
        entry = {
          value: null,
          listeners: new Set(),
          timer: null,
          source,
          serverId,
          version: 0,
          asking: false,
          again: false,
          soon: null,
          mention: null,
        };
        entries.set(key, entry);
      }
      const watched = entry;
      watched.source = source;
      watched.listeners.add(listener);
      if (!watched.timer) {
        watched.timer = pollWhileSeen(() => ask(watched), pollMs);
        ask(watched);
      }
      watchWindow();
      return () => {
        watched.listeners.delete(listener);
        if (watched.listeners.size === 0 && watched.timer) {
          clearInterval(watched.timer);
          watched.timer = null;
          if (watched.soon) clearTimeout(watched.soon);
          watched.soon = null;
        }
      };
    },

    get(source: UnreadSource, serverId: string): Unread | null {
      return entries.get(keyOf(source, serverId))?.value ?? null;
    },

    /** Asks the server again now. */
    refresh(source: UnreadSource, serverId: string) {
      const entry = entries.get(keyOf(source, serverId));
      if (entry) ask(entry);
    },

    /** The person read a channel: on another device, unless it was here. */
    heardOfRead(source: UnreadSource, serverId: string, channelId: string) {
      if (!ownReads.has(channelId)) this.refresh(source, serverId);
    },

    /**
     * A message mentions the person. Each badge on the page hears of it, and
     * one question is enough. An open chat counts the message itself: with an
     * answer that has it already, it would count twice.
     */
    heardOfMention(source: UnreadSource, serverId: string, mention: object) {
      const key = keyOf(source, serverId);
      const entry = entries.get(key);
      if (!entry || entry.mention === mention || counting.has(key)) return;
      entry.mention = mention;
      ask(entry);
    },

    /** The open chat hears every message, until the returned call. */
    countsHere(source: UnreadSource, serverId: string): () => void {
      const key = keyOf(source, serverId);
      counting.add(key);
      return () => void counting.delete(key);
    },

    /**
     * Clears a channel at once, tells the server, then asks again. Where more
     * waits further down, the counts stay until the server says the new ones,
     * or they would go and come back with each page.
     */
    markRead(
      source: UnreadSource,
      serverId: string,
      channelId: string,
      at?: string,
      isPart = false,
    ) {
      const entry = entries.get(keyOf(source, serverId));
      if (entry) {
        // Even with nothing known yet: an answer asked for before this read
        // may still count the channel.
        entry.version++;
        if (entry.value && !isPart) {
          entry.value = withChannel(entry.value, channelId, () => ({
            unread: 0,
            mentions: 0,
          }));
          emit(entry);
        }
      }
      ownReads.note(channelId);
      void notices.takeDown(channelTag(serverId, channelId));
      const sent = source.markRead(serverId, channelId, at);
      marks.note(channelId, sent);
      void sent
        .then(() => {
          if (entry) ask(entry);
        })
        .catch(() => {});
    },

    /** Counts a message that just arrived, before the next answer does. */
    bump(
      source: UnreadSource,
      serverId: string,
      channelId: string,
      mention: boolean,
    ) {
      change(source, serverId, (value) =>
        withChannel(value, channelId, (c) => ({
          unread: c.unread + 1,
          mentions: c.mentions + (mention ? 1 : 0),
        })),
      );
    },
  };
}

/** How often a watched server is asked for its counts. */
const POLL_MS = 30_000;

/** The one store the app and the drive badge share. */
export const unreadStore = createUnreadStore(POLL_MS, notices);

/**
 * A server's counts for the API client's viewer, and how to change them.
 * Pass null while there is no server yet.
 */
export function useUnread(source: ChatApi | null, serverId: string | null) {
  const subscribe = useCallback(
    (listener: () => void) =>
      source && serverId
        ? unreadStore.watch(source, serverId, listener)
        : () => {},
    [source, serverId],
  );
  const unread = useSyncExternalStore(subscribe, () =>
    source && serverId ? unreadStore.get(source, serverId) : null,
  );
  // What one read on another device is no news here any more. And a mention
  // counts at once, with another app open too.
  useEffect(() => {
    if (!source || !serverId) return;
    return talkStore.onEvent(source, (event) => {
      const { kind, channelId } = event;
      if (event.serverId !== serverId) return;
      if (kind === "READ" && channelId) {
        unreadStore.heardOfRead(source, serverId, channelId);
      }
      if (kind === "MENTIONED") {
        unreadStore.heardOfMention(source, serverId, event);
      }
    });
  }, [source, serverId]);
  const markRead = useCallback(
    (channelId: string, at: string, seenTo: string | null) => {
      if (source && serverId) {
        const isPart = seenTo === null;
        unreadStore.markRead(source, serverId, channelId, at, isPart);
      }
    },
    [source, serverId],
  );
  const bump = useCallback(
    (channelId: string, mention: boolean) => {
      if (source && serverId) {
        unreadStore.bump(source, serverId, channelId, mention);
      }
    },
    [source, serverId],
  );
  return { unread, markRead, bump };
}

export const CHAT_SERVER = "powerchat/chat-server";

type DriveNode = { id: string; kind?: string; documentType?: string };

/** The drive's chat server: its first chat server document. */
function serverIdOf(drive: { state?: unknown }): string | null {
  const nodes = (drive.state as { global?: { nodes?: DriveNode[] } })?.global
    ?.nodes;
  return nodes?.find((node) => node.documentType === CHAT_SERVER)?.id ?? null;
}

/**
 * The badge Connect shows on a Power Chat drive: the red number counts
 * mentions of you, @everyone, @here and replies to you; with none, a mark says
 * there are unread messages.
 */
export function useChatDriveBadge(drive: {
  header?: { id?: string };
  state?: unknown;
}): DriveBadge | null {
  const base = useGraphqlBase();
  // Someone signed in needs no name in this browser: theirs is in the chat.
  const { me: stored } = useMe();
  const user = useUser() as { address?: string } | undefined;
  const address = user?.address?.toLowerCase() ?? null;
  // Here too: people sign out from pages where no chat is open.
  usePushSignOut();
  // And Connect's card has the chat's place when it is needed.
  useUnlock(address !== null);
  const serverId = serverIdOf(drive);
  const viewerId = address ?? stored?.id ?? null;
  const api = useMemo(
    () => (viewerId ? new ChatApi(base, viewerId) : null),
    [base, viewerId],
  );
  const { unread } = useUnread(api, serverId);
  const driveId = drive.header?.id;
  // And notifications work on without the chat being opened, such as after
  // signing in again on Connect's home page.
  const icon =
    (drive.state as { global?: { icon?: string | null } } | undefined)?.global
      ?.icon ?? null;
  const pushDrive = useMemo(
    () => (driveId ? { id: driveId, icon } : null),
    [driveId, icon],
  );
  usePushRenewal(api, serverId, address, pushDrive, null);
  const renown = useRenownBase();
  const pictures = renown ? picturesAt(renown) : null;
  const talksAt = useSyncExternalStore(badgeDrive.subscribe, badgeDrive.get);
  const counts = !!address && !!driveId && talksAt === driveId;
  const talks = useTalks(counts ? api : null) ?? [];
  const self = talks
    .flatMap((talk) => talk.participants)
    .find((p) => p.userId === address);
  const name = self?.userName ?? stored?.name ?? shortId(address ?? "");
  const color = self?.avatarColor ?? stored?.color ?? AVATAR_COLORS[0];
  // On every page of Connect, so that a call rings with another app open too.
  useIncomingCalls(
    useMemo(
      () =>
        counts && api
          ? {
              api,
              me: { id: address, name, color, signedIn: true },
              driveId: driveId ?? null,
              open: false,
              pictures,
            }
          : null,
      [counts, api, address, name, color, driveId, pictures],
    ),
  );
  const direct = talks.reduce((sum, t) => sum + (t.muted ? 0 : t.unread), 0);
  const mentions = unread?.mentions ?? 0;
  if (!direct && !mentions && !unread?.unread) return null;
  const said = [
    mentions > 0 && `${mentions} ${mentions === 1 ? "mention" : "mentions"}`,
    direct > 0 && `${direct} direct ${direct === 1 ? "message" : "messages"}`,
  ].filter(Boolean);
  return {
    count: mentions + direct,
    unread: (unread?.unread ?? 0) > 0,
    label: said.join(", ") || "unread messages",
  };
}
