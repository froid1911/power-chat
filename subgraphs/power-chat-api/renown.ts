/**
 * Names and pictures from Renown, for people who are signed in with it. The
 * server asks Renown itself: what a browser says about a signed-in person
 * counts for nothing.
 */
import {
  nameKey,
  RESERVED_NAME_KEYS,
} from "../../document-models/chat-server/v2/names.js";

/** What Renown says about one address; both are null for someone unknown to it. */
export type RenownAnswer = {
  /** Their real name, never an address. */
  name: string | null;
  /** Where their picture is: any https address they typed. */
  picture: string | null;
};

/** One profile, as Renown's read model or its profile call gives it. */
type RawProfile = {
  documentId?: string | null;
  ethAddress?: string | null;
  displayName?: string | null;
  handle?: string | null;
  username?: string | null;
  avatar?: string | null;
  userImage?: string | null;
};

/** As @renown/sdk's DEFAULT_RENOWN_URL, which Switchboard falls back to too. */
const DEFAULT_RENOWN_URL = "https://www.renown.id";
const TIMEOUT_MS = 5_000;
const MAX_NAME = 64;
/** At most this many people in one question. */
export const BATCH = 100;
/** Renown's profile call answers for one person, so only a few are asked for. */
const MAX_SINGLE = 20;

/** The Renown this Switchboard checks sign-ins with. */
export function renownUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  return (env.RENOWN_URL?.trim() || DEFAULT_RENOWN_URL).replace(/\/+$/, "");
}

// ── names ──────────────────────────────────────────────────────────────────

/** Names that are only an address, as Renown fills in for many people. */
const ADDRESS_LIKE =
  /^0x(?:[0-9a-f]{40}|[0-9a-f]{2,}(?:\.{2,}|…)[0-9a-f]{2,})$/i;
/** The piece of an address this chat adds, which nobody may claim themselves. */
const MARK = /\s*\((?:[0-9a-f]{2}){2,20}\)$/i;

function tidy(raw: string | null | undefined): string | null {
  const name = (raw ?? "")
    .replace(/\s+/g, " ")
    // Invisible letters, and those that turn the direction of the text.
    .replace(/\p{C}/gu, "")
    .trim()
    .replace(MARK, "")
    .slice(0, MAX_NAME)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trim();
  if (!name || ADDRESS_LIKE.test(name)) return null;
  return RESERVED_NAME_KEYS.has(nameKey(name)) ? null : name;
}

/** A person's real name at Renown, in the order Renown's own pages use, or null. */
export function chosenName(profile: RawProfile): string | null {
  return (
    tidy(profile.displayName) ?? tidy(profile.handle) ?? tidy(profile.username)
  );
}

type Named = { id: string; name: string };
type Names = { members: ReadonlyArray<Named> };

/** Whose the names of a server are. Those that look alike count as one. */
export class TakenNames {
  private readonly owners = new Map<string, Set<string>>();

  constructor(people: Iterable<Named>) {
    for (const person of people) this.add(person);
  }

  add({ id, name }: Named): void {
    const key = nameKey(name);
    const owners = this.owners.get(key);
    if (owners) owners.add(id);
    else this.owners.set(key, new Set([id]));
  }

  /** Whether it is someone else's than `id`'s. */
  has(name: string, id: string): boolean {
    const owners = this.owners.get(nameKey(name));
    return !!owners && (owners.size > 1 || !owners.has(id));
  }
}

/**
 * The name someone gets in a server. Renown's names aren't unique, a
 * server's are: whoever has a name keeps it, and anyone who comes later with
 * the same one, or one that looks like it, gets a piece of their address
 * after it, as "Frank (3aC6)". `earlier` holds the names members had before.
 * Those stay theirs too, so that nobody inherits the @mentions and the good
 * name of someone who is still here.
 */
export function shownName(
  state: Names,
  address: string,
  name: string,
  earlier: Names["members"] = [],
): string {
  return freeName(
    new TakenNames([...state.members, ...earlier]),
    address,
    name,
  );
}

/** {@link shownName}, for many people of one server. */
export function freeName(
  taken: TakenNames,
  address: string,
  name: string,
): string {
  if (!taken.has(name, address)) return name;
  for (let length = 4; length < 40; length += 2) {
    const mark = ` (${address.slice(-length)})`;
    const marked =
      name
        .slice(0, MAX_NAME - mark.length)
        .replace(/[\uD800-\uDBFF]$/, "")
        .trimEnd() + mark;
    if (!taken.has(marked, address)) return marked;
  }
  return address;
}

