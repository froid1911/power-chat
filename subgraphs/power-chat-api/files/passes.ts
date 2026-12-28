/**
 * Addresses for a browser's own player. It loads a film piece by piece while
 * it plays, but can't sign in. So whoever may see the message gets a pass for
 * that one film, for a few hours, which goes in its address.
 *
 * A pass only says who asked for what. Every piece is checked again for that
 * person: once they may no longer see the message, it opens nothing.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cache } from "../core/cache.js";

export type Viewing = {
  messageId: string;
  fileId: string;
  /** Who asked: their proven address, and the id they gave. */
  address: string | undefined;
  claimed: string;
};

/** Longer than any film in a chat, with a long break in it. */
export const PASS_MS = 6 * 60 * 60_000;

/** New with every start of the server; the app then asks for another pass. */
const sealOf = (text: string): Buffer =>
  createHmac("sha256", (cache().passKey ??= randomBytes(32)))
    .update(text)
    .digest();

export function passFor(viewing: Viewing, now = Date.now()): string {
  const { messageId, fileId, address, claimed } = viewing;
  const text = Buffer.from(
    JSON.stringify([
      messageId,
      fileId,
      address ?? null,
      claimed,
      now + PASS_MS,
    ]),
  ).toString("base64url");
  return `${text}.${sealOf(text).toString("base64url")}`;
}

/** What a pass is for; null for one that is over, or that nobody here gave. */
export function viewingOf(pass: string, now = Date.now()): Viewing | null {
  const [text = "", seal = ""] = pass.split(".");
  const given = Buffer.from(seal, "base64url");
  const right = sealOf(text);
  if (given.length !== right.length || !timingSafeEqual(given, right))
    return null;
  const [messageId, fileId, address, claimed, until] = JSON.parse(
    Buffer.from(text, "base64url").toString(),
  ) as [string, string, string | null, string, number];
  if (until <= now) return null;
  return { messageId, fileId, address: address ?? undefined, claimed };
}
