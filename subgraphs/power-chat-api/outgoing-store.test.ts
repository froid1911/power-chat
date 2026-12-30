/** The tables of 1.18.6 with this code, and those of this code with 1.18.6. */
import { expect, it, onTestFinished } from "vitest";
import {
  addDelivery,
  addOutgoing,
  changeWay,
  claimDelivery,
  claimTelling,
  dueDeliveries,
  endTelling,
  endTry,
  forgetOldOutgoing,
  MAX_DELIVERIES,
  OUTGOING_NAMESPACE,
  outgoingById,
  type OutgoingDB,
  outgoingDeliveriesOf,
  removeOutgoing,
  type OutgoingDeliveryRow,
  type OutgoingRow,
  setUpOutgoing,
  talkOf,
  type TalkRow,
} from "./outgoing-store.js";
import { ANN, setUp } from "./outgoing-stand-in.js";
import { testDb } from "./stand-in-db.js";
import { addRequest } from "./write-requests-store.js";

const AT = Date.parse("2026-12-27T10:00:00.000Z");
const iso = (ms: number) => new Date(AT + ms).toISOString();

/** What the keys and pulling brought. */
const LATER = {
  webhook: ["via", "scopes", "quiet_in", "private_given", "offered_to"],
  delivery: ["event", "lent_until", "lease", "acked_at"],
} as const;

/** Rows as 1.18.6 writes them: it knows nothing of what came later. */
const OLD: {
  webhook: Omit<OutgoingRow, "purpose" | (typeof LATER.webhook)[number]>;
  talk: Omit<TalkRow, "counts_for">;
  delivery: Omit<
    OutgoingDeliveryRow,
    "note_id" | (typeof LATER.delivery)[number]
  >;
} = {
  webhook: {
    ...{ id: "w1", server_id: "team", name: "Fleet", color: null },
    ...{ picture: null, word: "fleet", channel_ids: "[]", host: "a.example" },
    ...{ address_sealed: "a", secret_sealed: null, answers_sealed: "k" },
    ...{ who: "OWNER", people: "[]", answers: true, paused: false },
    ...{ made_by: ANN, made_by_name: "Ann", created_at: iso(0) },
    ...{ last_at: null, last_result: null },
  },
  delivery: {
    ...{ id: "d1", webhook_id: "w1", at: iso(0), result: "WAITING" },
    ...{ status: null, reason: null, tries: 1, channel_id: "c" },
    ...{ message_id: "m1", author_id: ANN, author_name: "Ann", proved: true },
    ...{ root_id: "m1", next_at: iso(60_000), body_sealed: "sealed" },
  },
  talk: {
    ...{ message_id: "m1", webhook_id: "w1", root_id: "m1", kind: "SAID" },
    ...{ answers: 2, at: iso(0) },
  },
};

const webhook = (more: Partial<OutgoingRow> = {}): OutgoingRow => ({
  ...{ ...OLD.webhook, purpose: null, via: "PUSH", scopes: "[]" },
  ...{ quiet_in: null, private_given: null, offered_to: null, ...more },
});

const delivery = (id: string, at = 0): OutgoingDeliveryRow => ({
  ...{ id, webhook_id: "w1", at: iso(at), result: "WAITING", status: null },
  ...{ reason: null, tries: 1, channel_id: "c", message_id: "m1" },
  ...{ author_id: ANN, author_name: "Ann", proved: true, root_id: "m1" },
  ...{ next_at: iso(60_000), body_sealed: "sealed", note_id: "out-1" },
  ...{ event: "message", lent_until: null, lease: null, acked_at: null },
});

async function database() {
  const { store, close } = await testDb();
  onTestFinished(async () => void (await close()));
  return store.createNamespace<OutgoingDB>(OUTGOING_NAMESPACE);
}

it("adds what is new to the tables of 1.18.6, and keeps their rows", async () => {
  const db = await database();
  await setUpOutgoing(db);
  await db.schema.dropTable("write_requests").execute();
  await db.schema.dropTable("service_keys").execute();
  await db.schema.dropTable("service_events").execute();
  await db.schema.dropTable("service_reading").execute();
  for (const [table, column] of [
    ...LATER.webhook.map((name) => ["outgoing_webhooks", name] as const),
    ...LATER.delivery.map((name) => ["outgoing_deliveries", name] as const),
    ["outgoing_webhooks", "purpose"],
    ["outgoing_talks", "counts_for"],
    ["outgoing_deliveries", "note_id"],
  ] as const) {
    await db.schema.alterTable(table).dropColumn(column).execute();
  }
  await db
    .insertInto("outgoing_webhooks")
    .values(OLD.webhook as OutgoingRow)
    .execute();
  await db.insertInto("outgoing_talks").values(OLD.talk).execute();
  await db
    .insertInto("outgoing_deliveries")
    .values(OLD.delivery as OutgoingDeliveryRow)
    .execute();
  await setUpOutgoing(db);
  await setUpOutgoing(db);
  expect(await outgoingById(db, "w1")).toMatchObject({
    ...{ name: "Fleet", purpose: null, via: "PUSH", scopes: "[]" },
  });
  expect(await talkOf(db, "m1")).toMatchObject({
    ...{ answers: 2, counts_for: null },
  });
  expect(await db.selectFrom("write_requests").selectAll().execute()).toEqual(
    [],
  );
  // No bot reads along anywhere after an update.
  expect(await db.selectFrom("service_reading").selectAll().execute()).toEqual(
    [],
  );
  expect(await dueDeliveries(db, AT + 60_000, 9)).toMatchObject([
    { id: "d1", note_id: null, event: "message", lease: null },
  ]);
});

