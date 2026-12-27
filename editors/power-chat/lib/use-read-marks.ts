/** What counts as read in the channel that is open, and when. */
import { useCallback, useEffect, useRef } from "react";
import type { Unread } from "./api.js";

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
  useEffect(() => {
    if (openChannelId && active) markRead(openChannelId);
  }, [openChannelId, active, markRead]);
  useEffect(() => {
    if (openChannelId && openHasNews && active) markRead(openChannelId);
  }, [openChannelId, openHasNews, active, markRead]);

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
