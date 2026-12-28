/**
 * The links in a message's text. The app draws them and the Power Chat API
 * looks up what they lead to; both find them here, so that they agree.
 */
import {
  blocksOf,
  isWholePage,
  partsOf,
  type Piece,
  piecesOf,
  textsOf,
} from "./message-text.js";
import { webhookCardIn } from "./webhook-card.js";
import { drivePathOf } from "./push.js";

/** More links than these in one message stay plain links. */
const MAX_PREVIEWS = 4;

const linksOf = (pieces: Piece[]): string[] =>
  pieces.flatMap((piece) => {
    if (typeof piece === "string") return [];
    if (piece.is !== "link") return "in" in piece ? linksOf(piece.in) : [];
    return piece.quiet || !piece.to.startsWith("http") ? [] : [piece.to];
  });

/**
 * The links to preview. As in Discord, one written <like this> has none; nor
 * do those in code, and in a web page that was pasted as it is.
 */
export function linksIn(content: string): string[] {
  if (
    !content.includes("://") ||
    isWholePage(content) ||
    webhookCardIn(content)
  )
    return [];
  const found = partsOf(content).flatMap((part) =>
    "text" in part
      ? textsOf(blocksOf(part.text)).flatMap((text) => linksOf(piecesOf(text)))
      : [],
  );
  return [...new Set(found)].slice(0, MAX_PREVIEWS);
}

/**
 * Whether a link goes into a chat, and to which message there. Whose chat it
 * is, only the app can tell: Switchboard doesn't know Connect's address.
 */
export function chatLinkIn(link: string): { messageId: string | null } | null {
  try {
    const { pathname, searchParams } = new URL(link);
    if (!drivePathOf(pathname)) return null;
    if (!searchParams.get("dm") && !searchParams.get("channel")) return null;
    return { messageId: searchParams.get("message") || null };
  } catch {
    return null;
  }
}
