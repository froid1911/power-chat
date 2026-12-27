/**
 * A ban and the chat's drive. Whoever is banned loses their access to the
 * drive with it, so that Connect and the documents Switchboard stores are
 * closed to them as well; the ban remembers the level, and lifting it gives
 * it back. Two kinds of people can't be kept from stored documents here:
 * the drive's owner, and whoever runs the Switchboard (`ADMINS`).
 */

import { RENOWN_ADDRESS } from "./access/addresses.js";

export type DriveLevel = "READ" | "WRITE" | "ADMIN";

/** What the drive's own list says about one person. */
export type DriveStanding = {
  /** Their grant, or null without one. */
  level: DriveLevel | null;
  owner: boolean;
  /** One of the Switchboard's `ADMINS`, who pass every check. */
  runsSwitchboard: boolean;
  /** Whether anyone may open and change the drive, on its list or not. */
  open: boolean;
};

/** The part of Switchboard's permission service that a ban uses. */
export type Grants = {
  getUserPermission(
    documentId: string,
    userAddress: string,
  ): Promise<DriveLevel | null>;
  getDocumentOwner(documentId: string): Promise<string | null>;
  isDocumentProtected(documentId: string): Promise<boolean>;
  grantPermission(
    documentId: string,
    userAddress: string,
    permission: DriveLevel,
    grantedBy: string,
  ): Promise<unknown>;
  revokePermission(documentId: string, userAddress: string): Promise<void>;
};

/** Where someone stands on a drive. A guest holds nothing: grants go to wallets. */
export async function standingOn(
  grants: Grants,
  admins: readonly string[],
  driveId: string,
  person: string,
): Promise<DriveStanding> {
  const open = !(await grants.isDocumentProtected(driveId));
  if (!RENOWN_ADDRESS.test(person)) {
    return { level: null, owner: false, runsSwitchboard: false, open };
  }
  const address = person.toLowerCase();
  const [level, owner] = await Promise.all([
    grants.getUserPermission(driveId, address),
    grants.getDocumentOwner(driveId),
  ]);
  return {
    level,
    owner: owner?.toLowerCase() === address,
    runsSwitchboard: admins.some((admin) => admin.toLowerCase() === address),
    open,
  };
}

const RANK: Record<DriveLevel, number> = { READ: 1, WRITE: 2, ADMIN: 3 };
const VERB = { READ: "open", WRITE: "edit", ADMIN: "manage" } as const;

/** How far someone administers a drive: nothing, a grant, owning it, running it all. */
export function rankOn(standing: DriveStanding): number {
  if (standing.runsSwitchboard) return 5;
  if (standing.owner) return 4;
  // What an open drive lets everyone do is nobody's advantage.
  const all = standing.open ? RANK.WRITE : 0;
  return Math.max(all, standing.level ? RANK[standing.level] : 0);
}

/** What a ban does to someone's access to the drive. */
export type DriveEffect =
  /** Their grant goes, and comes back when the ban is lifted. */
  | "TAKEN"
  /** They have none: nothing changes. */
  | "NONE"
  /** They own the drive, which a ban can't change. */
  | "STAYS_OWNER"
  /** They run the Switchboard and read everything on it. */
  | "STAYS_SWITCHBOARD"
  /** This Switchboard keeps no access lists. */
  | "NO_LISTS";

export function effectOn(target: DriveStanding): DriveEffect {
  if (target.runsSwitchboard) return "STAYS_SWITCHBOARD";
  if (target.owner) return "STAYS_OWNER";
  return target.level ? "TAKEN" : "NONE";
}

/**
 * Why someone can't ban a person, or lift their ban, by the drive: nobody
 * takes away, or hands back, more access than they have themselves. Null
 * when they may.
 */
export function driveRefusal(
  actor: DriveStanding,
  target: DriveStanding,
  name: string,
  to: "ban" | "unban" = "ban",
): string | null {
  if (rankOn(actor) >= rankOn(target)) return null;
  const before = to === "unban";
  const does = (what: string) =>
    before
      ? `could ${what} this chat's drive before the ban`
      : `can ${what} this chat's drive`;
  const why = target.runsSwitchboard
    ? `${name} runs this Switchboard`
    : target.owner
      ? `${name} owns this chat's drive`
      : `${name} ${does(target.level ? VERB[target.level] : "open")} and you can't`;
  return before
    ? `${why}, so you can't give their access back. Ask someone who manages the drive to lift the ban.`
    : `${why}, so you can't take their access away. Ask someone who manages the drive to ban them.`;
}
