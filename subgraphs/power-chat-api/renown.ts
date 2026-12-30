/**
 * Names from Renown, for people who are signed in with it. The server asks
 * Renown itself: what a browser says about a signed-in person's name counts
 * for nothing.
 */
import {
  caselessKey,
  nameKey,
  RESERVED_NAME_KEYS,
} from "../../document-models/chat-server/v2/names.js";

/**
 * The names someone can have at Renown, in the order its own pages use: the
 * display name they wrote, their handle, and their username, which is their
 * ENS name if they have one.
 */
export const NAME_KINDS = ["DISPLAY_NAME", "HANDLE", "USERNAME"] as const;
export type NameKind = (typeof NAME_KINDS)[number];

/** A real name, never an address. */
export type RenownName = { kind: NameKind; name: string };

/** What Renown says about one address: its names, none if it is unknown. */
export type RenownAnswer = readonly RenownName[];

/** One profile, as Renown's read model or its profile call gives it. */
type RawProfile = {
  ethAddress?: string | null;
  displayName?: string | null;
  handle?: string | null;
  username?: string | null;
};

/** As @renown/sdk's DEFAULT_RENOWN_URL, which Switchboard falls back to too. */
const DEFAULT_RENOWN_URL = "https://www.renown.id";
const TIMEOUT_MS = 5_000;
const MAX_NAME = 64;
/** At most this many people in one question. */
export const BATCH = 100;
/**
 * Renown's profile call answers for one person, so only the first few are
 * asked for. The others are missing from the answer, and so is one it fails for.
 */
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
const MARKS = /(?:\s*\((?:[0-9a-f]{2}){2,20}\))+$/i;

/** Whether a name has nothing in it that people can see. */
export const isInvisible = (name: string): boolean =>
  /^[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\s\u2800]*$/u.test(name);

function tidy(raw: string | null | undefined): string | null {
  const name = (raw ?? "")
    .replace(/\s+/g, " ")
    // Invisible letters, and those that turn the direction of the text.
    .replace(/\p{C}/gu, "")
    .trim()
    .replace(MARK, "")
    .slice(0, MAX_NAME)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trim()
    // Again: the cut, or the mark before it, may have left one at the end.
    .replace(MARKS, "");
  if (isInvisible(name) || ADDRESS_LIKE.test(name)) return null;
  return RESERVED_NAME_KEYS.has(nameKey(name)) ? null : name;
}

/** A person's real names at Renown, each once. */
export function realNames(profile: RawProfile): RenownName[] {
  const names: RenownName[] = [];
  const add = (kind: NameKind, raw: string | null | undefined) => {
    const name = tidy(raw);
    if (name && !names.some((n) => n.name === name)) names.push({ kind, name });
  };
  add("DISPLAY_NAME", profile.displayName);
  add("HANDLE", profile.handle);
  add("USERNAME", profile.username);
  return names;
}

/** The name someone goes by: of the kind they chose, or else the first. */
export function chosenName(
  names: readonly RenownName[],
  chosen: string | null,
): string | null {
  return (names.find((n) => n.kind === chosen) ?? names.at(0))?.name ?? null;
}

type Named = { id: string; name: string };
type Names = { members: ReadonlyArray<Named> };

/** Whose the names of a server are. Those that look alike count as one. */
export class TakenNames {
  private readonly owners = new Map<string, Set<string>>();
  private readonly caseless = new Map<string, Set<string>>();

  constructor(people: Iterable<Named>) {
    for (const person of people) this.add(person);
  }

  add({ id, name }: Named): void {
    for (const [all, key] of [
      [this.owners, nameKey(name)],
      [this.caseless, caselessKey(name)],
    ] as const) {
      const owners = all.get(key);
      if (owners) owners.add(id);
      else all.set(key, new Set([id]));
    }
  }

  /**
   * Whether it is someone else's than `id`'s. Whoever has it already, as
   * `own`, keeps it from one who differs by case alone.
   */
  has(name: string, id: string, own?: string): boolean {
    const isOthers = (owners?: Set<string>) =>
      !!owners && (owners.size > 1 || !owners.has(id));
    return (
      isOthers(this.owners.get(nameKey(name))) ||
      (name !== own && isOthers(this.caseless.get(caselessKey(name))))
    );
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
    state.members.find(({ id }) => id === address)?.name,
  );
}

/** {@link shownName}, for many people of one server. */
export function freeName(
  taken: TakenNames,
  address: string,
  name: string,
  /** What they are called now. */
  own?: string,
): string {
  if (!taken.has(name, address, own)) return name;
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
  renownUsers(input: $input) { ethAddress displayName handle username }
}`;

/** Renown is there, but it is one that doesn't know this question. */
class NotKnownThere extends Error {}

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
      throw new NotKnownThere("Renown names no Switchboard.");
    }
    const endpoint = new URL(said.endpoint).href;
    this.found = { at: Date.now(), endpoint };
    return endpoint;
  }
}

async function json(url: string, init: RequestInit): Promise<unknown> {
  const response = await fetch(url, init);
  if (response.ok) return response.json();
  await response.body?.cancel();
  const message = `Renown answered ${response.status}.`;
  throw response.status === 400 || response.status === 404
    ? new NotKnownThere(message)
    : new Error(message);
}

const post = (url: string, body: unknown, signal: AbortSignal) =>
  json(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });

/**
 * The names of these addresses (in lower case). Someone who was asked for and
 * has none is in the answer too. Fails when Renown can't be asked, which says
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
      answers.set(address, user ? realNames(user) : []);
    }
    return answers;
  } catch (error) {
    if (!(error instanceof NotKnownThere)) throw error;
  }
  // A Renown without that read model: its older call. That knows usernames
  // only, so it is no help when the other one just fails for a moment.
  const asked = addresses.slice(0, MAX_SINGLE).map(async (address) => {
    const { profile } = (await post(
      `${source.base}/api/profile`,
      { ethAddress: address },
      signal,
    )) as { profile?: RawProfile | null };
    answers.set(address, profile ? realNames(profile) : []);
  });
  await Promise.allSettled(asked);
  // One that always fails must not cost the others their names.
  if (answers.size === 0) await Promise.all(asked);
  return answers;
}
