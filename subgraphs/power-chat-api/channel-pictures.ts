import type { IRelationalDb } from "@powerhousedao/shared/processors";

export interface ChannelPicturesDB {
  channel_pictures: { server_id: string; channel_id: string; picture: string };
}

export async function setUpChannelPictures(
  db: IRelationalDb<ChannelPicturesDB>,
) {
  await db.schema
    .createTable("channel_pictures")
    .ifNotExists()
    .addColumn("server_id", "text", (c) => c.notNull())
    .addColumn("channel_id", "text", (c) => c.notNull())
    .addColumn("picture", "text", (c) => c.notNull())
    .addPrimaryKeyConstraint("channel_pictures_pk", ["server_id", "channel_id"])
    .execute();
}

export async function picturesFor(
  db: IRelationalDb<ChannelPicturesDB>,
  serverId: string,
  visible: Set<string>,
) {
  if (!visible.size) return [];
  return db
    .selectFrom("channel_pictures")
    .select(["channel_id as channelId", "picture"])
    .where("server_id", "=", serverId)
    .where("channel_id", "in", [...visible])
    .execute();
}

export async function saveChannelPicture(
  db: IRelationalDb<ChannelPicturesDB>,
  serverId: string,
  channelId: string,
  picture: string | null,
) {
  if (picture === null) {
    await db
      .deleteFrom("channel_pictures")
      .where("server_id", "=", serverId)
      .where("channel_id", "=", channelId)
      .execute();
    return;
  }
  await db
    .insertInto("channel_pictures")
    .values({ server_id: serverId, channel_id: channelId, picture })
    .onConflict((c) =>
      c.columns(["server_id", "channel_id"]).doUpdateSet({ picture }),
    )
    .execute();
}
