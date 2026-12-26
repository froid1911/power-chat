/** What a computer proves itself with: `<computerId>.<secret>`. */
import { createHash, timingSafeEqual } from "node:crypto";

export const HEADER = "x-power-chat-computer";

export const hashOf = (secret: string) =>
  createHash("sha256").update(secret).digest("hex");

/** In the same time, however much of it is right. */
export function isSame(given: string, right: string): boolean {
  const [a, b] = [given, right].map((text) => Buffer.from(hashOf(text)));
  return timingSafeEqual(a, b);
}

export function claimIn(
  header: string | null,
): { id: string; hash: string } | null {
  const [, id, secret] =
    /^([\w-]{1,64})\.([\w-]{20,200})$/.exec(header ?? "") ?? [];
  return secret ? { id, hash: hashOf(secret) } : null;
}
