/** Names that people go by, and which ones they may not have. */
import { GraphQLError } from "graphql";
import {
  nameKey,
  RESERVED_NAME_KEYS,
  sameNameAs,
} from "../../../document-models/chat-server/v2/names.js";
import { isBotMember } from "../bots/author.js";
import type { ServerState } from "../permissions.js";

/** A member's id as people can check it: a short wallet address, "a bot" or "a guest". */
export function shortMemberId(id: string): string {
  if (isBotMember(id)) return "a bot";
  return /^0x[0-9a-f]{40}$/i.test(id)
    ? `${id.slice(0, 6)}…${id.slice(-4)}`
    : "a guest";
}

/**
 * Why a member can't take a name in a server, read as the Chat Server model
 * reads names; undefined when the name is free for them. A blank name is
 * left to the model, which refuses it. `own` is what they are called already,
 * or were before a ban.
 */
export function nameRefusal(
  state: ServerState,
  memberId: string,
  name: string,
  own = state.members.find(({ id }) => id === memberId)?.name,
): string | undefined {
  if (!name) return undefined;
  if (!/[^\p{C}\p{Default_Ignorable_Code_Point}\s]/u.test(name)) {
    return "This name can't be seen. Pick another name.";
  }
  if (RESERVED_NAME_KEYS.has(nameKey(name))) {
    return `“${name}” is reserved for @mentions. Pick another name.`;
  }
  const isSame = sameNameAs(name, own);
  const holder = state.members.find(
    (member) => member.id !== memberId && isSame(member.name),
  );
  return holder
    ? `“${name}” is already taken in this server by ${shortMemberId(holder.id)}. Pick another name.`
    : undefined;
}

export const nameFromRenown = () =>
  new GraphQLError(
    "This name comes from Renown. It can only be changed there.",
    {
      extensions: { code: "NAME_FROM_RENOWN" },
    },
  );
