/** What counts as read in the channel or conversation that is open, and when. */
import { useCallback, useEffect, useRef } from "react";
import type { ChatMessage } from "./api.js";

/** The least time between two marks for what the server counts as unread. */
const AGAIN_MS = 5_000;
/** Messages that arrive in a burst are marked in one request. */
const SOON_MS = 1_500;

/** What the open channel or conversation shows, as the server gave it. */
export type OnScreen = {
  id: string;
  /** The time of its newest message, by the server's clock; null without one. */
  upTo: string | null;
  /** The same with one's own messages, which may come after it. */
  seenTo: string | null;
  /** It ends with the newest there is, and isn't a part from further up. */
  atEnd: boolean;
  /** Asks the server for what is missing here. */
  refresh: () => Promise<void>;
};

/**
 * The time of the newest message that waits for nobody any more once it shows.
 * One's own don't count, so that writing marks nothing; what isn't sent yet has
 * only this browser's time, which may be wrong. For nobody, all count.
 */
export function newestShown(
  messages: readonly ChatMessage[],
  me: string | null,
): string | null {
  let mine: string | null = null;
  let others: string | null = null;
  for (const { authorId, createdAt, pending, failed } of messages) {
    if (pending || failed) continue;
    if (authorId === me) {
      if (mine === null || createdAt > mine) mine = createdAt;
    } else if (others === null || createdAt > others) others = createdAt;
  }
  return others ?? mine;
}

/**
 * Marks what is open as read up to the newest message on the screen, and never
 * just "now": the server may handle a mark seconds later, and what came
 * meanwhile was seen by nobody. A mark can get lost with the connection, and a
 * message can come without word of it: while something is counted, it marks
 * again and asks for what is missing.
 *
 * Gives back what to call with what shows, and with each new message: `read`
 * says whether that one counts as read, since it shows to someone. With
 * `atOnce` it is marked without waiting for the rest of a burst.
 */
export function useReadMarks({
  openId,
  hasNews,
  active,
  markRead,
  soonMs = SOON_MS,
}: {
  /** Null where nothing that is open counts as read. */
  openId: string | null;
  /** Whether something in it is counted as unread. */
  hasNews: boolean;
  /** Whether someone uses this window. */
  active: boolean;
  /** `seenTo` is how far down it shows, or null where more is further down. */
  markRead: (id: string, upTo: string, seenTo: string | null) => void;
  soonMs?: number;
}) {
  const screen = useRef<OnScreen | null>(null);
  const marked = useRef({ id: "", upTo: "", at: -Infinity });
  const pending = useRef<{
    id: string;
    upTo: string;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);

  const isMarked = (id: string, upTo: string) =>
    marked.current.id === id && upTo <= marked.current.upTo;
  const mark = useCallback(
    (id: string, shown: string) => {
      // Never back: the one before may have got lost, and said more.
      const upTo = isMarked(id, shown) ? marked.current.upTo : shown;
      marked.current = { id, upTo, at: Date.now() };
      const now = screen.current;
      const isEnd = now?.id === id && now.atEnd;
      const isBelow = !!now?.seenTo && now.seenTo > upTo;
      markRead(id, upTo, isEnd ? (isBelow ? now.seenTo : upTo) : null);
    },
    [markRead],
  );
  const markPending = useCallback(() => {
    const last = pending.current;
    if (!last) return;
    clearTimeout(last.timer);
    pending.current = null;
    if (!isMarked(last.id, last.upTo)) mark(last.id, last.upTo);
  }, [mark]);
  const markSoon = useCallback(
    (id: string, upTo: string, waitMs = soonMs) => {
      if (isMarked(id, upTo)) return;
      if (waitMs === 0) return mark(id, upTo);
      const last = pending.current;
      // Word of an earlier message may come after that of a later one.
      if (last?.id === id && upTo <= last.upTo) return;
      if (last) clearTimeout(last.timer);
      pending.current = { id, upTo, timer: setTimeout(markPending, waitMs) };
    },
    [mark, markPending, soonMs],
  );
  // Before something else is open, or what comes here then would be cleared.
  useEffect(() => markPending, [openId, markPending]);

  // What is open is read while someone uses the window: when it shows, and
  // when they are back with something new in it. One that merely shows may
  // stand on a desk where nobody is, and their phone would stay silent.
  const onShown = useCallback(
    (now: OnScreen | null) => {
      const before = screen.current;
      screen.current = now;
      if (!active || !now?.upTo || now.id !== openId) return;
      if (before?.id === now.id) markSoon(now.id, now.upTo);
      else mark(now.id, now.upTo);
    },
    [active, openId, mark, markSoon],
  );
  useEffect(() => {
    const now = screen.current;
    if (!active || !now?.upTo || now.id !== openId) return;
    // Marked a moment ago, maybe by `onShown` as they came back.
    const isFresh = Date.now() < marked.current.at + AGAIN_MS;
    if (!isFresh || !isMarked(now.id, now.upTo)) mark(now.id, now.upTo);
  }, [openId, active, mark]);

  useEffect(() => {
    if (!openId || !hasNews || !active) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let isOver = false;
    const again = () => {
      const now = screen.current;
      // Further up, or with nothing loaded, what waits hasn't been seen yet.
      if (!now?.atEnd || now.id !== openId) {
        timer = setTimeout(again, AGAIN_MS);
        return;
      }
      // All that shows is marked: the mark got lost, something is missing
      // here, or it is from a clock that is ahead.
      if (!now.upTo || isMarked(now.id, now.upTo)) {
        now.refresh().catch(() => {
          // The count may stay as it is, and then nothing else asks again.
          if (!isOver) timer = setTimeout(again, AGAIN_MS);
        });
      }
      if (now.upTo) mark(now.id, now.upTo);
    };
    // Where it stays unread all the same, asking at once would never end.
    const wait = marked.current.at + AGAIN_MS - Date.now();
    if (wait <= 0) again();
    else timer = setTimeout(again, wait);
    return () => {
      isOver = true;
      clearTimeout(timer);
    };
  }, [openId, hasNews, active, mark]);

  const read = useCallback(
    (id: string, upTo: string, atOnce = false): boolean => {
      if (!active || id !== openId) return false;
      if (screen.current?.id !== id || !screen.current.atEnd) return false;
      // Counted already, so it is marked even where a later one was before it.
      if (soonMs === 0) mark(id, upTo);
      else markSoon(id, upTo, atOnce ? 0 : soonMs);
      return true;
    },
    [active, openId, mark, markSoon, soonMs],
  );
  return { onShown, read };
}