it("takes the rows that 1.18.6 writes into the new tables", async () => {
  const db = await database();
  await setUpOutgoing(db);
  await db
    .insertInto("outgoing_webhooks")
    .values(OLD.webhook as OutgoingRow)
    .execute();
  await db.insertInto("outgoing_talks").values(OLD.talk).execute();
  await db
    .insertInto("outgoing_deliveries")
    .values(OLD.delivery as OutgoingDeliveryRow)
    .execute();
  expect(await outgoingById(db, "w1")).toMatchObject({
    ...{ purpose: null, via: "PUSH", scopes: "[]" },
  });
  expect(await talkOf(db, "m1")).toMatchObject({ counts_for: null });
});

it("leaves nothing to do for 1.18.6 in what is over", async () => {
  const db = await database();
  await setUpOutgoing(db);
  await addOutgoing(db, webhook());
  await addDelivery(db, delivery("d1"));
  const ended = await endTry(db, delivery("d1"), {
    ...{ result: "FAILED", status: 404, reason: "No.", next_at: iso(1) },
  });
  expect(ended).toMatchObject({ body_sealed: null });
  // This is how it looks for what is due.
  const due = await db
    .selectFrom("outgoing_deliveries")
    .select("id")
    .where("result", "=", "WAITING")
    .where("next_at", "<=", iso(60_000))
    .execute();
  expect(due).toEqual([]);
  expect(await dueDeliveries(db, AT + 1, 9)).toHaveLength(1);
  await endTelling(db, ended!);
  expect(await dueDeliveries(db, AT + 60_000, 9)).toEqual([]);
});

it("has nothing for 1.18.6 to send of what a bot reads along", async () => {
  const world = await setUp();
  const { id } = await world.make();
  const { general: channelId } = world;
  await world.ask("powerChatReadAlongOutgoingWebhook", ANN, {
    ...{ serverId: "team", userId: ANN, webhookId: id, channelId },
    ...{ on: true, isPrivate: false },
  });
  world.to.answers.push(503);
  await world.post("read along");
  const db = await world.db();
  expect(
    await db.selectFrom("service_events").select("result").execute(),
  ).toEqual([{ result: "FAILED" }]);
  // All tables that it knows, whatever is due in them.
  for (const table of ["outgoing_deliveries", "outgoing_talks"] as const) {
    expect(await db.selectFrom(table).selectAll().execute()).toEqual([]);
  }
  // It deletes a bot without knowing of these: they go with the next look.
  await db.deleteFrom("outgoing_webhooks").execute();
  await forgetOldOutgoing(db, Date.now());
  for (const table of ["service_events", "service_reading"] as const) {
    expect(await db.selectFrom(table).selectAll().execute()).toEqual([]);
  }
});

it("lets one server tell the chat, and another one when that stopped", async () => {
  const db = await database();
  await setUpOutgoing(db);
  await addOutgoing(db, webhook());
  await addDelivery(db, { ...delivery("d1"), result: "FAILED" });
  const [seen] = await dueDeliveries(db, AT + 60_000, 9);
  const mine = await claimTelling(db, seen, AT + 120_000);
  expect(mine).toMatchObject({ next_at: iso(120_000) });
  // Another server saw it due as well, and comes later.
  expect(await claimTelling(db, seen, AT + 120_001)).toBeUndefined();
  expect(await dueDeliveries(db, AT + 60_000, 9)).toEqual([]);
  const [again] = await dueDeliveries(db, AT + 120_000, 9);
  await endTelling(db, mine!);
  // The first one was only slow: it is told.
  expect(await claimTelling(db, again, AT + 180_000)).toBeUndefined();
});

it("ends a try only for the one who made it", async () => {
  const db = await database();
  await setUpOutgoing(db);
  await addOutgoing(db, webhook());
  const first = delivery("d1");
  expect(await addDelivery(db, first)).toBe(true);
  expect(await addDelivery(db, { ...first, author_name: "Bob" })).toBe(false);
  const second = (await claimDelivery(db, first, AT + 120_000))!;
  expect(await claimDelivery(db, first, AT + 120_000)).toBeUndefined();
  const failed = { status: 404, reason: "No.", next_at: null };
  expect(
    await endTry(db, first, { result: "FAILED", ...failed }),
  ).toBeUndefined();
  expect((await outgoingById(db, "w1"))?.last_result).toBe("WAITING");
  const sent = { status: 202, reason: null, next_at: null };
  expect(await endTry(db, second, { result: "SENT", ...sent })).toMatchObject({
    ...{ result: "SENT", tries: 2, author_name: "Ann" },
  });
  expect(
    await endTry(db, second, { result: "FAILED", ...failed }),
  ).toBeUndefined();
  expect((await outgoingById(db, "w1"))?.last_result).toBe("SENT");
});

