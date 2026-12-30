/** What the worker says to people. */
import type { Lowered, TooLarge } from "./types.js";

/** As lib/files.ts writes it, which the worker can't load: it is the chat's. */
export function bytesOf(bytes: number): string {
  const mb = bytes / 1024 / 1024;
  if (mb < 0.95) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${mb < 9.95 ? mb.toFixed(1).replace(/\.0$/, "") : Math.round(mb)} MB`;
}

export const NOT_SMALLER = "Couldn't be made smaller";

export const tooLarge = (was: number, limit: number) =>
  `${bytesOf(was)} is too large. The most here is ${bytesOf(limit)}.`;

/** The size alone would sound as if there were nothing to be done. */
export const notHere = (was: number, limit: number) =>
  `This browser couldn't make it smaller, and ${bytesOf(was)} is more than the ${bytesOf(limit)} that can be sent here. Another browser may manage it.`;

export const stillTooLarge = (was: number, made: number, limit: number) =>
  `${bytesOf(was)}, and still ${bytesOf(made)} made smaller. The most here is ${bytesOf(limit)}.`;

/** "12 of its 19 minutes", or in seconds where either is short. */
const partOf = (fits: number, duration: number) =>
  duration < 100
    ? `${Math.floor(fits)} of its ${Math.round(duration)} seconds`
    : `${fits < 60 ? `${Math.floor(fits)} seconds` : Math.floor(fits / 60)} of its ${Math.round(duration / 60)} minutes`;

/** How large it would get, and what helps. */
export function helpWith(
  { made, guessed, fits, duration }: TooLarge,
  limit: number,
): string {
  const parts: string[] = [];
  if (made) {
    const size =
      bytesOf(made) === bytesOf(limit)
        ? `a little more than ${bytesOf(limit)}`
        : `${guessed ? "about " : ""}${bytesOf(made)}`;
    parts.push(`Made as small as it can be here, it would still have ${size}.`);
  }
  if (made && fits && duration && fits < duration)
    parts.push(`About ${partOf(fits, duration)} would fit.`);
  parts.push(
    `Whoever runs this server can allow more than ${bytesOf(limit)} (POWER_CHAT_MAX_FILE_MB).`,
  );
  return parts.join(" ");
}

/** What had to be lowered for the limit. */
export const loweredTo = ({ lines, pictures, mono }: Lowered): string =>
  [
    lines && `${lines}p`,
    pictures && `${Math.round(pictures)} pictures a second`,
    mono && "sound in mono",
  ]
    .filter(Boolean)
    .join(", ");

/** Another name for a file that is of another kind now. */
export const renamed = (name: string, ending: string): string =>
  `${name.replace(/\.[^.]{1,5}$/, "") || "file"}.${ending}`;
