/** What the program says in the terminal. */
import { basename } from "node:path";

export type Say = (line?: string) => void;

export const say: Say = (line = "") => {
  process.stdout.write(line === "" ? "\n" : `  ${line}\n`);
};

/**
 * Text from elsewhere, fit for a terminal: on one line, not too long, and
 * without the invisible characters that could rewrite what stands there.
 */
export function clean(text: string, most = 60): string {
  const line = text
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/[\p{Cf}\p{Co}\p{Cs}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  const letters = Array.from(line);
  return letters.length > most
    ? `${letters.slice(0, most - 1).join("")}…`
    : line;
}

/** How this program is started, for the hints: `node power-chat-computer.mjs`. */
export const command = (rest = ""): string => {
  const file = clean(basename(process.argv[1] || "power-chat-computer.mjs"));
  return `node ${file}${rest === "" ? "" : ` ${rest}`}`;
};

const two = (value: number) => String(value).padStart(2, "0");

export const clock = (at: Date): string =>
  `${two(at.getHours())}:${two(at.getMinutes())}`;

export function howLong(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  return seconds < 60
    ? `${seconds} s`
    : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}
