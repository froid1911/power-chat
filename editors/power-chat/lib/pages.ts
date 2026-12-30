/**
 * The latest messages of the channels someone was in, so that going back to
 * one shows it at once. What happens there meanwhile is taken in, and the
 * channel asks the server anyway when it opens.
 */
import type { ChatEvent, ChatMessage } from "./api.js";

export type KeptPage = {
  messages: ChatMessage[];
  hasMore: boolean;
  total: number;
  /** Where the live events broke off: what was written later may lack some. */
  missedAfter?: string;
};

export function createPages(channels: number, messages: number) {
  /** The one looked at longest ago comes first. */
  const pages = new Map<string, KeptPage>();
  const cut = (page: KeptPage): KeptPage =>
    page.messages.length <= messages
      ? page
      : { ...page, messages: page.messages.slice(-messages), hasMore: true };
  return {
    get: (key: string): KeptPage | undefined => pages.get(key),
    keep(key: string, page: KeptPage): void {
      pages.delete(key);
      pages.set(key, cut(page));
      for (const oldest of pages.keys()) {
        if (pages.size <= channels) break;
        pages.delete(oldest);
      }
    },
    drop(key: string): void {
      pages.delete(key);
    },
    /** The live events broke off, for all whose key is one of these. */
    missed(isOne: (key: string) => boolean): void {
      for (const [key, page] of pages) {
        if (page.missedAfter !== undefined || !isOne(key)) continue;
        const missedAfter = page.messages.at(-1)?.createdAt ?? "";
        pages.set(key, { ...page, missedAfter });
      }
    },
    hear(key: string, event: ChatEvent): void {
      const page = pages.get(key);
      const { message } = event;
      if (!page || !message) return;
      const at = page.messages.findIndex((m) => m.id === message.id);
      if (at >= 0) {
        pages.set(key, { ...page, messages: page.messages.with(at, message) });
      } else if (event.kind === "MESSAGE_CREATED") {
        pages.set(
          key,
          cut({
            ...page,
            messages: [...page.messages, message],
            total: page.total + 1,
          }),
        );
      }
    },
  };
}
