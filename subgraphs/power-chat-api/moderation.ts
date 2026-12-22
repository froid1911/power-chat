/**
 * Who is kept out of a chat server: people who are banned, and guests where
 * a server doesn't want any. Kept in the API's own tables, not in the Chat
 * Server document, which everyone in the drive can read.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import {
  can,
  permissionsOf,
  type Permission,
  type ServerState,
} from "./permissions.js";

export const MODERATION_NAMESPACE = "power-chat-moderation";

export interface ModerationDB {
  bans: {
    server_id: string;
    user_id: string;
    /** As they were called then: they are no member any more. */
    user_name: string;
    reason: string | null;
    banned_by: string;
    banned_at: string;
  };
  /** Only for servers that keep guests out. */
  members_only: { server_id: string };
}

export async function setUpModeration(
  db: IRelationalDb<ModerationDB>,
): Promise<void> {
  await db.schema
    .createTable("bans")
    .ifNotExists()
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("user_id", "varchar(255)", (col) => col.notNull())
    .addColumn("user_name", "varchar(255)", (col) => col.notNull())
    .addColumn("reason", "varchar(500)")
    .addColumn("banned_by", "varchar(255)", (col) => col.notNull())
    .addColumn("banned_at", "varchar(32)", (col) => col.notNull())
    .addPrimaryKeyConstraint("bans_pk", ["server_id", "user_id"])
    .execute();
  await db.schema
    .createTable("members_only")
    .ifNotExists()
    .addColumn("server_id", "varchar(255)", (col) => col.primaryKey())
    .execute();
}

export type Ban = {
  userId: string;
  userName: string;
  reason: string | null;
  bannedBy: string;
  bannedAt: string;
};

export async function bansOf(
  db: IRelationalDb<ModerationDB>,
  serverId: string,
): Promise<Ban[]> {
  const rows = await db
    .selectFrom("bans")
    .selectAll()
    .where("server_id", "=", serverId)
    .orderBy("banned_at", "desc")
    .execute();
  return rows.map((row) => ({
    userId: row.user_id,
    userName: row.user_name,
    reason: row.reason,
    bannedBy: row.banned_by,
    bannedAt: row.banned_at,
  }));
}

export async function addBan(
  db: IRelationalDb<ModerationDB>,
  serverId: string,
  ban: Ban,
): Promise<void> {
  const values = {
    user_name: ban.userName,
    reason: ban.reason,
    banned_by: ban.bannedBy,
    banned_at: ban.bannedAt,
  };
  await db
    .insertInto("bans")
    .values({ server_id: serverId, user_id: ban.userId, ...values })
    .onConflict((oc) =>
      oc.columns(["server_id", "user_id"]).doUpdateSet(values),
    )
    .execute();
}

export async function liftBan(
  db: IRelationalDb<ModerationDB>,
  serverId: string,
  userId: string,
): Promise<void> {
  await db
    .deleteFrom("bans")
    .where("server_id", "=", serverId)
    .where("user_id", "=", userId)
    .execute();
}

export async function guestsAllowed(
  db: IRelationalDb<ModerationDB>,
  serverId: string,
): Promise<boolean> {
  const row = await db
    .selectFrom("members_only")
    .select("server_id")
    .where("server_id", "=", serverId)
    .executeTakeFirst();
  return !row;
}

export async function allowGuests(
  db: IRelationalDb<ModerationDB>,
  serverId: string,
  allowed: boolean,
): Promise<void> {
  if (allowed) {
    await db
      .deleteFrom("members_only")
      .where("server_id", "=", serverId)
      .execute();
  } else {
    await db
      .insertInto("members_only")
      .values({ server_id: serverId })
      .onConflict((oc) => oc.column("server_id").doNothing())
      .execute();
  }
}

// ── at the door ───────────────────────────────────────────────────────────

export type DoorRules = { banned: ReadonlySet<string>; guests: boolean };
export type Refusal = "BANNED" | "MEMBERS_ONLY";

/**
 * Why someone isn't let in, or null. A guest is only as good as the id their
 * browser claims, so a ban holds for signed-in people; guests are kept out
 * for good by letting none in.
 */
export function refusalFor(
  rules: DoorRules,
  person: { address: string | undefined; claimed?: string },
  checksIdentity: boolean,
): Refusal | null {
  const address = person.address?.toLowerCase();
  if (address) return rules.banned.has(address) ? "BANNED" : null;
  if (person.claimed && rules.banned.has(person.claimed)) return "BANNED";
  return checksIdentity && !rules.guests ? "MEMBERS_ONLY" : null;
}

/** Keeps each server's rules for a moment: every request asks for them. */
export class Door {
  private readonly known = new Map<
    string,
    { at: number; rules: Promise<DoorRules> }
  >();
  constructor(
    private readonly load: (serverId: string) => Promise<DoorRules>,
    private readonly keepMs = 5000,
  ) {}

  rules(serverId: string, now = Date.now()): Promise<DoorRules> {
    const known = this.known.get(serverId);
    if (known && now - known.at < this.keepMs) return known.rules;
    const rules = this.load(serverId);
    this.known.set(serverId, { at: now, rules });
    // A failure isn't kept: the next request tries again.
    rules.catch(() => {
      if (this.known.get(serverId)?.rules === rules) {
        this.known.delete(serverId);
      }
    });
    return rules;
  }

  forget(serverId: string): void {
    this.known.delete(serverId);
  }
}

// ── acting on other members ───────────────────────────────────────────────

/** Whether `actor` holds everything `target` does: nobody acts on who is above them. */
export function outranks(
  state: ServerState,
  actor: string,
  target: string,
): boolean {
  return [...permissionsOf(state, target)].every((permission) =>
    can(state, actor, permission),
  );
}

type ManageAction = { type: string; input: Record<string, unknown> };

/** Whether anyone would still be an administrator after these actions. */
export function keepsAnAdmin(
  state: ServerState,
  actions: ManageAction[],
): boolean {
  const roles = new Map(
    state.roles.map((role) => [role.id, new Set<Permission>(role.permissions)]),
  );
  const members = new Map(
    state.members.map((member) => [member.id, new Set(member.roleIds)]),
  );
  const admins = () =>
    [...members.values()].some((held) =>
      ["everyone", ...held].some((id) => roles.get(id)?.has("ADMINISTRATOR")),
    );
  // A server without one, as some old ones are, can't lose its last.
  if (!admins()) return true;
  for (const { type, input } of actions) {
    const id = String(input.id);
    if (type === "REMOVE_MEMBER") members.delete(id);
    if (type === "REMOVE_ROLE") roles.delete(id);
    if (type === "UNASSIGN_ROLE") {
      members.get(String(input.memberId))?.delete(String(input.roleId));
    }
    if (type === "ASSIGN_ROLE") {
      members.get(String(input.memberId))?.add(String(input.roleId));
    }
    if (type === "UPDATE_ROLE" && Array.isArray(input.permissions)) {
      roles.set(id, new Set(input.permissions as Permission[]));
    }
  }
  return admins();
}
