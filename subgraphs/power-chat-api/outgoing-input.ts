/** Checks what an administrator sets for a webhook that goes out. */
import { nameKey } from "../../document-models/chat-server/v2/names.js";
import { meansAll, meansThem } from "../../editors/power-chat/lib/mentions.js";
import { line, refused } from "./bots/input.js";
import type { Named } from "./bots/text.js";
import type { OutgoingVia, Who } from "./outgoing-store.js";
import {
  isMember,
  type ServerState,
  visibleChannelIds,
} from "./permissions.js";
import { checkReach, hostAndPort, NotAllowed } from "./public-fetch.js";
import { channelFor } from "./webhook-input.js";

export type OutgoingInput = {
  name?: string | null;
  word?: string | null;
  color?: string | null;
  picture?: string | null;
  channelIds?: readonly string[] | null;
  privateIds?: readonly string[] | null;
  address?: string | null;
  secret?: string | null;
  who?: Who | null;
  people?: readonly string[] | null;
  answers?: boolean | null;
  paused?: boolean | null;
  purpose?: string | null;
  via?: OutgoingVia | null;
  scopes?: readonly string[] | null;
};

const MAX_ADDRESS = 2000;
const MAX_PURPOSE = 80;
const MAX_PEOPLE = 500;
const PERSON = /^0x[0-9a-f]{40}$/;

/** The word messages start with, as it is stored. */
export function checkedWord(
  given: string,
  people: readonly Named[],
  roles: ServerState["roles"],
): string {
  const word = given.trim().replace(/^@/, "").toLowerCase();
  if (!/^[a-z0-9-]{2,24}$/.test(word)) {
    throw refused(
      "The word has 2 to 24 letters from a to z, digits or hyphens, such as fleet.",
      "INVALID_WORD",
    );
  }
  const taken = (why: string) =>
    refused(`${why} Pick another word.`, "WORD_TAKEN");
  if (meansAll(word)) throw taken(`@${word} is for everyone in the chat.`);
  const key = nameKey(word);
  const person = people.find(
    ({ name, former }) =>
      nameKey(name) === key || meansThem(word, { name, former }),
  );
  if (person) throw taken(`@${word} already means ${person.name} here.`);
  if (roles.some(({ name }) => nameKey(name.replace(/^@/, "")) === key)) {
    throw taken(`A role of this chat is called ${word}.`);
  }
  return word;
}

/** Text or announcement channels that the owner can open. */
export function checkedChannels(
  given: readonly string[],
  state: ServerState,
  owner: string,
): string[] {
  const open = visibleChannelIds(state, owner);
  const ids = [...new Set(given)];
  if (
    ids.length === 0 ||
    ids.some((id) => !channelFor(state, id) || !open.has(id))
  ) {
    throw refused(
      "Choose one or more text or announcement channels of this chat.",
      "INVALID_CHANNEL",
    );
  }
  return ids;
}

/** Members who signed in. Those who were picked before may have left since. */
export function checkedPeople(
  given: readonly string[],
  state: ServerState,
  before: readonly string[],
): string[] {
  const ids = [...new Set(given.map((id) => id.trim().toLowerCase()))];
  if (ids.length > MAX_PEOPLE) {
    throw refused(`Pick at most ${MAX_PEOPLE} people.`, "INVALID_PEOPLE");
  }
  const isFine = (id: string) =>
    PERSON.test(id) && (isMember(state, id) || before.includes(id));
  if (!ids.every(isFine)) {
    throw refused(
      "Only members of this chat who signed in can be picked.",
      "INVALID_PEOPLE",
    );
  }
  return ids;
}

/** What it is for, in one line, as long as an AI bot's. An empty one is none. */
export function checkedPurpose(given: string): string | null {
  const purpose = line(given);
  if (purpose.length > MAX_PURPOSE) {
    throw refused(
      `Say in at most ${MAX_PURPOSE} characters what it is for.`,
      "INVALID_PURPOSE",
    );
  }
  return purpose || null;
}

/** An empty one is none. */
export function checkedSecret(given: string): string | null {
  if (given === "") return null;
  if (given.length < 8 || given.length > 256) {
    throw refused("The secret needs 8 to 256 characters.", "INVALID_SECRET");
  }
  return given;
}

/** An address that may be sent to. What is refused is never repeated. */
export async function checkedAddress(
  given: string,
  named: ReadonlySet<string>,
  find?: Parameters<typeof checkReach>[2],
): Promise<{ address: string; host: string }> {
  const bad = (message: string) => refused(message, "INVALID_ADDRESS");
  const text = given.trim();
  if (!text || text.length > MAX_ADDRESS || !URL.canParse(text)) {
    throw bad(
      "Paste the whole address of the service, with https:// in front.",
    );
  }
  const url = new URL(text);
  url.hash = "";
  try {
    await checkReach(url, named, find);
  } catch (error) {
    throw bad(
      error instanceof NotAllowed
        ? "This address can't be used. It has to begin with https://, be public, have no password in it, and no unusual port below 1024. Whoever runs this server can allow a service in its own network with POWER_CHAT_WEBHOOK_HOSTS."
        : "This address can't be found. Check it for typing mistakes.",
    );
  }
  return { address: url.href, host: url.host };
}

/**
 * The hosts that whoever runs the server lets webhooks reach although they
 * are private: `localhost:3773,box.lan:3773`. `left` are those without a port.
 */
export function namedHosts(setting: string | undefined): {
  named: ReadonlySet<string>;
  left: string[];
} {
  const named = new Set<string>();
  const left: string[] = [];
  for (const entry of (setting ?? "").split(",").map((one) => one.trim())) {
    if (!entry) continue;
    const isHost = /^[^/@?#\s]+:\d{1,5}$/.test(entry);
    if (isHost && URL.canParse(`http://${entry}`)) {
      named.add(hostAndPort(new URL(`http://${entry}`)));
    } else left.push(entry);
  }
  return { named, left };
}
