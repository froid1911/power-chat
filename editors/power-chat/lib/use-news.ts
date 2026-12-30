/** Tells of new messages elsewhere in the chat, from this window. */
import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { hasFocus, isHandheld, isInFront } from "./active.js";
import type { ChatApi, ChatEvent } from "./api.js";
import { type News, tell, type TellDeps, wordsOf } from "./news.js";
import { noticeText } from "./notice-words.js";
import { putUp } from "./notices.js";
import { channelTag } from "./push.js";
import { pushDevice } from "./push-browser.js";
import { thisWindow } from "./this-window.js";
import { canChime, chimer } from "./use-sound.js";
import { voice } from "./voice.js";

/** Longer than this nobody waits for the server's word: better told twice. */
const ANSWER_MS = 1_500;

const isLitByCall = (): boolean =>
  isHandheld() && ["connected", "reconnecting"].includes(voice.get().phase);

/** This window shows a new message: no other one makes a sound for it. */
export function hushShown(messageId: string, active: boolean): void {
  // Hushed on a phone that a call keeps lit, it would make none there either.
  if (active || (hasFocus() && !isLitByCall())) chimer.hush(messageId);
}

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
  /** Whether they are using this window. */
  active: boolean;
  open: (news: News) => void;
}) {
  const { api, address, driveId } = about;
  const open = useRef(about.open);
  const active = useRef(about.active);
  useLayoutEffect(() => {
    open.current = about.open;
    active.current = about.active;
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
      isLeftInCall: () => !active.current && isLitByCall(),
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
      chime: (news, isLeft) =>
        chimer.chime(chatOf(news), news.messageId, isLeft),
      putUp: (news, { hideText, silent }) => {
        const { serverId, channelId } = news;
        void putUp({
          ...wordsOf(news, hideText),
          tag: channelTag(serverId, channelId),
          silent,
          driveId,
          onOpen: () => open.current(news),
        });
      },
    };
  }, [api, address, driveId]);

  return useCallback(
    (news: News, isOpen: boolean) => void tell(deps, news, isOpen),
    [deps],
  );
}
