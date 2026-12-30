/**
 * Text someone began to write and didn't send, by chat: it is still there
 * when they come back to it, also after a reload. Kept for this tab only.
 */
import type { ChatMessage } from "./api.js";

const STORAGE_KEY = "power-chat:drafts";

export function createDrafts(
  storage: () => Pick<Storage, "getItem" | "setItem">,
) {
  let drafts = new Map<string, string>();
  try {
    drafts = new Map(
      Object.entries(
        JSON.parse(storage().getItem(STORAGE_KEY) ?? "{}") as Record<
          string,
          string
        >,
      ),
    );
  } catch {
    // Unreadable, or no storage: start empty.
  }
  return {
    get: (chat: string): string => drafts.get(chat) ?? "",
    set(chat: string, text: string): void {
      if (text === (drafts.get(chat) ?? "")) return;
      if (text) drafts.set(chat, text);
      else drafts.delete(chat);
      try {
        storage().setItem(
          STORAGE_KEY,
          JSON.stringify(Object.fromEntries(drafts)),
        );
      } catch {
        // They last as long as the page then.
      }
    },
  };
}

export const drafts = createDrafts(() => sessionStorage);

/**
 * Whether what is written in a chat could still be sent, as far as the open
 * chat knows; one that it knows nothing of counts as one that takes it.
 */
export function takesText(
  chat: string,
  here: {
    /** What a channel and a conversation are called here, by their id. */
    channelKey: (id: string) => string;
    talkKey: (id: string) => string;
    /** Those one can write in. */
    channels: string[];
    /** Null while the list isn't known, or not all of it. */
    talks: string[] | null;
  },
): boolean {
  const id = chat.slice(chat.lastIndexOf("|") + 1);
  if (chat === here.channelKey(id)) return here.channels.includes(id);
  if (chat === here.talkKey(id)) return here.talks?.includes(id) ?? true;
  return true;
}

const answered = new Map<string, ChatMessage>();

let canSend: (chat: string) => boolean = () => true;

/**
 * The message that a draft answers, by chat. Only as long as the page: what
 * others wrote doesn't belong in the browser's storage.
 */
export const replies = {
  /** Null without a draft: what is begun later is no answer to it. */
  get: (chat: string): ChatMessage | null =>
    (drafts.get(chat) && answered.get(chat)) || null,
  set(chat: string, message: ChatMessage | null): void {
    if (message) answered.set(chat, message);
    else answered.delete(chat);
  },
  /**
   * Whether a draft in any chat answers one, which a reload would lose. Not
   * where it can't be sent any more: nobody could drop it there either.
   */
  any: (): boolean =>
    [...answered.keys()].some((chat) => !!drafts.get(chat) && canSend(chat)),
  /** Takes the open chat's word for where a draft can still be sent. */
  goBy(can: (chat: string) => boolean): void {
    canSend = can;
  },
};
