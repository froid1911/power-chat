/**
 * Bans as the app sees them: what one does, in the words of the dialog and
 * the list of bans, and the moment when the person looking is refused.
 */
import type { AccessLevel, Moderation } from "./api.js";

/** What banning someone would do; the API says it before it is done. */
export type BanEffect = {
  drive: "TAKEN" | "NONE" | "STAYS_OWNER" | "STAYS_SWITCHBOARD" | "NO_LISTS";
  /** What they may do with the drive now. */
  level: AccessLevel | null;
  /** Why the person looking can't ban them. */
  refused: string | null;
  /** Anyone can open the drive, signed in or not. */
  driveOpen: boolean;
  /** They aren't signed in with Renown. */
  guest: boolean;
  guestsAllowed: boolean;
  checksIdentity: boolean;
  /** Other chats on this Switchboard that have them, as far as the person looking has been there. */
  otherChats: number;
};

const DO: Record<AccessLevel, string> = {
  READ: "read",
  WRITE: "edit",
  ADMIN: "manage",
};
const NO_DOCUMENTS = "what is stored in this chat's drive";

/** Whether someone banned could be back as a guest, which keeping guests out prevents. */
export const backAsGuest = (effect: BanEffect): boolean =>
  effect.checksIdentity &&
  effect.guestsAllowed &&
  (effect.guest || effect.driveOpen);

/** What a ban does, a line for each thing; `effect` is null on a Switchboard from before 1.17.0. */
export function banLines(name: string, effect: BanEffect | null): string[] {
  if (!effect) {
    return [
      `${name} can't read or write in this chat any more. Their messages stay.`,
      "This Switchboard has an older Power Chat: their direct messages and their access to the drive stay.",
    ];
  }
  const lines = [
    effect.guest
      ? `${name} is out at once, in every window of their browser.`
      : `${name} is out at once, in every window and on every device. Signing in again doesn't change that.`,
    effect.otherChats > 0
      ? `They can't use this chat at all, nor direct messages and groups with people who have been in it, unless they were together in another chat before. ${
          effect.otherChats === 1
            ? "They stay in another chat"
            : `They stay in ${effect.otherChats} other chats`
        } on this Switchboard.`
      : "No channels, no direct messages, no groups and no calls with anyone here, no notifications. A call they are in with them ends.",
  ];
  const stored = storedLine(effect);
  if (stored) lines.push(stored);
  if (backAsGuest(effect)) {
    lines.push(
      effect.guest
        ? "They are a guest: with a new browser they can come back as someone else, unless guests are kept out."
        : "This chat takes guests: they can come back as one, unless guests are kept out.",
    );
  }
  lines.push(
    "Their messages stay. Lifting the ban, under Security, gives them everything back.",
  );
  return lines;
}

function storedLine({ drive, level, driveOpen, ...effect }: BanEffect) {
  if (drive === "STAYS_SWITCHBOARD") {
    return `They run this Switchboard: Power Chat refuses them all the same, but they can still read ${NO_DOCUMENTS} by other ways. Only whoever sets up the Switchboard can change that.`;
  }
  if (drive === "STAYS_OWNER") {
    return `They own this chat's drive, which a ban can't change: Power Chat refuses them all the same, but they can still read ${NO_DOCUMENTS} by other ways.`;
  }
  if (drive === "NO_LISTS" && !effect.checksIdentity) {
    return "This Switchboard doesn't check who people are: they can come back under another name.";
  }
  if (driveOpen) {
    return `Anyone can open this chat's drive, so they can too, and read ${NO_DOCUMENTS} by other ways.`;
  }
  return drive === "TAKEN" && level
    ? `Their access to the whole drive goes as well (they can ${DO[level]} it), for every app on it.`
    : null;
}

export type ListedBan = Moderation["bans"][number];

/** Whether bans close everything and can be undone; before 1.17.0 one closed the chat alone. */
export const closesAll = (bans: readonly ListedBan[]): boolean =>
  bans.some((ban) => ban.givesBack !== undefined);

/** `open` offers to take the access to the drive away; `warns` alone can't be helped here. */
export type BanNote = { text: string; open: boolean; warns?: true };

/** What the list says about a ban and the drive. */
export function banNotes(ban: ListedBan): BanNote[] {
  const notes: BanNote[] = [];
  if (ban.driveAccess) {
    notes.push({
      text: `Can still ${DO[ban.driveAccess]} the chat's drive, past Power Chat.`,
      open: true,
    });
  }
  if (ban.otherWay) {
    notes.push({
      text: "Can still open this chat's document, past Power Chat, though its drive is closed to them: it was shared with them, or linked to another drive. Whoever runs this Switchboard can undo that.",
      open: false,
      warns: true,
    });
  }
  if (ban.driveStays) {
    notes.push({
      text:
        ban.driveStays === "STAYS_OWNER"
          ? "Owns the chat's drive, so can still read what is stored in it."
          : "Runs this Switchboard, so can still read what is stored on it.",
      open: false,
    });
  }
  if (ban.givesBack && !ban.driveAccess) {
    notes.push({
      text: `Unbanning gives back their access to the drive (can ${DO[ban.givesBack]}).`,
      open: false,
    });
  }
  return notes;
}

/** What a ban just made didn't close, for whoever made it. */
export const leftOpen = (ban: ListedBan | undefined): BanNote[] =>
  ban ? banNotes(ban).filter((note) => note.open || note.warns) : [];

// ── being banned oneself ──────────────────────────────────────────────────

/** Whether a request was refused because the person looking is banned. */
export const isBanned = (error: unknown): boolean =>
  (error as { code?: unknown } | null)?.code === "BANNED";

export const BANNED_TITLE = "You're banned from this chat";
export const BANNED_TEXT =
  "Someone who manages it banned you. You can't use it on any device, you get no notifications from it, and signing in again doesn't change that. Your messages stay. Only the people who manage the chat can let you in again; then everything is back as it was.";

const listeners = new Set<(serverId: string) => void>();
/**
 * Every request of the page, and its live lines, say here when a chat
 * refuses the person looking as banned. So the chat closes with the first
 * refusal, whatever was asked for.
 */
export const refusals = {
  subscribe: (listener: (serverId: string) => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  tell: (code: string | undefined, about: Record<string, unknown>): void => {
    const { serverId } = about;
    // Without a chat it is about Power Chat as a whole; each chat says so itself.
    if (code !== "BANNED" || typeof serverId !== "string") return;
    for (const listener of listeners) listener(serverId);
  },
};