/** What someone is called whose name nobody knows: their short address. */
export function addressName(state: Names, address: string): string {
  const short = `${address.slice(0, 6)}…${address.slice(-4)}`;
  const taken = state.members.some(
    (m) => m.id !== address && nameKey(m.name) === nameKey(short),
  );
  return taken ? address : short;
}

// ── asking Renown ──────────────────────────────────────────────────────────

const PROFILES = `query($input: RenownUsersInput!) {
  renownUsers(input: $input) {
    documentId ethAddress displayName handle username avatar userImage
  }
}`;

/** Where to ask: Renown, and the Switchboard that holds its read model. */
export class RenownSource {
  private found: { at: number; endpoint: string } | null = null;

  constructor(
    readonly base: string,
    readonly timeoutMs = TIMEOUT_MS,
  ) {}

  /** The GraphQL address of Renown's Switchboard, as Renown itself names it. */
  async endpoint(signal: AbortSignal): Promise<string> {
    if (this.found && Date.now() - this.found.at < 600_000) {
      return this.found.endpoint;
    }
    const said = (await json(`${this.base}/api/switchboard`, { signal })) as {
      endpoint?: unknown;
    };
    if (typeof said.endpoint !== "string") {
      throw new Error("Renown names no Switchboard.");
    }
    const endpoint = new URL(said.endpoint).href;
    this.found = { at: Date.now(), endpoint };
    return endpoint;
  }
}

async function json(url: string, init: RequestInit): Promise<unknown> {
  const response = await fetch(url, init);
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Renown answered ${response.status}.`);
  }
  return response.json();
}

const post = (url: string, body: unknown, signal: AbortSignal) =>
  json(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });

/** An uploaded picture is on Renown's media route; else the address they gave. */
function pictureOf(profile: RawProfile, switchboard?: string): string | null {
  const upload = /^attachment:\/\/v1:([0-9a-f]{12})/.exec(profile.avatar ?? "");
  if (upload && profile.documentId && switchboard) {
    return `${switchboard}/api/@powerhousedao/renown-package/media/${encodeURIComponent(profile.documentId)}/avatar?v=${upload[1]}`;
  }
  const url = profile.userImage?.trim() ?? "";
  return /^https:\/\//i.test(url) && url.length <= 2048 ? url : null;
}

/**
 * The profiles of these addresses (in lower case). Someone without one is in
 * the answer with nulls. Fails when Renown can't be asked, which says
 * nothing about anyone.
 */
export async function readProfiles(
  addresses: string[],
  source: RenownSource,
): Promise<Map<string, RenownAnswer>> {
  const signal = AbortSignal.timeout(source.timeoutMs);
  const answers = new Map<string, RenownAnswer>();
  try {
    const endpoint = (await source.endpoint(signal)).replace(/\/+$/, "");
    const base = endpoint.replace(/\/graphql(?:\/.*)?$/, "");
    const said = (await post(
      `${base}/graphql/renown-read-model`,
      {
        query: PROFILES,
        variables: { input: { ethAddresses: addresses } },
      },
      signal,
    )) as { data?: { renownUsers?: RawProfile[] } | null };
    const users = said.data?.renownUsers;
    if (!Array.isArray(users)) throw new Error("Renown gave no profiles.");
    for (const address of addresses) {
      const user = users.find((u) => u.ethAddress?.toLowerCase() === address);
      answers.set(address, {
        name: user ? chosenName(user) : null,
        picture: user ? pictureOf(user, base) : null,
      });
    }
    return answers;
  } catch (error) {
    if (signal.aborted) throw error;
  }
  // A Renown without that read model: its older call, which knows less.
  await Promise.all(
    addresses.slice(0, MAX_SINGLE).map(async (address) => {
      const { profile } = (await post(
        `${source.base}/api/profile`,
        { ethAddress: address },
        signal,
      )) as { profile?: RawProfile | null };
      answers.set(address, {
        name: profile ? chosenName(profile) : null,
        picture: profile ? pictureOf(profile) : null,
      });
    }),
  );
  return answers;
}
