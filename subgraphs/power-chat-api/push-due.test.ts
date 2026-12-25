import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { expect, it } from "vitest";
import { addDue, endDue, leftDue } from "./push-due.js";
import { PUSH_NAMESPACE, type PushDB, setUpPush } from "./push-store.js";

const at = (hour: number) =>
  `2026-12-22T${String(hour).padStart(2, "0")}:00:00.000Z`;
const message = (
  id: string,
  channelId: string,
  hour: number,
  mentioned = false,
) => ({ id, channelId, createdAt: at(hour), mentioned });

async function setUp() {
  const db =
    await createTestRelationalDb().createNamespace<PushDB>(PUSH_NAMESPACE);
  await setUpPush(db);
  return db;
}

it("keeps the newest message of each channel for whoever waits for it", async () => {
  const db = await setUp();
  await addDue(db, message("m1", "c1", 10), ["ann", "bob"]);
  await addDue(db, message("m3", "c1", 12), ["bob"]);
  // Stored late: it doesn't stand for what came after it.
  await addDue(db, message("m2", "c1", 11), ["ann", "bob"]);
  await addDue(db, message("m4", "c2", 13), ["ann"]);
  expect(await leftDue(db, at(14))).toEqual([
    { messageId: "m2", userIds: ["ann"] },
    { messageId: "m3", userIds: ["bob"] },
    { messageId: "m4", userIds: ["ann"] },
  ]);
});

it("keeps what mentions someone, besides what came after it", async () => {
  const db = await setUp();
  await addDue(db, message("m1", "c1", 8, true), ["ann"]);
  await addDue(db, message("m2", "c1", 9, true), ["ann"]);
  await addDue(db, message("m3", "c1", 10), ["ann"]);
  await addDue(db, message("m4", "c1", 11), ["ann"]);
  expect((await leftDue(db, at(14))).map((left) => left.messageId)).toEqual([
    "m2",
    "m4",
  ]);
  await endDue(db, { id: "m2", channelId: "c1" }, ["ann"]);
  expect(await leftDue(db, at(14))).toEqual([
    { messageId: "m4", userIds: ["ann"] },
  ]);
});

it("forgets it once they were told, but not what came after", async () => {
  const db = await setUp();
  await addDue(db, message("m1", "c1", 10), ["ann", "bob"]);
  await addDue(db, message("m2", "c1", 11), ["bob"]);
  await endDue(db, { id: "m1", channelId: "c1" }, ["ann", "bob"]);
  await endDue(db, { id: "m1", channelId: "c1" }, []);
  expect(await leftDue(db, at(12))).toEqual([
    { messageId: "m2", userIds: ["bob"] },
  ]);
});

it("leaves out what came since the start, and what is no news any more", async () => {
  const db = await setUp();
  await addDue(db, message("old", "c1", 1), ["ann"]);
  await addDue(db, message("left", "c2", 10), ["ann"]);
  await addDue(db, message("new", "c3", 14), ["ann"]);
  expect(await leftDue(db, at(14))).toEqual([
    { messageId: "left", userIds: ["ann"] },
  ]);
  const rows = await db.selectFrom("push_due").selectAll().execute();
  expect(rows.map((row) => row.message_id).sort()).toEqual(["left", "new"]);
});

it("takes a message for everyone in a large chat", async () => {
  const db = await setUp();
  const everyone = Array.from({ length: 1200 }, (_, i) => `p${i}`);
  await addDue(db, message("m1", "c1", 10), everyone);
  expect((await leftDue(db, at(12)))[0].userIds).toHaveLength(1200);
  await endDue(db, { id: "m1", channelId: "c1" }, everyone);
  expect(await leftDue(db, at(12))).toEqual([]);
});
