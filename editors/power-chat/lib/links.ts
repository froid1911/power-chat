/**
 * Links into the chat: the page of its drive, with a channel or a direct
 * conversation in the address, and a message in it. A clicked notification
 * uses the same address.
 */
import { createContext } from "react";
import { drivePathOf } from "./push.js";

export type Place = {
  /** A channel of this drive's chat, or a direct conversation. */
  kind: "channel" | "dm";
  id: string;
  messageId: string | null;
};
export type ChatLink = Place & {
  /** The page of the chat's drive, such as /d/power-chat. */
  drivePath: string;
};

/** Where an address asks to go. */
export function placeIn(search: string): Place | null {
  const params = new URLSearchParams(search);
  const talk = params.get("dm");
  const id = talk || params.get("channel");
  if (!id) return null;
  return {
    kind: talk ? "dm" : "channel",
    id,
    messageId: params.get("message") || null,
  };
}

/** The same address, asking for nothing any more. */
export function withoutPlace(href: string): string {
  const url = new URL(href, "http://here");
  for (const name of ["channel", "dm", "message"])
    url.searchParams.delete(name);
  return url.pathname + url.search + url.hash;
}

export function linkTo({ drivePath, kind, id, messageId }: ChatLink): string {
  const search = new URLSearchParams({ [kind]: id });
  if (messageId) search.set("message", messageId);
  return `${drivePath}?${search.toString()}`;
}

/**
 * What a link in a message leads to, if that is a chat in this Connect. One
 * that has only `?channel=…&message=…` stays in the chat that is open, whose
 * page is `here`.
 */
export function readLink(
  url: string,
  origin: string,
  here = "",
): ChatLink | null {
  if (url.startsWith("?")) {
    const drivePath = drivePathOf(here);
    const place = placeIn(url);
    return drivePath && place ? { drivePath, ...place } : null;
  }
  if (!url.startsWith(`${origin}/`)) return null;
  const { pathname, search } = new URL(url);
  const drivePath = drivePathOf(pathname);
  const place = placeIn(search);
  return drivePath && place ? { drivePath, ...place } : null;
}

/** How links in messages are shown and followed, inside an open chat. */
export const ChatLinks = createContext<{
  nameOf: (link: ChatLink) => string;
  open: (link: ChatLink) => void;
  /** Whether the person looking may open this link; absent means unknown. */
  canOpen?: (link: ChatLink) => boolean;
} | null>(null);
