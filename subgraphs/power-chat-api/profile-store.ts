/**
 * What Renown last said about each signed-in person, so that names and
 * pictures survive a Renown that is slow or down, and the names people had
 * in a server, so that older @mentions still find them.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { nameKey } from "../../document-models/chat-server/v2/names.js";
import type { RenownAnswer } from "./renown.js";

export const PROFILES_NAMESPACE = "power-chat-profiles";

export interface ProfilesDB {
  profiles: {
    /** In lower case. */
    address: string;
    name: string | null;
    picture: string | null;
    checked_at: string;
  };
  former_names: {
    server_id: string;
    user_id: string;
    name: string;
    left_at: string;
  };
}

export type KnownProfile = RenownAnswer & { checkedAt: number };

/** At most this many earlier names of one person count. */
const MAX_FORMER = 10;

export async function setUpProfiles(
  db: IRelationalDb<ProfilesDB>,
): Promise<void> {
  await db.schema
    .createTable("profiles")
    .ifNotExists()
    .addColumn("address", "varchar(64)", (col) => col.primaryKey())
    .addColumn("name", "varchar(255)")
    .addColumn("picture", "text")
    .addColumn("checked_at", "varchar(32)", (col) => col.notNull())
    .execute();
  await db.schema
    .createTable("former_names")
    .ifNotExists()
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("user_id", "varchar(255)", (col) => col.notNull())
    .addColumn("name", "varchar(255)", (col) => col.notNull())
    .addColumn("left_at", "varchar(32)", (col) => col.notNull())
    .addPrimaryKeyConstraint("former_names_pk", [
      "server_id",
      "user_id",
      "name",
    ])
    .execute();
}

/** What is known about these people; someone never asked about is missing. */
export async function profilesOf(
  db: IRelationalDb<ProfilesDB>,
  addresses: string[],
): Promise<Map<string, KnownProfile>> {
  if (addresses.length === 0) return new Map();
  const rows = await db
    .selectFrom("profiles")
    .selectAll()
    .where("address", "in", addresses)
    .execute();
  return new Map(
    rows.map((row) => [
      row.address,
      {
        name: row.name,
        picture: row.picture,
        checkedAt: Date.parse(row.checked_at),
      },
    ]),
  );
}

export async function saveProfiles(
  db: IRelationalDb<ProfilesDB>,
  answers: ReadonlyMap<string, RenownAnswer>,
  at: number,
): Promise<void> {
  if (answers.size === 0) return;
  const checked_at = new Date(at).toISOString();
  await db
    .insertInto("profiles")
    .values(
      [...answers].map(([address, { name, picture }]) => ({
        address,
        name,
        picture,
        checked_at,
      })),
    )
    .onConflict((oc) =>
      oc.column("address").doUpdateSet((eb) => ({
        name: eb.ref("excluded.name"),
        picture: eb.ref("excluded.picture"),
        checked_at: eb.ref("excluded.checked_at"),
      })),
    )
    .execute();
}

export async function rememberName(
  db: IRelationalDb<ProfilesDB>,
  serverId: string,
  userId: string,
  name: string,
  at: number,
): Promise<void> {
  const left_at = new Date(at).toISOString();
  await db
    .insertInto("former_names")
    .values({ server_id: serverId, user_id: userId, name, left_at })
    .onConflict((oc) =>
      oc.columns(["server_id", "user_id", "name"]).doUpdateSet({ left_at }),
    )
    .execute();
}

/**
 * The names members had before, newest first. A name someone else has now is
 * theirs, and no longer counts for who had it.
 */
export async function formerNames(
  db: IRelationalDb<ProfilesDB>,
  serverId: string,
  members: ReadonlyArray<{ id: string; name: string }>,
  only?: string,
): Promise<Map<string, string[]>> {
  let query = db
    .selectFrom("former_names")
    .select(["user_id", "name"])
    .where("server_id", "=", serverId);
  if (only !== undefined) query = query.where("user_id", "=", only);
  const rows = await query.orderBy("left_at", "desc").execute();
  const holders = new Set(members.map((m) => nameKey(m.name)));
  const former = new Map<string, string[]>();
  for (const { user_id, name } of rows) {
    if (holders.has(nameKey(name))) continue;
    const names = former.get(user_id) ?? [];
    if (names.length < MAX_FORMER) former.set(user_id, [...names, name]);
  }
  return former;
}
