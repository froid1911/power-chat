/**
 * What people say about themselves at Renown, for their profile card. The
 * browser gets it from Renown itself, when a card opens.
 */
import { askProfile, askRenown } from "./renown.js";

export type Details = {
  /** What they are called there: their name, handle and ENS name. */
  displayName: string | null;
  handle: string | null;
  username: string | null;
  bio: string | null;
  links: Array<{ label: string; url: string; shown: string }>;
  organizations: Array<{ name: string; role: string | null }>;
  /** When they made their profile. */
  since: string | null;
};

/** One profile as Renown gives it. Everything in it is the person's to write. */
type RawDetails = {
  displayName?: unknown;
  handle?: unknown;
  username?: unknown;
  bio?: unknown;
  links?: unknown;
  memberOf?: unknown;
  createdAt?: unknown;
};

const DETAILS = `query($input: RenownUsersInput!) {
  renownUsers(input: $input) {
    displayName handle username bio createdAt
    links { label url }
    memberOf { name role }
  }
}`;

const MAX_BIO = 600;
const MAX_LINKS = 8;
const MAX_ORGANIZATIONS = 8;
/** An open card asks again after this long. */
const FRESH_MS = 60_000;

const textOf = (value: unknown, max = 100): string | null =>
  typeof value === "string" ? value.trim().slice(0, max) || null : null;

const listOf = (value: unknown, max: number): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value
        .filter((item): item is Record<string, unknown> => !!item)
        .slice(0, max)
    : [];

/** A page they link to, with its true address, whatever they call it. */
function linkOf(raw: Record<string, unknown>): Details["links"][number] | null {
  const typed = textOf(raw.url, 2048);
  if (!typed || !URL.canParse(typed)) return null;
  const url = new URL(typed);
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.host.replace(/^www\./, "");
  return {
    label: textOf(raw.label, 40) ?? host,
    url: url.href,
    shown: `${host}${url.pathname}`.replace(/\/$/, ""),
  };
}

function detailsOf(raw: RawDetails): Details {
  const username = textOf(raw.username);
  const since = textOf(raw.createdAt);
  return {
    displayName: textOf(raw.displayName),
    handle: textOf(raw.handle),
    // Without an ENS name it is only their address, which shows anyway.
    username: username && !/^0x[\da-f.…]+$/i.test(username) ? username : null,
    bio: textOf(raw.bio, MAX_BIO),
    links: listOf(raw.links, MAX_LINKS)
      .map(linkOf)
      .filter((link) => link !== null),
    organizations: listOf(raw.memberOf, MAX_ORGANIZATIONS).flatMap((org) => {
      const name = textOf(org.name);
      return name ? [{ name, role: textOf(org.role, 30) }] : [];
    }),
    since: since && !Number.isNaN(Date.parse(since)) ? since : null,
  };
}

/** Someone's profile, null without one. Fails when Renown can't be asked. */
export async function readDetails(
  address: string,
  renownUrl: string,
): Promise<Details | null> {
  let raw: RawDetails | null | undefined;
  try {
    const { data } = await askRenown<{ renownUsers?: RawDetails[] }>(
      renownUrl,
      DETAILS,
      { input: { ethAddresses: [address] } },
    );
    if (!Array.isArray(data.renownUsers)) throw new Error("No profiles.");
    raw = data.renownUsers[0];
  } catch {
    raw = await askProfile<RawDetails>(renownUrl, address);
  }
  return raw ? detailsOf(raw) : null;
}

const known = new Map<string, { details: Details | null; until: number }>();
const keyOf = (address: string, renownUrl: string) => `${renownUrl} ${address}`;

/** What is known already, to show at once. Undefined for someone new. */
export function knownDetails(
  address: string,
  renownUrl: string,
): Details | null | undefined {
  return known.get(keyOf(address, renownUrl))?.details;
}

/** Someone's profile, asked for unless it was a moment ago. */
export async function freshDetails(
  address: string,
  renownUrl: string,
): Promise<Details | null> {
  const key = keyOf(address, renownUrl);
  const before = known.get(key);
  if (before && Date.now() < before.until) return before.details;
  const details = await readDetails(address, renownUrl);
  known.set(key, { details, until: Date.now() + FRESH_MS });
  return details;
}
