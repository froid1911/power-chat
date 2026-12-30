/**
 * Whether a display name is free in a server, read as the Chat Server model
 * reads names (without case, spaces, punctuation or look-alike letters), so
 * the profile dialog can say so before the server refuses it.
 */
import {
  isInvisible,
  nameKey,
  RESERVED_NAME_KEYS,
  sameNameAs,
} from "../../../document-models/chat-server/v2/names.js";

type Member = { id: string; name: string };

/** A member's id as people can check it: a short wallet address, or null for a guest. */
export function shortWallet(id: string): string | null {
  return /^0x[0-9a-f]{40}$/i.test(id)
    ? `${id.slice(0, 6)}…${id.slice(-4)}`
    : null;
}

/**
 * Why `selfId` can't take `name` among these members, or null when it is
 * free for them. A member may always keep or restyle their own name, and a
 * webhook, which is no member, says what its `own` is.
 */
export function nameProblem(
  members: readonly Member[],
  selfId: string | null | undefined,
  name: string,
  own = members.find(({ id }) => id === selfId)?.name,
): string | null {
  const trimmed = name.trim();
  if (!trimmed || (selfId && trimmed === own)) return null;
  if (trimmed !== own && isInvisible(trimmed))
    return "This name can't be seen.";
  if (RESERVED_NAME_KEYS.has(nameKey(trimmed))) {
    return `“${trimmed}” is reserved for @mentions.`;
  }
  const isSame = sameNameAs(trimmed, own);
  const holder = members.find(
    (member) => member.id !== selfId && isSame(member.name),
  );
  if (!holder) return null;
  const wallet = shortWallet(holder.id);
  return `“${trimmed}” is taken in this server by ${holder.name}${wallet ? ` (${wallet})` : ""}.`;
}
