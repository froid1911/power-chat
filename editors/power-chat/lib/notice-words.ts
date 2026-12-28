/** What a notification says, whether a push brings it or an open page does. */
import { citesAsText } from "../../../subgraphs/power-chat-api/bots/cites.js";
import { plainText } from "./message-text.js";

const MAX_TEXT = 140;

/** A message as plain words, or what else is in it. */
export const noticeText = (content: string, hasFiles: boolean): string =>
  plainText(citesAsText(content)).trim() || (hasFiles ? "Sent a file" : "");

export function shorten(text: string): string {
  const characters = [...text];
  if (characters.length <= MAX_TEXT) return text;
  return `${characters.slice(0, MAX_TEXT - 1).join("")}…`;
}

export function noticeWords(about: {
  /** A channel of a server, or a conversation of two or more people. */
  place: "channel" | "direct" | "group";
  /** What the channel or group is called, without a #. */
  name: string;
  author: string;
  /** Others sent it to a bot's own address; the bot didn't write it. */
  incoming?: boolean;
  text: string;
  /** How many are new there. */
  count: number;
  hideText: boolean;
}): { title: string; body: string } {
  const { place, author, incoming, count, hideText } = about;
  const who = incoming ? `${author} · Incoming` : author;
  const where = place === "channel" ? `#${about.name}` : about.name;
  const text = shorten(about.text);
  if (hideText) {
    return {
      title: place === "channel" ? `New message in ${where}` : "New message",
      body: "",
    };
  }
  if (count > 1) {
    return {
      title: `${place === "direct" ? who : where}: ${count} new messages`,
      // The title of a direct message names them already.
      body: place === "direct" ? text : shorten(`${who}: ${about.text}`),
    };
  }
  return {
    title: place === "direct" ? who : `${who} in ${where}`,
    body: text,
  };
}
