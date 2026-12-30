/** What counts as read in the channel or conversation that is open, and when. */
import { useCallback, useEffect, useRef } from "react";
import type { Unread } from "./api.js";

/** The least time between two marks for what the server counts as unread. */
const AGAIN_MS = 5_000;

/**
 * Marks what is open as read while someone uses the window: as it opens, as
 * they come back, and again as long as the server counts something in it. A
 * mark can get lost with the connection, and a message can come without word
 * of it; the number would stay until they went elsewhere and came back.
 */
export function useReadWhileOpen({
  openId,
  hasNews,
  active,
  markRead,
}: {
  /** Null where nothing that is open counts as read. */
  openId: string | null;
  /** Whether something in it counts as unread. */
  hasNews: boolean;
  /** Whether someone uses this window. */
  active: boolean;
  markRead: (id: string) => void;
}) {
  const markedAt = useRef(-Infinity);
  useEffect(() => {
    if (!openId || !active) return;
    markedAt.current = Date.now();
    markRead(openId);
  }, [openId, active, markRead]);
  useEffect(() => {
    if (!openId || !hasNews || !active) return;
    const mark = () => {
      markedAt.current = Date.now();
      markRead(openId);
    };
    // Where the server counts it as unread all the same, such as a message
    // from a clock that is ahead, asking at once would never end.
    const wait = markedAt.current + AGAIN_MS - Date.now();
    if (wait <= 0) return mark();
    const timer = setTimeout(mark, wait);
    return () => clearTimeout(timer);
  }, [openId, hasNews, active, markRead]);
}

/** Gives back what to call as a message shows in the open channel. */
export function useReadMarks({
  counts,
  openChannelId,
  active,
  markRead,
}: {
  counts: Unread | null;
  /** Null where nothing that is open counts as read. */
  openChannelId: string | null;
  /** Whether someone uses this window. */
  active: boolean;
  markRead: (channelId: string, upTo?: string) => void;
}) {
  // The open channel is read while someone uses the window: when it opens,
  // and when they are back with something new in it. One that merely shows
  // may stand on a desk where nobody is, and their phone would stay silent.
  // Counted for a muted channel too: it is read all the same.
  const openHasNews = !!counts?.channels.some(
    (c) => c.channelId === openChannelId && c.unread > 0,
  );
  useReadWhileOpen({
    openId: openChannelId,
    hasNews: openHasNews,
    active,
    markRead,
  });

  // Messages arriving in the open channel are read as they show, a moment
  // later, in one request for a burst.
  const pendingRead = useRef<{
    channelId: string;
    at: string;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);
  const readSoon = useCallback(
    (channelId: string, at: string) => {
      const pending = pendingRead.current;
      if (pending) clearTimeout(pending.timer);
      if (pending && pending.channelId !== channelId) {
        markRead(pending.channelId, pending.at);
      }
      pendingRead.current = {
        channelId,
        at,
        timer: setTimeout(() => {
          pendingRead.current = null;
          markRead(channelId, at);
        }, 1500),
      };
    },
    [markRead],
  );
  useEffect(
    () => () => {
      const pending = pendingRead.current;
      if (!pending) return;
      clearTimeout(pending.timer);
      markRead(pending.channelId, pending.at);
    },
    [markRead],
  );
  return readSoon;
}
