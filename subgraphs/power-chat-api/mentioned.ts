/**
 * Finding one person's mentions in many messages. What an @ means is said in
 * the app's mentions.ts, which this asks; it only spares it the messages and
 * the words that can't mean them, and asks about each word once.
 */
import {
  type Mentioned,
  mentionHandle,
  meansThem,
} from "../../editors/power-chat/lib/mentions.js";
import { mentionsIn } from "../../editors/power-chat/lib/message-text.js";

/** The first letter of what an @mention of a name says, in lower case. */
const initialOf = (name: string): string =>
  /^./u.exec(mentionHandle(name).toLowerCase())?.[0] ?? "";

/**
 * Tells whether a message mentions this person, @everyone or @here: the same
 * as `mentions` of the app, for whoever asks about many messages.
 */
export function mentionsOf(who: Mentioned): (content: string) => boolean {
  // "@everyone", "@here", or the start of a name they have or had.
  const starts = [
    ...new Set(["e", "h", ...[who.name, ...(who.former ?? [])].map(initialOf)]),
  ]
    .filter((letter) => letter !== "")
    .map((letter) => `@${letter}`);
  const alone: Mentioned = {
    name: who.name,
    former: who.former,
    all: who.all,
  };
  const known = new Map<string, boolean>();
  const isThem = (handle: string): boolean => {
    let is = known.get(handle);
    if (is === undefined) {
      // The others can only take a word away from them. There are many, so
      // they are looked at last.
      is = meansThem(handle, alone) && meansThem(handle, who);
      known.set(handle, is);
    }
    return is;
  };
  return (content) => {
    if (!content.includes("@")) return false;
    const text = content.toLowerCase();
    if (!starts.some((start) => text.includes(start))) return false;
    return mentionsIn(content).some(isThem);
  };
}
