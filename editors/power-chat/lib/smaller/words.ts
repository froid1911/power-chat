/** What the worker says to people. */

/** As lib/files.ts writes it, which the worker can't load: it is the chat's. */
export function bytesOf(bytes: number): string {
  const mb = bytes / 1024 / 1024;
  if (mb < 0.95) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${mb < 9.95 ? mb.toFixed(1).replace(/\.0$/, "") : Math.round(mb)} MB`;
}

export const NOT_SMALLER = "Couldn't be made smaller";

export const tooLarge = (was: number, limit: number) =>
  `${bytesOf(was)} is too large. The most here is ${bytesOf(limit)}.`;

export const stillTooLarge = (
  was: number,
  made: number,
  limit: number,
  guessed = false,
) =>
  `${bytesOf(was)}, and still ${guessed ? "about " : ""}${bytesOf(made)} made smaller. The most here is ${bytesOf(limit)}.`;

/** Another name for a file that is of another kind now. */
export const renamed = (name: string, ending: string): string =>
  `${name.replace(/\.[^.]{1,5}$/, "") || "file"}.${ending}`;
