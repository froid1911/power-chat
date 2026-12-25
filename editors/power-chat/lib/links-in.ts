/**
 * The links in a message's text. The app draws them and the Power Chat API
 * looks up what they lead to; both find them here, so that they agree.
 */
import { drivePathOf } from "./push.js";

/**
 * What a text is made of besides plain words, see format.tsx: code, bold,
 * struck out, italic, a link, a mention. A link takes a bracket at its end
 * only with the one that opens it, and none of the marks after a sentence.
 */
export const INLINE =
  /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(~~[^~\n]+~~)|(\*[^*\s][^*\n]*\*)|(<https?:\/\/[^\s<>]+>|https?:\/\/(?:[^\s<>()]|\([^\s<>()]*\))*(?:[^\s<>().,;:!?"'”’»]|\([^\s<>()]*\)))|(@[\p{L}\p{N}_.-]*[\p{L}\p{N}_-])/gu;

/** More links than these in one message stay plain links. */
const MAX_PREVIEWS = 4;

/** The links to preview. As in Discord, one written <like this> has none. */
export function linksIn(content: string): string[] {
  const found = new Set<string>();
  // Every second part is code.
  for (const text of content.split("```").filter((_, i) => i % 2 === 0)) {
    for (const match of text.matchAll(INLINE)) {
      const link = match[5];
      if (link && !link.startsWith("<")) found.add(link);
    }
  }
  return [...found].slice(0, MAX_PREVIEWS);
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
