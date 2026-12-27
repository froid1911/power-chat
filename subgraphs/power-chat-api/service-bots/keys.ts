/**
 * The keys themselves: `pcb_` and 256 bits by chance. Nobody can guess one,
 * so there is no limit on wrong ones, and a fast hash is enough.
 */
import { createHash, randomBytes } from "node:crypto";

export const MOST_KEYS = 2;

const KEY = /^pcb_[\w-]{43}$/;

export const hashOf = (key: string) =>
  createHash("sha256").update(key).digest("hex");

export function newKey(): { key: string; hash: string; hint: string } {
  const key = `pcb_${randomBytes(32).toString("base64url")}`;
  return { key, hash: hashOf(key), hint: key.slice(-4) };
}

/** The hash of the key in `Authorization`; null for what can't be one. */
export function hashIn(header: string | null | undefined): string | null {
  const [, key] = /^Bearer +(\S+)$/i.exec(header?.trim() ?? "") ?? [];
  return key && KEY.test(key) ? hashOf(key) : null;
}
