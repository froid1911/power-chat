const PREFIX = "bot:";

/** Whether a member or a message's author is a bot, and no person. */
export const isBot = (memberId: string): boolean => memberId.startsWith(PREFIX);

/** Its id in the settings, from the one it has as a member. */
export const botIdOf = (memberId: string): string =>
  memberId.slice(PREFIX.length);
