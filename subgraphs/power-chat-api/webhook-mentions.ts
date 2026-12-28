/**
 * Keeps a service's text from notifying people. Nobody asks who may use
 * @everyone and @here, and mentions are found in several places by reading the text: so
 * the text itself is made harmless, once, before it is stored.
 */
import {
  webhookCardIn,
  packCard,
} from "../../editors/power-chat/lib/webhook-card.js";
import { meansAll, meansThem } from "../../editors/power-chat/lib/mentions.js";
import { mentionsIn } from "../../editors/power-chat/lib/message-text.js";
import { MAX_MESSAGE_LENGTH } from "../../document-models/message-bucket/v1/modules/messages.js";
import { cut } from "./webhook-formats.js";

/** Takes no room, and an @ in front of it mentions nobody. */
const NOTHING = "\u200b";

type Person = { name: string; former?: readonly string[] };

/** An @ that could begin a mention, and not the one in ann@example.com. */
const AT = /(?<![\p{L}\p{N}])@(?=[\p{L}\p{N}_.-])/gu;

/**
 * The text with nothing in it that mentions anyone: a character of no width
 * behind each @ that would have, by the app's own rules, and nowhere else.
 */
export function harmless(text: string, people: readonly Person[]): string {
  return harmlessWhere(
    text,
    (handle) =>
      meansAll(handle) ||
      // Which of several people it means makes no difference here.
      people.some(({ name, former }) => meansThem(handle, { name, former })),
  );
}

/** The same for the mentions that `isMeant` picks, and leaves the others. */
export function harmlessWhere(
  text: string,
  isMeant: (handle: string) => boolean,
): string {
  const known = new Map<string, boolean>();
  const means = (handle: string) => {
    let is = known.get(handle);
    if (is === undefined) known.set(handle, (is = isMeant(handle)));
    return is;
  };
  const isHarmless = (content: string) => !mentionsIn(content).some(means);
  if (isHarmless(text)) return text;
  // Which @ of the text is a mention only the app's reader of it knows. Each
  // gets a number for that, which is read like the beginning of the name.
  let count = 0;
  const numbered = text.replace(AT, () => `@q${count++}q`);
  const meant = new Set<number>();
  for (const handle of mentionsIn(numbered)) {
    const [, number, name] = /^q(\d+)q(.*)$/s.exec(handle) ?? [];
    if (number && means(name)) meant.add(Number(number));
  }
  count = 0;
  const made = text.replace(AT, () =>
    meant.has(count++) ? `@${NOTHING}` : "@",
  );
  if (isHarmless(made)) return made;
  // The numbers changed how it reads. Rather one @ too many than one missed.
  return text.replace(/@(?=[\p{L}\p{N}_.-])/gu, `@${NOTHING}`);
}

/** What is stored: made harmless where asked, and no longer than a message is. */
export function asMessage(
  text: string,
  people: readonly Person[],
  mentions: boolean,
  fallback?: string,
): string {
  const card = webhookCardIn(text);
  if (card) {
    if (mentions) return text;
    const line = harmless(text.split("\n", 1)[0], people);
    const packed = packCard(card, line);
    if (packed) return packed;
    text = fallback || line;
  }
  let room = MAX_MESSAGE_LENGTH;
  for (;;) {
    // Cut first: what is left of a longer name could be someone's.
    const short = cut(text, room);
    const content = mentions ? short : harmless(short, people);
    const over = content.length - MAX_MESSAGE_LENGTH;
    if (over <= 0) return content;
    room -= over;
  }
}
