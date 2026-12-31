/** The pins of the channel or conversation that is open; see pins.ts. */
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import type { ChatMessage } from "./api.js";
import { useChat, useChatEvents } from "./chat.js";
import { createPinBook, type PinBook } from "./pins.js";
import { plainError } from "./plain-error.js";

/** The places someone was in lately, so that going back shows them at once. */
const books = new Map<string, PinBook>();
const MAX_BOOKS = 40;
/** Within how long everyone who sees a channel asks what is pinned now. */
const SPREAD_MS = 300;
/** Opening a channel comes first: its messages, and what is read by now. */
const AFTER_OPENING_MS = 200;

function bookOf(
  key: string,
  ask: Parameters<typeof createPinBook>[0],
): PinBook {
  const book = books.get(key) ?? createPinBook(ask);
  books.delete(key);
  books.set(key, book);
  for (const oldest of books.keys()) {
    if (books.size <= MAX_BOOKS) break;
    books.delete(oldest);
  }
  return book;
}

/**
 * The pins of the open channel or conversation. They are asked for when its
 * messages are `shown` and a moment has passed, so these never wait for them.
 */
export function usePins(
  channelId: string,
  shown: boolean,
  notify: (text: string) => void,
) {
  const { api, me, serverId, connected, writer } = useChat();
  const book = useMemo(
    () =>
      bookOf(`${writer}|${channelId}`, (withMessages) =>
        api.pins(serverId, channelId, withMessages),
      ),
    [api, serverId, channelId, writer],
  );
  const now = useSyncExternalStore(book.subscribe, book.now);
  // Once more when the live connection is there: what happened before it was
  // or while it was down, nobody told.
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => void book.refresh(), AFTER_OPENING_MS);
    return () => clearTimeout(timer);
  }, [book, shown, connected]);
  useChatEvents((event) => {
    if (event.channelId !== channelId) return;
    // Not everyone at once, when a full room hears of a pin.
    if (event.kind === "PINS") {
      setTimeout(() => book.hear(event), Math.random() * SPREAD_MS);
    } else book.hear(event);
  });

  /** Pins a message or takes its pin away, here at once. */
  const setPin = useCallback(
    (message: ChatMessage, pinned: boolean) => {
      const before = book.now().byMessage.get(message.id);
      if (pinned) {
        book.put({
          messageId: message.id,
          pinnedById: me.id,
          pinnedByName: me.name,
          pinnedAt: new Date().toISOString(),
          message,
        });
      } else book.drop(message.id);
      api
        .pin(serverId, message.id, pinned, me.id)
        .catch((error: Error) => {
          if (before) book.put(before);
          else book.drop(message.id);
          notify(plainError(error, `${pinned ? "pin" : "unpin"} this message`));
        })
        // The server's word: somebody else may have pinned it first.
        .finally(() => void book.refresh());
    },
    [api, book, serverId, me.id, me.name, notify],
  );
  return { ...now, book, setPin };
}
