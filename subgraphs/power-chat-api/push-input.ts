/** Checks what a browser sends to get push notifications. */
import { GraphQLError } from "graphql";
import { FOREVER } from "./push-store.js";

const HOSTS = new Set([
  "fcm.googleapis.com",
  // What some Chromium builds hand out.
  "jmt17.google.com",
  "updates.push.services.mozilla.com",
]);
const DOMAINS = [".push.apple.com", ".notify.windows.com"];
const MAX_LENGTH = 1024;
const YEAR_IN_MINUTES = 365 * 24 * 60;

/**
 * Whether an address is a browser push service's. The Switchboard posts to
 * it, so any other address would let people make it call whatever they like.
 */
export function knownPushHost(endpoint: string): boolean {
  if (!URL.canParse(endpoint)) return false;
  const url = new URL(endpoint);
  return (
    url.protocol === "https:" &&
    url.port === "" &&
    url.username === "" &&
    url.password === "" &&
    (HOSTS.has(url.hostname) ||
      DOMAINS.some((domain) => url.hostname.endsWith(domain)))
  );
}

export type SubscriptionInput = {
  endpoint: string;
  p256dh: string;
  auth: string;
  drivePath: string;
};

export function parseSubscription(input: SubscriptionInput): SubscriptionInput {
  const { endpoint, p256dh, auth, drivePath } = input;
  const valid =
    endpoint.length <= MAX_LENGTH &&
    knownPushHost(endpoint) &&
    /^[\w-]{80,100}=*$/.test(p256dh) &&
    /^[\w-]{16,32}=*$/.test(auth) &&
    drivePath.length <= MAX_LENGTH &&
    // A path of this Connect: no other site, search or fragment.
    /^\/(?![/\\])[^?#\\\s]*$/.test(drivePath);
  if (!valid) {
    throw new GraphQLError("This isn't a browser's push subscription.", {
      extensions: { code: "INVALID_PUSH_SUBSCRIPTION" },
    });
  }
  return { endpoint, p256dh, auth, drivePath };
}

/** When a mute of so many minutes ends: 0 unmutes, less than 0 has no end. */
export function muteUntil(minutes: number, now: number): string | null {
  if (minutes === 0) return null;
  if (minutes < 0 || minutes > YEAR_IN_MINUTES) return FOREVER;
  return new Date(now + minutes * 60_000).toISOString();
}
