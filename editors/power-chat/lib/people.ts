import { peopleAmong } from "./bot-faces.js";
import type { DriveAccess } from "./api.js";
import {
  type AccessLevel,
  can,
  type Member,
  type ServerState,
  shortId,
} from "./server.js";

/** Someone in the chat, someone who may open its drive, or both. */
export type Person = {
  id: string;
  /** Null for someone who hasn't joined the chat. */
  name: string | null;
  member: Member | null;
  you: boolean;
  /** Without a wallet address, so without access of their own. */
  guest: boolean;
  owner: boolean;
  /** What they may do with the drive, where the list is known and has them. */
  level: AccessLevel | null;
  given: { by: string; at: string } | null;
  lock: "OWNER" | "OWN" | "LAST_MANAGER" | null;
};

const ADDRESS = /^0x[0-9a-f]{40}$/;
const RANK: Record<AccessLevel, number> = { ADMIN: 1, WRITE: 2, READ: 3 };

/**
 * The members and the drive's list as one, owner and managers first. Without
 * the list (`access` null) the members alone, administrators first.
 */
export function peopleOf(
  state: ServerState,
  access: DriveAccess | null,
  meId: string,
): Person[] {
  const me = meId.toLowerCase();
  // Bots have a page of their own.
  const members = new Map(
    peopleAmong(state.members).map((m) => [m.id.toLowerCase(), m]),
  );
  const entries = new Map(
    access?.entries.map((e) => [e.userAddress.toLowerCase(), e]),
  );
  const owner = access?.owner?.toLowerCase() ?? null;
  const managers = new Set(
    [...entries].filter(([, e]) => e.permission === "ADMIN").map(([id]) => id),
  );
  if (owner) managers.add(owner);
  const giver = (address: string) => {
    const id = address.toLowerCase();
    if (id === me) return "you";
    if (!ADDRESS.test(id)) return "Switchboard";
    return members.get(id)?.name ?? shortId(id);
  };
  const ids = new Set([...members.keys(), ...entries.keys()]);
  if (owner) ids.add(owner);
  return [...ids]
    .map((id): Person => {
      const member = members.get(id) ?? null;
      const entry = entries.get(id);
      const lock = !access
        ? null
        : id === owner
          ? "OWNER"
          : !entry
            ? null
            : id === me
              ? "OWN"
              : managers.has(id) && managers.size === 1
                ? "LAST_MANAGER"
                : null;
      return {
        id,
        name: member?.name ?? null,
        member,
        you: id === me,
        guest: !ADDRESS.test(id),
        owner: id === owner,
        level: entry?.permission ?? null,
        given: entry
          ? { by: giver(entry.grantedBy), at: entry.createdAt }
          : null,
        lock,
      };
    })
    .sort(
      (a, b) =>
        order(state, access, a) - order(state, access, b) ||
        (a.name ?? "\uffff").localeCompare(b.name ?? "\uffff") ||
        a.id.localeCompare(b.id),
    );
}

function order(
  state: ServerState,
  access: DriveAccess | null,
  person: Person,
): number {
  if (!access) return can(state, person.id, "ADMINISTRATOR") ? 0 : 1;
  if (person.owner) return 0;
  return person.level ? RANK[person.level] : 4;
}

/**
 * Members who aren't let into the drive, so can't open the chat. Reading is
 * enough to chat: the API writes every message, by the chat's own roles.
 */
export function shutOut(
  people: readonly Person[],
  access: DriveAccess | null,
): Person[] {
  if (!access?.protected) return [];
  return people.filter(
    (p) => p.member && !p.guest && !p.owner && !p.level && !p.you,
  );
}

/** A typed address of someone new to the drive's list, or what is wrong. */
export function newAddress(
  typed: string,
  people: readonly Person[],
): { address: string } | { problem: string } {
  const address = typed.trim().toLowerCase();
  if (!address) return { problem: "Enter a wallet address." };
  if (!ADDRESS.test(address)) {
    return {
      problem: "That's not a wallet address: 0x and 40 letters or digits.",
    };
  }
  const known = people.find((p) => p.id === address);
  // It would change their access, past the list's locks.
  if (known && (known.level || known.owner)) {
    return {
      problem: `${known.name ?? shortId(address)} already has access. Change it in the list.`,
    };
  }
  return { address };
}

export function searchPeople(
  people: readonly Person[],
  query: string,
): Person[] {
  const wanted = query.trim().toLowerCase();
  return people.filter(
    (p) =>
      (p.name ?? "").toLowerCase().includes(wanted) || p.id.includes(wanted),
  );
}
