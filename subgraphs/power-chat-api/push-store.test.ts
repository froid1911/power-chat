import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { describe, expect, it } from "vitest";
import {
  devicesOf,
  endSubscription,
  levelFor,
  mutedAmong,
  mutesOf,
  PUSH_NAMESPACE,
  type PushDB,
  removeSubscription,
  saveSubscription,
  setPreference,
  setUpPush,
  type Subscription,
  subscriptionsFor,
  vapidKeys,
} from "./push-store.js";

const ME = "0xme";
const at = (minute: number) =>
  `2026-12-22T10:${String(minute).padStart(2, "0")}:00.000Z`;

async function setUp() {
  const db =
    await createTestRelationalDb().createNamespace<PushDB>(PUSH_NAMESPACE);
  await setUpPush(db);
  return db;
}
const device = (n: number, more: Partial<Subscription> = {}): Subscription => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${n}`,
  userId: ME,
  serverId: "s1",
  p256dh: "p",
  auth: "a",
  drivePath: "/d/chat",
  hideText: false,
  ...more,
});
const endpoints = (list: Subscription[]) => list.map((s) => s.endpoint).sort();

describe("the sending keys", () => {
  it("are made once, also when two callers come first together", async () => {
    const db = await setUp();
    const [a, b] = await Promise.all([vapidKeys(db), vapidKeys(db)]);
    expect(a).toEqual(b);
    expect(await vapidKeys(db)).toEqual(a);
    expect(a.publicKey).toMatch(/^[\w-]{87}$/);
  });
});

describe("an address that a push service has ended", () => {
  it("isn't taken again, though the browser sends it at each start", async () => {
    const db = await setUp();
    expect(await saveSubscription(db, device(1), at(0))).toBe(true);
    expect(await saveSubscription(db, device(2), at(0))).toBe(true);
    await endSubscription(db, device(1).endpoint, at(1));
    await endSubscription(db, device(1).endpoint, at(1));
    expect(await saveSubscription(db, device(1), at(2))).toBe(false);
    expect(endpoints(await subscriptionsFor(db, "s1"))).toEqual(
      endpoints([device(2)]),
    );
    // Turned off by its person, it may come back.
    await removeSubscription(db, device(2).endpoint, ME);
    expect(await saveSubscription(db, device(2), at(3))).toBe(true);
  });

  it("is remembered for a while, and not as such", async () => {
    const db = await setUp();
    await endSubscription(db, device(1).endpoint, "2026-08-01T00:00:00.000Z");
    await endSubscription(db, device(2).endpoint, at(0));
    const rows = await db.selectFrom("push_ended").selectAll().execute();
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain("googleapis");
  });
});

describe("subscriptions", () => {
  it("are kept per device and server", async () => {
    const db = await setUp();
    await saveSubscription(db, device(1), at(0));
    await saveSubscription(db, device(1, { hideText: true }), at(1));
    await saveSubscription(db, device(1, { serverId: "s2" }), at(1));
    expect(await subscriptionsFor(db, "s1")).toEqual([
      device(1, { hideText: true }),
    ]);
  });

  it("drop the oldest device past ten", async () => {
    const db = await setUp();
    for (let n = 1; n <= 11; n++) await saveSubscription(db, device(n), at(n));
    const kept = await subscriptionsFor(db, "s1");
    expect(kept).toHaveLength(10);
    expect(endpoints(kept)).not.toContain(device(1).endpoint);
  });

  it("move to the wallet that signs in on the device, on every server", async () => {
    const db = await setUp();
    await saveSubscription(db, device(1), at(0));
    await saveSubscription(db, device(1, { serverId: "s2" }), at(0));
    await saveSubscription(db, device(1, { userId: "0xother" }), at(1));
    expect((await subscriptionsFor(db, "s1")).map((s) => s.userId)).toEqual([
      "0xother",
    ]);
    expect(await subscriptionsFor(db, "s2")).toEqual([]);
  });

  it("are only removed by their owner, or by the sender", async () => {
    const db = await setUp();
    await saveSubscription(db, device(1), at(0));
    await removeSubscription(db, device(1).endpoint, "0xother");
    expect(await subscriptionsFor(db, "s1")).toHaveLength(1);
    await removeSubscription(db, device(1).endpoint, ME);
    expect(await subscriptionsFor(db, "s1")).toEqual([]);
    await saveSubscription(db, device(2), at(0));
    await removeSubscription(db, device(2).endpoint);
    expect(await subscriptionsFor(db, "s1")).toEqual([]);
  });
});

describe("what someone wants to hear", () => {
  const level = async (db: Awaited<ReturnType<typeof setUp>>, now = at(0)) =>
    (await levelFor(db, "s1", "c1", [ME], now)).get(ME);

  it("is mentions unless they choose otherwise", async () => {
    const db = await setUp();
    expect(await level(db)).toBe("MENTIONS");
    await setPreference(db, ME, "s1", "", { level: "ALL" });
    expect(await level(db)).toBe("ALL");
    await setPreference(db, ME, "s2", "", { level: "NOTHING" });
    expect(await level(db)).toBe("ALL");
  });

  it("is nothing from a muted channel or server, whatever the level", async () => {
    const db = await setUp();
    await setPreference(db, ME, "s1", "", { level: "ALL" });
    await setPreference(db, ME, "s1", "c2", { mutedUntil: "forever" });
    expect(await level(db)).toBe("ALL");
    await setPreference(db, ME, "s1", "c1", { mutedUntil: "forever" });
    expect(await level(db)).toBe("NOTHING");
    await setPreference(db, ME, "s1", "c1", { mutedUntil: null });
    await setPreference(db, ME, "s1", "", { mutedUntil: "forever" });
    expect(await level(db)).toBe("NOTHING");
  });

  it("comes back when a mute runs out", async () => {
    const db = await setUp();
    await setPreference(db, ME, "s1", "", { level: "ALL" });
    await setPreference(db, ME, "s1", "", { mutedUntil: at(30) });
    expect(await level(db, at(29))).toBe("NOTHING");
    expect(await level(db, at(30))).toBe("ALL");
    expect(await mutesOf(db, ME, "s1", at(29))).toEqual({
      level: "ALL",
      chosen: true,
      server: at(30),
      channels: {},
    });
    expect((await mutesOf(db, ME, "s1", at(30))).server).toBeNull();
    // Someone who only muted hasn't chosen a level yet.
    await setPreference(db, ME, "s2", "", { mutedUntil: "forever" });
    expect(await mutesOf(db, ME, "s2", at(30))).toMatchObject({
      level: "MENTIONS",
      chosen: false,
    });
    await setPreference(db, ME, "s2", "", { mutedUntil: null });
    const muted = (minute: number) =>
      mutedAmong(db, ME, ["s1", "s2"], at(minute));
    expect([...(await muted(29))]).toEqual(["s1"]);
    expect([...(await muted(30))]).toEqual([]);
  });
});

describe("the devices for a conversation", () => {
  it("are each person's own, once, and hide the text if any chat does", async () => {
    const db = await setUp();
    await saveSubscription(db, device(1), at(0));
    await saveSubscription(
      db,
      device(1, { serverId: "s2", hideText: true }),
      at(1),
    );
    await saveSubscription(db, device(2, { userId: "0xother" }), at(2));
    await saveSubscription(db, device(3, { userId: "0xoutsider" }), at(3));
    const found = await devicesOf(db, [ME, "0xother"]);
    expect(found.map((d) => d.userId).sort()).toEqual([ME, "0xother"].sort());
    expect(found.find((d) => d.userId === ME)?.hideText).toBe(true);
    expect(await devicesOf(db, [])).toEqual([]);
  });
});
