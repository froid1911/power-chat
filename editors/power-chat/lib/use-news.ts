/** Tells of new messages elsewhere in the chat, from this window. */
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isHandheld, isInFront } from "./active.js";
import type { ChatApi, ChatEvent } from "./api.js";
import { type News, tell, type TellDeps, withNews, without } from "./news.js";
import { noticeText, noticeWords } from "./notice-words.js";
import { putUp } from "./notices.js";
import { channelTag } from "./push.js";
import { pushDevice } from "./push-browser.js";
import { thisWindow } from "./this-window.js";
import { canChime, chimer } from "./use-sound.js";

/** Longer than this nobody waits for the server's word: better told twice. */
const ANSWER_MS = 1_500;

/** The message of an event, and what this window knows about its place. */
export function newsOf(
  message: NonNullable<ChatEvent["message"]>,
  about: Pick<News, "place" | "name" | "mention" | "count"> & {
    serverId: string;
    channelId: string;
  },
): News {
  return {
    ...about,
    messageId: message.id,
    author: {
      id: message.authorId,
      name: message.authorName,
      color: message.authorColor ?? null,
    },
    text: noticeText(message.content, message.attachments.length > 0),
  };
}

export function useNews(about: {
  api: ChatApi;
  /** The signed-in wallet; guests hear of news in the app only. */
  address: string | null;
  driveId: string | null;
  open: (news: News) => void;
}) {
  const { api, address, driveId } = about;
  const [notes, setNotes] = useState<News[]>([]);
  const open = useRef(about.open);
  useLayoutEffect(() => {
    open.current = about.open;
  });
  const deps = useMemo((): TellDeps => {
    /** Any chat's notifications tell of a conversation. */
    const chatOf = (news: News) =>
      news.place === "channel" ? news.serverId : null;
    const deviceFor = async (news: News) => {
      const chat = chatOf(news);
      const endpoint = await (
        chat ? pushDevice.endpoint(api, chat) : pushDevice.endpointAt(api)
      ).catch(() => null);
      return endpoint ?? pushDevice.name();
    };
    return {
      isInFront,
      isHandheld,
      canChime,
      fromPage: (news) =>
        address ? pushDevice.fromPage(api, chatOf(news), address) : null,
      // Nothing is pushed to a guest: there is nothing to agree on.
      ask: async (news, inFront) => {
        if (!address) return true;
        const late = new Promise<true>((resolve) =>
          setTimeout(() => resolve(true), ANSWER_MS),
        );
        const answer = deviceFor(news)
          .then((device) =>
            api.mayTell({
              messageId: news.messageId,
              device,
              windowId: thisWindow.id(),
              inFront,
            }),
          )
          .catch(() => true);
        return Promise.race([answer, late]);
      },
      chime: (news, isLeft) => chimer.chime(chatOf(news), isLeft),
      note: (news) => setNotes((now) => withNews(now, news)),
      putUp: (news, { hideText, silent }) => {
        const { place, name, author, text, serverId, channelId } = news;
        const count = news.mention ? 1 : news.count;
        void putUp({
          ...noticeWords({
            place,
            name,
            author: author.name,
            text,
            count,
            hideText,
          }),
          tag: channelTag(serverId, channelId),
          silent,
          driveId,
          onOpen: () => open.current(news),
        });
      },
    };
  }, [api, address, driveId]);

  return {
    notes,
    tell: useCallback(
      (news: News, isOpen: boolean) => void tell(deps, news, isOpen),
      [deps],
    ),
    dismiss: useCallback(
      (channelId: string) => setNotes((now) => without(now, channelId)),
      [],
    ),
  };
}
