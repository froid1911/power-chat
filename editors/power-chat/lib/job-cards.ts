/** Where a bot's proposals are cards: under its own messages in the chat. */
import { createContext } from "react";

/** The bot that wrote the message; null anywhere else, where a link of one is only words. */
export const JobCards = createContext<string | null>(null);

/** The job that a link of the server's leads to. */
export const jobIn = (to: string): string | null =>
  to.startsWith("?job=") ? new URLSearchParams(to).get("job") : null;

/** The same for a change in another app. */
export const changeIn = (to: string): string | null =>
  to.startsWith("?change=") ? new URLSearchParams(to).get("change") : null;
