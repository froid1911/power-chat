import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { describe, expect, it } from "vitest";
import { type DeliveryRow, MAX_DELIVERIES } from "./delivery-list.js";
import {
  addWebhook,
  deliveriesOf,
  facesOf,
  forgetOldDeliveries,
  noteDelivery,
  removeWebhook,
  serversWithWebhooks,
  setUpWebhooks,
  wasTaken,
  webhookById,
  type WebhookRow,
  WEBHOOKS_NAMESPACE,
  type WebhooksDB,
  webhooksOf,
} from "./webhook-store.js";

const START = Date.parse("2026-12-26T10:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const at = (ms: number) => new Date(START + ms).toISOString();

const hook = (id: string, change: Partial<WebhookRow> = {}): WebhookRow => ({
  id,
  server_id: "s1",
  name: "Builds",
  color: "#60a5fa",
  picture: null,
  channel_id: "general",
  signature: "GITHUB",
  signature_header: null,
  secret: "a secret of theirs",
  mentions: false,
  paused: false,
  made_by: "0xann",
  made_by_name: "Ann",
  created_at: at(0),
  last_at: null,
  last_result: null,
  ...change,
});
const delivery = (
  id: string,
  change: Partial<DeliveryRow> = {},
): DeliveryRow => ({
  id,
  webhook_id: "w1",
  at: at(0),
  result: "TAKEN",
  reason: null,
  kind: "Text",
  bytes: 10,
  count: 1,
  message_id: "m1",
  delivery_key: null,
  ...change,
});

async function setUp() {
  const db =
    await createTestRelationalDb().createNamespace<WebhooksDB>(
      WEBHOOKS_NAMESPACE,
    );
  await setUpWebhooks(db);
  // As after a restart.
  await setUpWebhooks(db);
  await addWebhook(db, hook("w1"));
  return db;
}

describe("the webhooks' tables", () => {
  it("keep each chat's own, and show no secret to its members", async () => {
    const db = await setUp();
    await addWebhook(db, hook("w2", { server_id: "s2" }));
    expect((await webhooksOf(db, "s1")).map(({ id }) => id)).toEqual(["w1"]);
    expect(await facesOf(db, "s1")).toEqual([
      { id: "w1", name: "Builds", color: "#60a5fa", picture: null },
    ]);
    expect((await serversWithWebhooks(db)).sort()).toEqual(["s1", "s2"]);
  });

  it("keep the newest deliveries of each webhook", async () => {
    const db = await setUp();
    await addWebhook(db, hook("w2"));
    await noteDelivery(db, delivery("other", { webhook_id: "w2" }));
    for (let i = 0; i < MAX_DELIVERIES + 5; i++) {
      await noteDelivery(db, delivery(`d${i}`, { at: at(i) }));
    }
    const kept = await deliveriesOf(db, "w1", START);
    expect(kept).toHaveLength(MAX_DELIVERIES);
    expect(kept[0].id).toBe(`d${MAX_DELIVERIES + 4}`);
    expect(kept.at(-1)?.id).toBe("d5");
    const all = await db
      .selectFrom("webhook_deliveries")
      .select("id")
      .execute();
    expect(all).toHaveLength(MAX_DELIVERIES + 1);
  });

  it("count alike ones in one row, and remember the last", async () => {
    const db = await setUp();
    const refused = delivery("d1", { result: "REFUSED", reason: "No." });
    await noteDelivery(db, refused);
    await noteDelivery(db, { ...refused, at: at(500), count: 7 });
    expect(await deliveriesOf(db, "w1", START)).toEqual([
      { ...refused, at: at(500), count: 7 },
    ]);
    // An older one that is written later changes nothing about the last.
    await noteDelivery(db, delivery("d0"));
    expect(await webhookById(db, "w1")).toMatchObject({
      last_at: at(500),
      last_result: "REFUSED",
    });
  });

  it("remember the later one of two that are written at once", async () => {
    const db = await setUp();
    await Promise.all([
      noteDelivery(db, delivery("d2", { at: at(500), result: "REFUSED" })),
      noteDelivery(db, delivery("d1")),
    ]);
    expect(await webhookById(db, "w1")).toMatchObject({
      last_at: at(500),
      last_result: "REFUSED",
    });
  });

  it("know a delivery again only when it became a message", async () => {
    const db = await setUp();
    await noteDelivery(db, delivery("d1", { delivery_key: "k1" }));
    await noteDelivery(
      db,
      delivery("d2", { delivery_key: "k2", result: "FAILED" }),
    );
    expect(await wasTaken(db, "w1", "k1")).toBe(true);
    expect(await wasTaken(db, "w1", "k2")).toBe(false);
    expect(await wasTaken(db, "w2", "k1")).toBe(false);
  });

  it("forget what is a month old, and all of a deleted webhook", async () => {
    const db = await setUp();
    await noteDelivery(db, delivery("d1"));
    await noteDelivery(db, delivery("d2", { at: at(5 * DAY) }));
    const later = START + 31 * DAY;
    expect((await deliveriesOf(db, "w1", later)).map(({ id }) => id)).toEqual([
      "d2",
    ]);
    await forgetOldDeliveries(db, later);
    expect(await deliveriesOf(db, "w1", START)).toHaveLength(1);
    await removeWebhook(db, "w1");
    // One that was still under way leaves nothing behind.
    await noteDelivery(db, delivery("d3"));
    expect(
      await db.selectFrom("webhook_deliveries").selectAll().execute(),
    ).toEqual([]);
  });
});
