/**
 * Where each person was in each chat when they left it: the channel, and the
 * direct conversation that was open over it. Kept in the browser, so the chat
 * opens there again, also after the browser was closed.
 */
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { type TalkSource, talkStore } from "./talks.js";

const STORAGE_KEY = "power-chat:where";
/** Up to 1.16.0, one channel per chat was kept here, for whoever came. */
const OLD_KEY = "power-chat:channels";
/**
 * How long the channel waits for the next answer about last time's
 * conversation: as long as the app waits for any answer. Shown earlier, the
 * channel would be as empty on such a connection, and the wrong place. Who
 * doesn't want to wait can go there by hand.
 */
export const GIVE_UP_MS = 30_000;
/** Connect's tile asks for the list too: what it got just now will do. */
const JUST_NOW_MS = 5_000;

export type Where = {
  channelId: string | null;
  /** The direct conversation that is open over the channel. */
  talkId: string | null;
};

type Kept = { channel?: string; talk?: string };
type Stored = Pick<Storage, "getItem" | "setItem">;

const NOWHERE: Where = { channelId: null, talkId: null };
const text = (value: unknown): string | null =>
  typeof value === "string" && value ? value : null;
/** Whatever was written to the storage, read as a record. */
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const own = (
  from: Record<string, unknown>,
  key: string,
): Record<string, unknown> =>
  record(Object.hasOwn(from, key) ? from[key] : null);

