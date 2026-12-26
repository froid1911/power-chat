/** Where services find this server, and what it may reach beside the internet. */
import { namedHosts } from "./outgoing-input.js";

type Env = Record<string, string | undefined>;

/** Whoever set one of these said how the server is reached, as Switchboard reads them. */
const SAID_IN = [
  "PUBLIC_URL",
  "RENDER_EXTERNAL_URL",
  "HEROKU_APP_DEFAULT_DOMAIN_NAME",
];

/**
 * Whether a base address is one that others can use. Switchboard makes up one
 * of localhost when nobody told it its own; somebody may also have said so.
 */
export function isKnownAddress(baseUrl: string, env: Env): boolean {
  if (!URL.canParse(baseUrl)) return false;
  return (
    new URL(baseUrl).hostname !== "localhost" ||
    SAID_IN.some((name) => !!env[name])
  );
}

/**
 * An address without `@`, which the package's name brings into it. Services
 * that write it into an AI's instructions, such as t3code, break an `@` up so
 * that it mentions nobody, and the address with it.
 */
export const withoutAt = (address: string) => address.replaceAll("@", "%40");

/** The hosts in POWER_CHAT_WEBHOOK_HOSTS; says which it can't use. */
export function hostsNamed(
  env: Env,
  warn: (text: string) => void,
): ReadonlySet<string> {
  const { named, left } = namedHosts(env.POWER_CHAT_WEBHOOK_HOSTS);
  if (left.length > 0) {
    warn(
      `POWER_CHAT_WEBHOOK_HOSTS needs a host and a port, such as localhost:3773. ${left.length} of its entries are left out.`,
    );
  }
  return named;
}
