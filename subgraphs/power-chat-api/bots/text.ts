/**
 * What becomes of a bot's text before it is a message: it notifies nobody it
 * shouldn't, its references lead to messages that it really read, and what is
 * too long goes along as a file.
 */
import { chatLinkIn } from "../../../editors/power-chat/lib/links-in.js";
import {
  handleKey,
  meansAll,
  mentionHandle,
  meansThem,
} from "../../../editors/power-chat/lib/mentions.js";
import { MARK } from "../../../editors/power-chat/lib/moments.js";
import { mentionsIn } from "../../../editors/power-chat/lib/message-text.js";
import { cut } from "../webhook-formats.js";
import { harmlessWhere } from "../webhook-mentions.js";

/** Longer ones are posted as their beginning, with the whole as a file. */
export const MOST_IN_A_MESSAGE = 3500;
const BEGINNING = 1500;
const MOST_NOTIFIED = 3;

export type Named = { id: string; name: string; former?: readonly string[] };

const othersThan = (person: Named, people: readonly Named[]) =>
  people.filter(({ id }) => id !== person.id).map(({ name }) => name);

/**
 * Whether a message speaks to a bot by name. More careful than what notifies
 * people, because every answer costs something: @everyone and @here are
 * nobody, and the beginning of a name counts only while it is nobody else's.
 * `taken` are words that a service listens for: those mean it, and no bot.
 */
export function speaksTo(
  content: string,
  bot: Named,
  people: readonly Named[],
  taken: readonly string[] = [],
): boolean {
  const others = othersThan(bot, people);
  return mentionsIn(content).some((handle) => {
    if (meansAll(handle)) return false;
    if (!meansThem(handle, { ...bot, others })) return false;
    const said = handle.toLowerCase();
    if (taken.includes(said)) return false;
    return (
      said === handleKey(bot.name) ||
      !others.some((name) => mentionHandle(name).toLowerCase().startsWith(said))
    );
  });
}

const words = (content: string) =>
  content
    .replace(/(^|\s)@[\p{L}\p{N}_.-]+/gu, " ")
    .replace(/[\s!.,]+/g, " ")
    .trim()
    .toLowerCase();

/** Whether somebody only tells it to stop. */
export const isStop = (content: string) => words(content) === "stop";

const THANKS =
  /^(?:(?:ok|okay|great|perfect|super|cool|nice|ah|oh|many|so much|very much|a lot|again|thank you|thank u|thanks|thx|ty|cheers|danke(?: dir| schön)?|vielen dank|merci(?: beaucoup)?|gracias|muchas gracias|grazie(?: mille)?|obrigad[oa]|dank je(?: wel)?|dziękuję|tack|kiitos|спасибо|ありがとう|谢谢|bot|for that|for your help|that helps|got it) ?)+$/u;

/** What goes along with thanks, and is none by itself. */
const BESIDE_THANKS =
  /^(?:(?:many|so much|very much|a lot|again|bot|for that|for your help) ?)+$/;

/** Whether somebody only says thanks, which needs no answer. */
export function isMereThanks(content: string): boolean {
  const said = words(content);
  if (said.length > 60) return false;
  // A file can come without a word.
  if (said === "" || BESIDE_THANKS.test(said)) return false;
  return !/[\p{L}\p{N}?？؟⸮❓❔]/u.test(said) || THANKS.test(said);
}

/** Where a reference may lead: to a message, by the address the app opens, and who wrote it. */
export type Cited = (reference: string) => { to: string; by: string } | null;

// Only marks in square brackets need a way of their own. With two ways to read
// the others, thirty of them behind an open bracket took minutes.
const LABEL = String.raw`\[((?:[^[\]\n]|\[\[[^[\]\n]{1,40}\]\])*)\]`;
const REFERENCE = new RegExp(
  String.raw`${LABEL}\(\s*<?\s*message:\s*([^)>\s]*)\s*>?[^)\n]*\)`,
  "g",
);
const BARE = /\s?[([]\s*(?:message:\s*[\w-]+[,;\s]*)+[)\]]|<?message:m\d+>?/g;
/** An id is for the AI alone: it sometimes writes `[m12](message:m12)`. */
const ONLY_ID = /^\s*(?:message:?\s*)?m\d+\s*$/i;
/** A message already shows the time on its reader's clock. */
const HOUR = new RegExp(
  String.raw`,?[ ]?(?:at )?(?:\b\d{1,2}:\d{2}(?: (?:UTC|GMT|\([\w/+-]+\)))?(?: ${MARK})?|${MARK})$`,
);
/** An address may have brackets of its own: "…&host=(web)". */
const IN_LINK = String.raw`(?:\([^()>\s]*\)|[^)>\s])*`;
const CHAT_LINK = new RegExp(
  String.raw`${LABEL}\(\s*<?\s*(${IN_LINK}\?(?:${IN_LINK}&)?(?:channel|dm)=${IN_LINK})\s*>?[^)\n]*\)`,
  "g",
);

