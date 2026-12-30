/**
 * What Renown last said about each signed-in person, so that names survive a
 * Renown that is slow or down, and the names people had in a server, so that
 * older @mentions still find them.
 */
import {
  type IRelationalDb,
  namespaceSchemaOf,
} from "@powerhousedao/shared/processors";
import { sql } from "kysely";
import {
  isInvisible,
  nameKey,
} from "../../document-models/chat-server/v2/names.js";
import { chosenName, type NameKind, type RenownAnswer } from "./renown.js";

export const PROFILES_NAMESPACE = "power-chat-profiles";

export interface ProfilesDB {
  profiles: {
    /** In lower case. */
    address: string;
    /** The first of their names; all a version before 1.15 knows. */
    name: string | null;
    /** All of them, as JSON. Null until Renown was asked by 1.15 or later. */
    names: string | null;
    /** The kind of name they want to go by. */
    chosen: string | null;
    checked_at: string;
  };
  former_names: {
    server_id: string;
    user_id: string;
    name: string;
    left_at: string;
  };
}

export type KnownProfile = {
  /** What they go by, or null for someone without a name at Renown. */
  name: string | null;
  names: RenownAnswer;
  /** The kind they chose, which Renown may not have a name of any more. */
  chosen: string | null;
  checkedAt: number;
};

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
    // Unused since 1.15.0; a Switchboard that goes back to 1.14 needs it.
    .addColumn("picture", "text")
    .addColumn("checked_at", "varchar(32)", (col) => col.notNull())
    .execute();
  // Since 1.15.0. A raw statement isn't namespaced for us: name the schema.
  const schema = namespaceSchemaOf(db);
  const profiles = schema ? sql.id(schema, "profiles") : sql.id("profiles");
  await sql`alter table ${profiles}
    add column if not exists names text,
    add column if not exists chosen varchar(16)`.execute(db);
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
    rows.map(({ address, name, names: json, chosen, checked_at }) => {
      // Older versions saved names that nobody can see, too.
      const names = (json ? (JSON.parse(json) as RenownAnswer) : []).filter(
        (known) => !isInvisible(known.name),
      );
      return [
        address,
        {
          name:
            chosenName(names, chosen) ??
            (isInvisible(name ?? "") ? null : name),
          names,
          chosen,
          checkedAt: Date.parse(checked_at),
        },
      ];
    }),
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
      [...answers].map(([address, names]) => ({
        address,
        name: chosenName(names, null),
        names: JSON.stringify(names),
        checked_at,
      })),
    )
    .onConflict((oc) =>
      oc.column("address").doUpdateSet((eb) => ({
        name: eb.ref("excluded.name"),
        names: eb.ref("excluded.names"),
        checked_at: eb.ref("excluded.checked_at"),
      })),
    )
    .execute();
}

/** Remembers which kind of name someone known wants to go by. */
export async function chooseKind(
  db: IRelationalDb<ProfilesDB>,
  address: string,
  chosen: NameKind,
): Promise<void> {
  await db
    .updateTable("profiles")
    .set({ chosen })
    .where("address", "=", address)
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