it("says of a bot that its last order failed once that was ended", async () => {
  const db = await database();
  await setUpOutgoing(db);
  await addOutgoing(db, webhook());
  const last = async () => (await outgoingById(db, "w1"))?.last_result;
  const why = { sure: "It moved.", unclear: "It may be there." };
  await addDelivery(db, delivery("d1"));
  expect(await last()).toBe("WAITING");
  await changeWay(db, "w1", { address_sealed: "b" }, why, AT + 1);
  expect(await last()).toBe("FAILED");
  // The last one arrived, whatever becomes of one before it.
  await addDelivery(db, delivery("d2", 2));
  const over = { result: "SENT", status: 202, next_at: null } as const;
  await addDelivery(db, { ...delivery("d3", 3), ...over });
  await changeWay(db, "w1", { address_sealed: "c" }, why, AT + 4);
  expect(await last()).toBe("SENT");
});

it("keeps on the list what waits, is untold, or was said a short while ago", async () => {
  const db = await database();
  await setUpOutgoing(db);
  await addOutgoing(db, webhook());
  await addDelivery(db, delivery("waits"));
  const over = { result: "SENT", status: 202, reason: null } as const;
  await addDelivery(db, { ...delivery("untold"), ...over });
  const A_MINUTE = 60_000;
  await addDelivery(db, { ...delivery("told"), ...over, next_at: null });
  const lately = { ...delivery("lately", A_MINUTE), ...over, next_at: null };
  await addDelivery(db, lately);
  for (let i = 1; i <= MAX_DELIVERIES; i++) {
    const at = 15.5 * A_MINUTE + i;
    await addDelivery(db, { ...delivery(`d${i}`, at), ...over, next_at: null });
  }
  const left = await db
    .selectFrom("outgoing_deliveries")
    .select("id")
    .where("id", "in", ["waits", "untold", "told", "lately"])
    .orderBy("id")
    .execute();
  expect(left).toEqual([{ id: "lately" }, { id: "untold" }, { id: "waits" }]);
  expect(await outgoingDeliveriesOf(db, "w1", AT)).toHaveLength(MAX_DELIVERIES);
});

it("forgets a request once its key or its address is over", async () => {
  const db = await database();
  await setUpOutgoing(db);
  await addOutgoing(db, webhook());
  const HOUR = 60 * 60_000;
  const request = (request_key: string, state: "WRITING" | "DONE") => ({
    ...{ writer: "webhook:w1", request_key, state, fingerprint: "f" },
    ...{ message_id: request_key, bucket_id: null, counts_for: null },
    ...{ reply_sealed: null, at: iso(0) },
  });
  await addRequest(db, request("done", "DONE"));
  await addRequest(db, request("doubt", "WRITING"));
  await addRequest(db, { ...request("other", "DONE"), writer: "webhook:w2" });
  await addRequest(db, { ...request("new", "DONE"), at: iso(200 * HOUR) });
  const left = async () => {
    const rows = await db
      .selectFrom("write_requests")
      .select("request_key")
      .orderBy("request_key")
      .execute();
    return rows.map((row) => row.request_key);
  };
  await forgetOldOutgoing(db, AT + 23 * HOUR);
  expect(await left()).toEqual(["done", "doubt", "new", "other"]);
  await forgetOldOutgoing(db, AT + 25 * HOUR);
  expect(await left()).toEqual(["doubt", "new"]);
  // An address for answers is good for seven days.
  await forgetOldOutgoing(db, AT + 7 * 24 * HOUR);
  expect(await left()).toEqual(["doubt", "new"]);
  await forgetOldOutgoing(db, AT + 8 * 24 * HOUR + 1);
  expect(await left()).toEqual(["new"]);
  await addRequest(db, { ...request("other", "DONE"), writer: "webhook:w2" });
  await removeOutgoing(db, "w1");
  expect(await left()).toEqual(["other"]);
});

it("knows what a webhook is for", async () => {
  const { make, change, ask } = await setUp();
  const { id } = await make({ purpose: "  Fixes\nwhat is broken " });
  const seen = async () => {
    const { webhooks } = await ask<{ webhooks: Array<{ purpose: unknown }> }>(
      "powerChatOutgoingWebhooks",
      ANN,
      { serverId: "team", userId: ANN },
    );
    return webhooks[0].purpose;
  };
  expect(await seen()).toBe("Fixes what is broken");
  await change(id, { name: "Fleet two" });
  expect(await seen()).toBe("Fixes what is broken");
  await expect(change(id, { purpose: "x".repeat(81) })).rejects.toThrow(
    /at most 80/,
  );
  await change(id, { purpose: "" });
  expect(await seen()).toBeNull();
});
