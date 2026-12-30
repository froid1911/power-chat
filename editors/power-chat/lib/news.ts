/**
 * How an open window tells someone of a new message elsewhere in the chat:
 * by a sound while the window is before them, as the list marks the channel
 * there; by a notification of the system while it isn't.
 */
import { noticeWords } from "./notice-words.js";
import { hasArrived } from "./webhooks.js";

export type News = {
  /** A channel of the server, or a conversation of two or more people. */
  place: "channel" | "direct" | "group";
  serverId: string;
  channelId: string;
  messageId: string;
  /** What the channel or conversation is called, without a #. */
  name: string;
  author: { id: string; name: string; color: string | null };
  /** In plain words. */
  text: string;
  /** Mentions them, or answers them. */
  mention: boolean;
  /** How many wait there with this one. */
  count: number;
};

export type TellDeps = {
  /** Whether this window is before them. */
  isInFront: () => boolean;
  /**
   * On a phone only the page on the screen tells: another one is about to be
   * stopped, and a push tells instead.
   */
  isHandheld: () => boolean;
  /**
   * Whether only a call keeps the screen of this phone on: nobody has touched
   * it for a while, and it shows what is new all the same.
   */
  isLeftInCall: () => boolean;
  /** Whether a notification may be put up, and how; else null. */
  fromPage: (news: News) => { hideText: boolean } | null;
  canChime: () => boolean;
  /**
   * Whether this page may tell of it. Only one page of a browser may, and
   * none where a push did, or while they use the chat in another window.
   */
  ask: (news: News, inFront: boolean) => Promise<boolean>;
  chime: (news: News, isLeft: boolean) => void;
  putUp: (news: News, how: { hideText: boolean; silent: boolean }) => void;
};

/**
 * `isOpen`: its channel is the one that this window shows. Of that one it is
 * only called while they aren't using the window.
 */
export async function tell(
  deps: TellDeps,
  news: News,
  isOpen: boolean,
): Promise<void> {
  const inFront = deps.isInFront();
  const isLeft = inFront && deps.isLeftInCall();
  // Without a sound here nobody would notice: a push tells, as in the dark.
  if (isLeft && !deps.canChime()) return;
  if (!inFront) {
    if (deps.isHandheld()) return;
    // Unable to say a word, it doesn't keep the other devices waiting.
    if (!deps.fromPage(news) && !deps.canChime()) return;
  }
  if (!(await deps.ask(news, inFront))) return;
  // They look at it, if they look at all.
  if (inFront && isOpen && !isLeft) return;
  const how = deps.fromPage(news);
  // Asking took a moment: they may have come or gone.
  if (deps.isInFront()) {
    deps.chime(news, false);
    return;
  }
  if (how) deps.putUp(news, { ...how, silent: deps.canChime() });
  deps.chime(news, true);
}

/** What an open page's notification says for a message. */
export function wordsOf(
  news: Pick<
    News,
    "place" | "name" | "author" | "text" | "messageId" | "mention" | "count"
  >,
  hideText: boolean,
): { title: string; body: string } {
  const { place, name, author, text, messageId } = news;
  return noticeWords({
    place,
    name,
    author: author.name,
    incoming: hasArrived(messageId),
    text,
    count: news.mention ? 1 : news.count,
    hideText,
  });
}
