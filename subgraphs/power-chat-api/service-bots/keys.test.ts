/** What a key is, who gets one, and that it is nowhere to be read. */
import { describe, expect, it, vi } from "vitest";
import { ANN, BOB, failure } from "../outgoing-stand-in.js";
import { Power } from "../stand-in-db.js";
import { hashIn, hashOf, newKey } from "./keys.js";
import { callOn, withKey } from "./stand-in.js";

const ME = ["GET", "me"] as const;

it("has 256 bits, and is told by its form before anything is asked", () => {
  const { key, hash, hint } = newKey();
  expect(Buffer.from(key.slice(4), "base64url")).toHaveLength(32);
  expect(newKey().key).not.toBe(key);
  expect(hashIn(`Bearer ${key}`)).toBe(hash);
  expect(key.endsWith(hint)).toBe(true);
  for (const wrong of [
    ...[null, "", key, "Bearer", "Bearer pcb_", `Basic ${key}`],
    ...[`Bearer ${key}x`, `Bearer ${key.slice(1)}`, `Bearer ${key} ${key}`],
  ]) {
    expect([wrong, hashIn(wrong)]).toEqual([wrong, null]);
  }
});

describe("a key", () => {
  it("is shown once, and only its hash is kept", async () => {
    const world = await withKey();
    const { secret, id, ask, db, warned } = world;
    const logs = ["log", "error", "info", "debug"] as const;
    const said = logs.map((way) => vi.spyOn(console, way).mockReturnValue());
    const team = { serverId: "team", userId: ANN };
    const listed = await ask<{ webhooks: object[] }>(
      "powerChatOutgoingWebhooks",
      ANN,
      team,
    );
    expect(listed.webhooks).toMatchObject([
      { keys: [{ hint: secret.slice(-4), lastUsedAt: null }], isAsking: false },
    ]);
    await world.order();
    await world.call(ME);
    await world.take();
    await world.say({ text: "hello" });
    // It breaks in the middle, and the log says so.
    const { outgoing } = world.current.api;
    vi.spyOn(outgoing["deps"], "chat").mockImplementation(() =>
      Promise.reject(new Error("broken")),
    );
    expect(await world.call(ME)).toMatchObject({ status: 503 });
    const tables = [];
    for (const table of [
      ...([
        "service_keys",
        "outgoing_webhooks",
        "outgoing_deliveries",
      ] as const),
      ...(["write_requests", "outgoing_talks"] as const),
    ]) {
      tables.push(await (await db()).selectFrom(table).selectAll().execute());
    }
    const all = JSON.stringify([
      ...[listed, tables, await world.deliveries(id)],
      ...[warned.mock.calls, said.map((spy) => spy.mock.calls)],
    ]);
    expect(all).toContain(hashOf(secret));
    expect(all).toContain("a bot's call failed: broken");
    expect(all).not.toContain(secret);
    expect(all).not.toContain(secret.slice(4, 20));
    // The hash is for the table alone.
    const { keys } = (listed.webhooks as Array<{ keys: object[] }>)[0];
    expect(Object.keys(keys[0]).sort()).toEqual(
      ["hint", "id", "lastUsedAt", "madeAt"].sort(),
    );
  });

  it("can be changed without a gap: there are two, and no third", async () => {
    const { makeKey, ask, id, keyId, call } = await withKey();
    const second = await makeKey();
    expect(await failure(makeKey())).toBe("TOO_MANY_KEYS");
    const args = { serverId: "team", userId: ANN, webhookId: id, keyId };
    expect(await ask("powerChatRevokeOutgoingKey", ANN, args)).toBe(true);
    expect(await ask("powerChatRevokeOutgoingKey", ANN, args)).toBe(false);
    expect(await call(ME)).toMatchObject({ status: 401 });
    const { secret: key } = second;
    expect(await call(ME, undefined, { key })).toMatchObject({ status: 200 });
    await makeKey();
  });

  it("is made by the owner alone, signed in, and where people are known", async () => {
    const world = await withKey();
    const { ask, id } = world;
    const args = { serverId: "team", userId: ANN, webhookId: id };
    const make = (who?: string) => ask("powerChatMakeOutgoingKey", who, args);
    expect(await failure(make(BOB))).toBe("NOT_YOURS");
    expect(await failure(make())).not.toBeNull();
    const open = await withKey(
      { via: "PUSH", scopes: [] },
      { policy: "OPEN" },
    ).catch((error: { extensions: object }) => error.extensions);
    expect(open).toMatchObject({ code: "NEEDS_SIGN_IN" });
  });

  it("is for one bot in one chat, and goes with it", async () => {
    const world = await withKey();
    const { id: other } = await world.make({ word: "other", name: "Other" });
    const { secret: key } = await world.makeKey(other);
    const me = async (which?: string) =>
      (await world.call(ME, undefined, { key: which })).body.id;
    expect([await me(), await me(key)]).toEqual([world.id, other]);
    const args = { serverId: "team", userId: ANN, webhookId: other };
    await world.ask("powerChatDeleteOutgoingWebhook", ANN, args);
    expect(await me(key)).toBeUndefined();
    const kept = await (
      await world.db()
    )
      .selectFrom("service_keys")
      .select("webhook_id")
      .execute();
    expect(kept).toEqual([{ webhook_id: world.id }]);
  });

  it("asks the database nothing when it can't be one", async () => {
    const world = await withKey();
    const power = new Power();
    await world.restart(power);
    const read = vi.spyOn(world.current.api.outgoing.byKey, "me");
    const db = vi.spyOn(world.store, "createNamespace");
    for (const key of [null, "pcb_short", "x".repeat(47)]) {
      const reply = await callOn(world, key, ME);
      expect(reply).toMatchObject({ status: 401, body: { code: "BAD_KEY" } });
      expect(reply.headers.get("www-authenticate")).toBe("Bearer");
    }
    expect(read).toHaveBeenCalledTimes(3);
    expect(db).not.toHaveBeenCalled();
  });

  it("notes that it is used, but not at each call", async () => {
    const world = await withKey();
    const used = async () =>
      (
        await (
          await world.db()
        )
          .selectFrom("service_keys")
          .select("last_used_at")
          .executeTakeFirstOrThrow()
      ).last_used_at;
    await world.call(ME);
    const first = await used();
    expect(first).not.toBeNull();
    await world.later(60_000);
    await world.call(ME);
    expect(await used()).toBe(first);
    await world.later(5 * 60_000);
    await world.call(ME);
    expect(await used()).not.toBe(first);
  });
});
