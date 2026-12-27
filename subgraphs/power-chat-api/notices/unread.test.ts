import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { expect, it } from "vitest";
import { READS_NAMESPACE, type ReadsDB, setUpReads } from "../reads.js";
import { Unread } from "./unread.js";

it("takes nobody's word that they have read what isn't written yet", async () => {
  const reads =
    await createTestRelationalDb().createNamespace<ReadsDB>(READS_NAMESPACE);
  await setUpReads(reads);
  const unread = new Unread({
    tables: { reads: () => Promise.resolve(reads) },
    callers: { actor: () => "ann" },
    access: {
      assertCanReadChannel: () => Promise.resolve(),
      assertCanUseServer: () => Promise.resolve(),
    },
  } as never);
  const readTo = async (channelId: string, at: string) => {
    await unread.markSeen({ clients: {} } as never, {
      serverId: "s",
      channelId,
      at,
    });
    const row = await reads
      .selectFrom("channel_reads")
      .select("last_read_at")
      .where("channel_id", "=", channelId)
      .executeTakeFirstOrThrow();
    return row.last_read_at;
  };
  const at = "2026-12-01T10:00:00.123Z";
  expect(await readTo("a", at)).toBe(at);
  // The same moment, written another way.
  expect(await readTo("b", "2026-12-01T12:00:00.123+02:00")).toBe(at);
  const now = new Date().toISOString();
  const ahead = await readTo("c", "2999-01-01T00:00:00.000Z");
  expect(ahead >= now && ahead <= new Date().toISOString()).toBe(true);
  expect((await readTo("d", "no time at all")) >= now).toBe(true);
});