/** Writes to the browser's storage, which may be full or refuse. */
export function keep(
  storage: () => Stored,
  key: string,
  value: unknown,
): boolean {
  try {
    storage().setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function createWhereabouts(storage: () => Stored) {
  /** What the storage didn't take: it lasts as long as the page then. */
  const unsaved = new Map<string, Where>();
  const load = (key: string): Record<string, unknown> => {
    try {
      return record(JSON.parse(storage().getItem(key) ?? "{}"));
    } catch {
      return {};
    }
  };
  const set = (personId: string, serverId: string, where: Where): void => {
    // Read anew: another window may have written since, about another chat.
    const all = load(STORAGE_KEY);
    const kept: Kept = {};
    if (where.channelId) kept.channel = where.channelId;
    if (where.talkId) kept.talk = where.talkId;
    const next = {
      ...all,
      [personId]: { ...own(all, personId), [serverId]: kept },
    };
    if (keep(storage, STORAGE_KEY, next)) {
      unsaved.delete(`${personId}|${serverId}`);
    } else unsaved.set(`${personId}|${serverId}`, where);
  };
  return {
    /** Each person's own: on a shared device the next one finds theirs. */
    get(personId: string, serverId: string): Where {
      const late = unsaved.get(`${personId}|${serverId}`);
      if (late) return late;
      const all = load(STORAGE_KEY);
      if (Object.hasOwn(own(all, personId), serverId)) {
        const kept = own(own(all, personId), serverId);
        return { channelId: text(kept.channel), talkId: text(kept.talk) };
      }
      // What an earlier version kept goes to the first one who comes.
      const old = load(OLD_KEY);
      const channelId = text(old[serverId]);
      if (!channelId) return NOWHERE;
      const where = { channelId, talkId: null };
      set(personId, serverId, where);
      keep(
        storage,
        OLD_KEY,
        Object.fromEntries(
          Object.entries(old).filter(([id]) => id !== serverId),
        ),
      );
      return where;
    },
    set,
  };
}

const whereabouts = createWhereabouts(() => localStorage);

export type Here = Where & {
  /**
   * The conversation that was open last time, until its list says that it
   * is still this person's. Nothing shows meanwhile: not the channel behind
   * it either, which would count as read.
   */
  pending: string | null;
};

/** How the wait for last time's conversation ends. */
export type Outcome =
  /** It is there: open it. */
  | "open"
  /** Closed, left or taken away meanwhile: the channel, and forget it. */
  | "gone"
  /** Not now: the channel, and try again next time. */
  | "skip";

/**
 * The wait for the conversation of an answered call. Kept beside the screen:
 * it doesn't begin anew each time the chat is opened.
 */
const callWait = (() => {
  let going: string | null = null;
  /** The one that nobody waits for any more. */
  let over: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  const set = (next: string | null) => {
    clearTimeout(timer);
    over = next;
    for (const listener of listeners) listener();
  };
  const end = () => set(going);
  return {
    over: () => over,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    begin(talkId: string | null): void {
      if (talkId === going) return;
      going = talkId;
      set(null);
      if (talkId) timer = setTimeout(end, GIVE_UP_MS);
    },
    end,
  };
})();

/**
 * One person's way through one chat in this window. Only where they go is
 * written down, never where the window found itself on opening.
 */
export function follow(
  book: Pick<ReturnType<typeof createWhereabouts>, "get" | "set">,
  personId: string,
  serverId: string,
) {
  const kept = book.get(personId, serverId);
  let here: Here = {
    channelId: kept.channelId,
    talkId: null,
    pending: kept.talkId,
  };
  const listeners = new Set<() => void>();
  const show = (next: Here) => {
    here = next;
    for (const listener of listeners) listener();
  };
  return {
    get: (): Here => here,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Somewhere they chose, or a link or a call led them: kept from now on. */
    go(to: Partial<Where>): void {
      // A channel shows only once the conversation in front of it is closed.
      const closed = to.channelId ? { talkId: null } : {};
      // Chosen while a call's conversation opens, it counts as read at once.
      if (to.channelId) callWait.end();
      const next = { ...here, ...closed, ...to, pending: null };
      show(next);
      book.set(personId, serverId, {
        channelId: next.channelId,
        talkId: next.talkId,
      });
    },
    settle(outcome: Outcome): void {
      const talkId = here.pending;
      if (!talkId) return;
      show({
        ...here,
        talkId: outcome === "open" ? talkId : null,
        pending: null,
      });
      if (outcome === "gone") {
        book.set(personId, serverId, {
          channelId: here.channelId,
          talkId: null,
        });
      }
    },
  };
}

export type Way = ReturnType<typeof follow>;

/** What is known when the chat opens, some of it only after a moment. */
export type Arrival = {
  /** An address or a call asks for another place: that one goes first. */
  asked: boolean;
  /** Whether this person has conversations here; null until that is known. */
  canTalk: boolean | null;
  /** Their conversations; null until they are listed. */
  talks: ReadonlyArray<{ id: string }> | null;
  /** The list is as the server has it now, not left from an earlier visit. */
  fresh: boolean;
  /** The server has conversations that it can't list yet. */
  catchingUp: boolean;
};

/** What to do about last time's conversation; "wait" while it can't be told. */
export function returning(talkId: string, now: Arrival): Outcome | "wait" {
  if (now.asked) return "skip";
  if (now.canTalk === false) return "skip";
  if (now.talks?.some((t) => t.id === talkId)) return "open";
  if (now.canTalk === null || !now.talks || !now.fresh) return "wait";
  return now.catchingUp ? "skip" : "gone";
}

/** The place of this person in this chat, and how to move on from it. */
export function useWhere(serverId: string, personId: string): [Here, Way] {
  // Someone else signed in: their own place, not the one before.
  const way = useMemo(
    () => follow(whereabouts, personId, serverId),
    [personId, serverId],
  );
  return [useSyncExternalStore(way.subscribe, way.get), way];
}

/** Whether someone can have conversations here; null until that is known. */
export const mayTalk = (
  signedIn: boolean,
  features: { checksIdentity: boolean } | null,
): boolean | null =>
  // Signed in they can everywhere, so nobody waits for the features first.
  signedIn ? true : features && !features.checksIdentity;

/** What the chat shows: a conversation, the channel, or neither yet. */
export function showing<
  Talk extends { id: string },
  Channel extends { id: string; kind: string },
>(
  here: Here,
  talks: readonly Talk[] | null,
  channel: Channel | undefined,
  /** An address leads somewhere else, in a moment. */
  asked: boolean,
) {
  const talk = talks?.find((t) => t.id === here.talkId);
  // Last time's conversation isn't confirmed yet: nothing shows meanwhile.
  const waiting = !talk && here.pending !== null;
  return {
    talk,
    waiting,
    /** The channel that counts as read: not one behind something else. */
    readId:
      channel && channel.kind !== "VOICE" && !talk && !waiting && !asked
        ? channel.id
        : null,
  };
}

/**
 * Whether an answered call still leads somewhere else. Only for a while: a
 * conversation that is never listed mustn't keep the channel unread for good.
 */
export function useOnTheWay(talkId: string | null): boolean {
  const over = useSyncExternalStore(callWait.subscribe, callWait.over);
  useEffect(() => callWait.begin(talkId), [talkId]);
  return talkId !== null && talkId !== over;
}

/** The list of conversations, as far as the way back needs it. */
type Listing = {
  /** Asks for it, unless that was done since then. */
  renew(since: number): void;
  /** When the list at hand was asked for. */
  listedAt(): number;
};

/**
 * The way back into last time's conversation, from the moment the chat
 * opens. It is told all that becomes known, asks for the list itself, once,
 * and opens the conversation when the list has it.
 */
export function comeBack(way: Way, list: Listing) {
  // An older list may lack what another window has opened since, or still
  // have what was closed on another device.
  const since = Date.now() - JUST_NOW_MS;
  let renewed = false;
  /** Opened from such an older list, until a new one confirms it. */
  let unsure: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The list as it was before. */
  let before: Arrival["talks"] = null;
  /** The server's answers so far, to tell when another one came. */
  let answers: string | null = null;
  const stop = () => {
    clearTimeout(timer);
    answers = null;
  };
  return {
    stop,
    know(now: Omit<Arrival, "fresh">): void {
      const { pending, talkId } = way.get();
      const isOpen = (talk: { id: string }) => talk.id === talkId;
      const wasListed = !!before?.some(isOpen);
      before = now.talks ?? before;
      if (!pending && (!unsure || unsure !== talkId)) {
        stop();
        // Closed or left on another device. Listed again later, it mustn't
        // cover the channel that they are in by then.
        if (wasListed && !now.catchingUp && !before?.some(isOpen))
          way.go({ talkId: null });
        return;
      }
      if (now.canTalk && !now.asked && !renewed) {
        renewed = true;
        list.renew(since);
      }
      const fresh = list.listedAt() >= since;
      if (!pending) {
        if (!fresh) return;
        if (returning(talkId ?? "", { ...now, asked: false, fresh }) === "gone")
          way.go({ talkId: null });
        unsure = null;
        return;
      }
      const outcome = returning(pending, { ...now, fresh });
      if (outcome !== "wait") {
        stop();
        if (outcome === "open" && !fresh) unsure = pending;
        way.settle(outcome);
        return;
      }
      // A server that doesn't answer mustn't keep the chat empty for good.
      const heard = `${now.canTalk} ${list.listedAt()}`;
      if (heard === answers) return;
      stop();
      answers = heard;
      timer = setTimeout(() => way.settle("skip"), GIVE_UP_MS);
    },
  };
}

/** Opens last time's conversation once it is known to be there still. */
export function useReturn(
  way: Way,
  source: TalkSource,
  { asked, canTalk, talks, catchingUp }: Omit<Arrival, "fresh">,
): void {
  const back = useMemo(
    () =>
      comeBack(way, {
        renew: (since) => talkStore.renew(source, since),
        listedAt: () => talkStore.listedAt(source),
      }),
    [way, source],
  );
  useEffect(
    () => back.know({ asked, canTalk, talks, catchingUp }),
    [back, asked, canTalk, talks, catchingUp],
  );
  useEffect(() => back.stop, [back]);
}