const ADDRESS = /https?:\/\/[^\s<>()[\]]*\?[^\s<>()[\]]*/g;

/** The message that a link into the chat leads to. */
const messageAt = (address: string): string | null =>
  new URLSearchParams(
    address.slice(address.indexOf("?") + 1).split("#")[0],
  ).get("message");

/**
 * Other sites have a `channel` in their addresses, too, and some a "/d/". A
 * link into a chat names a message, or ends with the page of its drive.
 */
function leadsOut(address: string): boolean {
  if (!/^https?:\/\//i.test(address)) return false;
  const chat = chatLinkIn(address);
  if (!chat) return true;
  return !chat.messageId && !/^[^?#]*\/d\/[^/?#]+\/?(?:[?#]|$)/.test(address);
}

/**
 * Turns `[Tom, Tuesday](message:m12)` into a link to that message, or into
 * its words alone when there is no such message or nobody here may open it.
 * Other links into a chat, which it can only have made up or copied, too,
 * unless their address is one of the `given`.
 */
export function withReferences(
  text: string,
  cited: Cited,
  given: ReadonlySet<string> = new Set(),
): string {
  return text
    .split(PAGE_BLOCK)
    .map((part, at) => referring(part, cited, given, at % 2 === 1))
    .join("");
}

/** A page in a message, where links are written in another way. */
const PAGE_BLOCK = /(```html[ \t]*\n[\s\S]*?(?:\n```|$))/i;
const LINK_IN_PAGE =
  /<a\b[^<>]*\shref\s*=\s*["']?\s*message:\s*([\w-]*)[^<>]*>([\s\S]*?)<\/a\s*>/gi;
const escaped = (text: string) =>
  text.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`);

function referring(
  text: string,
  cited: Cited,
  given: ReadonlySet<string>,
  isPage: boolean,
): string {
  const linked = (words: string, id: string | null) => {
    const said = ONLY_ID.test(words) ? "" : words.replace(HOUR, "");
    const found = id ? cited(id) : null;
    if (!found) return said;
    if (!isPage) return `[${said || found.by || "message"}](<${found.to}>)`;
    const shown = said || escaped(found.by || "message");
    // Browsers read a bare "&" in an address as one, and so do we later.
    return `<a href="${found.to.replace(/["<>]/g, encodeURIComponent)}">${shown}</a>`;
  };
  const known = isPage
    ? text.replace(LINK_IN_PAGE, (_, id: string, words: string) =>
        linked(words, id),
      )
    : text;
  return known
    .replace(CHAT_LINK, (whole: string, words: string, address: string) => {
      const id = messageAt(address);
      return (given.has(address) || leadsOut(address)) && !(id && cited(id))
        ? whole
        : linked(words, id);
    })
    .replace(REFERENCE, (_, words: string, id: string) => linked(words, id))
    .replace(BARE, "");
}

/** The messages that a text links to. */
export const linkedIn = (text: string): string[] =>
  [...text.matchAll(CHAT_LINK), ...text.matchAll(ADDRESS)]
    .map((match) => messageAt(match.at(2) ?? match[0]))
    .filter((id) => id !== null);

/**
 * The other way around: links to messages as the AI writes them itself. It
 * would copy the long ones of its own answers, and could follow neither.
 */
export function asReferences(
  text: string,
  known: (messageId: string) => string | undefined,
): string {
  const idAt = (address: string) => known(messageAt(address) ?? "");
  return text
    .replace(CHAT_LINK, (whole, words: string, address: string) => {
      const id = idAt(address);
      return id ? `[${words}](message:${id})` : whole;
    })
    .replace(ADDRESS, (address) => {
      const id = idAt(address);
      return id ? `message:${id}` : address;
    });
}

/**
 * The text with mentions of at most three people who can read it, by names
 * that mean nobody else. All others stay as words.
 */
export function notifyingFew(
  text: string,
  readers: readonly Named[],
  people: readonly Named[],
): string {
  const notified = new Set<string>();
  return harmlessWhere(text, (handle) => {
    const meant = people.filter((person) =>
      meansThem(handle, { ...person, others: othersThan(person, people) }),
    );
    if (meansAll(handle)) return true;
    if (meant.length === 0) return false;
    const [person] = meant;
    if (meant.length > 1 || !readers.some(({ id }) => id === person.id)) {
      return true;
    }
    if (!notified.has(person.id) && notified.size >= MOST_NOTIFIED) return true;
    notified.add(person.id);
    return false;
  });
}

/** The beginning of a long text, up to the end of a paragraph if one is near. */
export function beginningOf(text: string, most = BEGINNING): string {
  const upTo = text.slice(0, most);
  const end = upTo.lastIndexOf("\n\n");
  const begin = end > most / 3 ? upTo.slice(0, end) : cut(text, most);
  // A block of code that was cut still has to end.
  return begin.split("```").length % 2 === 1 ? begin : `${begin}\n\`\`\``;
}
