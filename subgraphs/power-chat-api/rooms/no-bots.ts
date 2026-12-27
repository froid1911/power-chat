/** Voice rooms and calls are for people. */
import { GraphQLError } from "graphql";
import { isBotMember } from "../bots/index.js";
import type { ConversationState } from "../conversations.js";

/** Nobody calls a bot; in a group, the people call each other. */
export function assertNoBotIn(conversation: ConversationState | null): void {
  if (conversation?.kind === "GROUP") return;
  const bot = conversation?.participants.find(({ id }) => isBotMember(id));
  if (!bot) return;
  throw new GraphQLError(`${bot.name} is a bot and can't be called.`, {
    extensions: { code: "BOT" },
  });
}
