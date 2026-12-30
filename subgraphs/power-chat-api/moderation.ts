/**
 * Who is kept out of a chat server: people who are banned, and guests where
 * a server doesn't want any. Kept in the API's own tables, not in the Chat
 * Server document, which everyone in the drive can read.
 */
import {
  type IRelationalDb,
  namespaceSchemaOf,
} from "@powerhousedao/shared/processors";
import { sql } from "kysely";
import { RENOWN_ADDRESS } from "./access/addresses.js";
import { isBotMember } from "./bots/author.js";
import type { DriveLevel } from "./drive-access.js";
import { LastKnown } from "./last-known.js";
import { can, permissionsOf, type ServerState } from "./permissions.js";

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
    /** The access to the chat's drive that the ban took, to give it back. */
    drive_level: string | null;
    /**
     * Who they were in the chat, as JSON: see {@link KeptMember}. "null" for
     * someone who was no member; nothing in a ban from before 1.17.0.
     */
    member: string | null;
  };
  /** Only for servers that keep guests out. */
  members_only: { server_id: string };
  /**
   * Channels whose access is being changed, or couldn't all be brought in line
   * with it yet: see access/channel-grants.ts. A row lasts a moment.
   */
  grants_due: { server_id: string; channel_id: string };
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
  // Since 1.17.0. A raw statement isn't namespaced for us: name the schema.
  const schema = namespaceSchemaOf(db);
  const bans = schema ? sql.id(schema, "bans") : sql.id("bans");
  await sql`alter table ${bans}
    add column if not exists drive_level varchar(16),
    add column if not exists member text`.execute(db);
  await db.schema
    .createTable("members_only")
    .ifNotExists()
    .addColumn("server_id", "varchar(255)", (col) => col.primaryKey())
    .execute();
  await db.schema
    .createTable("grants_due")
    .ifNotExists()
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addPrimaryKeyConstraint("grants_due_pk", ["server_id", "channel_id"])
    .execute();
}

/** Writes down whose grants are about to be out of line, in case of a restart. */
export async function noteGrantsDue(
  db: IRelationalDb<ModerationDB>,
  channels: Array<{ serverId: string; channelId: string }>,
): Promise<void> {
  const rows = channels.map(({ serverId, channelId }) => ({
    server_id: serverId,
    channel_id: channelId,
  }));
  if (rows.length === 0) return;
  await db
    .insertInto("grants_due")
    .values(rows)
    .onConflict((oc) => oc.columns(["server_id", "channel_id"]).doNothing())
    .execute();
}

/** The channel's grants are in line. */
export async function endGrantsDue(
  db: IRelationalDb<ModerationDB>,
  serverId: string,
  channelId: string,
): Promise<void> {
  await db
    .deleteFrom("grants_due")
    .where("server_id", "=", serverId)
    .where("channel_id", "=", channelId)
    .execute();
}

/** What was left when the Switchboard stopped. */
export async function grantsDue(
  db: IRelationalDb<ModerationDB>,
): Promise<Array<{ serverId: string; channelId: string }>> {
  const rows = await db.selectFrom("grants_due").selectAll().execute();
  return rows.map((row) => ({
    serverId: row.server_id,
    channelId: row.channel_id,
  }));
}

/** What a member had in the chat, so that lifting a ban gives it back. */
export type KeptMember = {
  name: string;
  avatarColor: string | null;
  joinedAt: string;
  roleIds: string[];
  /** Their place on the lists of private channels. */
  access: Array<{ channelId: string; level: string }>;
};

export type Ban = {
  userId: string;
  userName: string;
  reason: string | null;
  bannedBy: string;
  bannedAt: string;
  /** Null when the ban took none, as every ban before 1.17.0. */
  driveLevel: DriveLevel | null;
  member: KeptMember | null;
  /** From before 1.17.0, when a ban kept nothing of what it took. */
  old?: boolean;
};

/** What a ban remembers of a member, read from the server as it is. */
export function keptOf(state: ServerState, userId: string): KeptMember | null {
  const member = state.members.find((m) => m.id === userId);
  if (!member) return null;
  return {
    name: member.name,
    avatarColor: member.avatarColor ?? null,
    joinedAt: member.joinedAt,
    roleIds: [...member.roleIds],
    access: state.channels.flatMap((channel) =>
      (channel.access ?? [])
        .filter((entry) => entry.memberId === userId)
        .map((entry) => ({ channelId: channel.id, level: entry.level })),
    ),
  };
}

function keptFrom(text: string | null): KeptMember | null {
  if (!text) return null;
  try {
    return JSON.parse(text) as KeptMember;
  } catch {
    return null;
  }
}

const LEVELS: readonly string[] = ["READ", "WRITE", "ADMIN"];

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
    driveLevel: LEVELS.includes(row.drive_level ?? "")
      ? (row.drive_level as DriveLevel)
      : null,
    member: keptFrom(row.member),
    old: row.member === null,
  }));
}

/** Every ban on this Switchboard: who, in which chat and since when. */
export async function everyBan(
  db: IRelationalDb<ModerationDB>,
): Promise<
  Array<{ serverId: string; userId: string; at: string; old: boolean }>
> {
  const rows = await db
    .selectFrom("bans")
    .select([
      "server_id",
      "user_id",
      "banned_at",
      (eb) => eb("member", "is", null).as("old"),
    ])
    .execute();
  return rows.map((row) => ({
    serverId: row.server_id,
    userId: row.user_id,
    at: row.banned_at,
    old: Boolean(row.old),
  }));
}

/** Notes which access to the drive a ban took away. */
export async function noteDriveLevel(
  db: IRelationalDb<ModerationDB>,
  serverId: string,
  userId: string,
  level: DriveLevel,
): Promise<void> {
  await db
    .updateTable("bans")
    .set({ drive_level: level })
    .where("server_id", "=", serverId)
    .where("user_id", "=", userId)
    .execute();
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
    drive_level: ban.driveLevel,
    member: ban.old && !ban.member ? null : JSON.stringify(ban.member),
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
  const claimed = person.claimed;
  if (
    claimed &&
    (rules.banned.has(claimed) || rules.banned.has(claimed.toLowerCase()))
  ) {
    return "BANNED";
  }
  return checksIdentity && !rules.guests ? "MEMBERS_ONLY" : null;
}

/** Keeps each server's rules for a moment: every request asks for them. */
export class Door {
  private readonly known = new Map<string, LastKnown<DoorRules>>();
  constructor(
    private readonly load: (serverId: string) => Promise<DoorRules>,
    private readonly keepMs = 5000,
  ) {}

  rules(serverId: string, now = Date.now()): Promise<DoorRules> {
    let known = this.known.get(serverId);
    if (!known) {
      known = new LastKnown(() => this.load(serverId), this.keepMs);
      this.known.set(serverId, known);
    }
    return known.get(now);
  }

  forget(serverId: string): void {
    this.known.get(serverId)?.forget();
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

/** The people who may do everything. A bot can't manage, whatever @everyone may do. */
export function administrators(state: ServerState): string[] {
  return state.members
    .filter(
      ({ id }) =>
        !isBotMember(id) && permissionsOf(state, id).has("ADMINISTRATOR"),
    )
    .map((member) => member.id);
}

/**
 * Whether a caller nobody vouches for may manage a server. Anyone can claim a
 * guest's id, so not where an administrator has a wallet. Where all of them
 * are guests, someone has to, or nobody could.
 */
export function guestsManage(state: ServerState): boolean {
  return !administrators(state).some((id) => RENOWN_ADDRESS.test(id));
}
