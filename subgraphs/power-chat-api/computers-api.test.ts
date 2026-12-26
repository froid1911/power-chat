/** Computers as an app and the host see them: the calls and the routes. */
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { describe, expect, it, vi } from "vitest";
import { SETTINGS, standIn } from "./bots/stand-in.js";
import { type BotsDB, botsOf, setUpBots } from "./bots/store.js";
import { computerRoutes } from "./computers/routes.js";
import { failure, PLAN, withComputers } from "./computers/stand-in.js";

describe("the routes for computers", () => {
  it("are public, take small bodies, and give the program away", async () => {
    const w = await withComputers();
    const routes = computerRoutes(() => w.bots.computers);
    expect(
      routes.map(({ method, path, options }) => [
        `${method} ${path}`,
        options.auth,
        (options.maxBodyBytes ?? 0) / 1024,
      ]),
    ).toEqual([
      ["get computer", "public", 0],
      ["post computers/claim", "public", 8],
      ["post computers/join", "public", 8],
      ["post computers/leave", "public", 8],
      ["post computers/wait", "public", 512],
      ["post computers/answers/:orderId", "public", 1024],
    ]);
    const program = await routes[0].handler(new Request("http://x/computer"), {
      params: {},
    });
    expect(program.headers.get("content-type")).toMatch(/^text\/javascript/);
    expect(program.headers.get("cache-control")).toBe("no-store");
  });
});

describe("computers", () => {
  it("need no place to keep keys", async () => {
    const w = await withComputers();
    await w.bots.stop();
    await w.bots.start(null);
    expect(w.bots.keepsKeys).toBe(false);
    const { id: botId } = await w.bots.save(w.by("ann"), null, {
      ...SETTINGS,
    });
    await w.bots.setChannel(
      w.by("ann"),
      botId,
      "general-id",
      "MENTIONED",
      false,
    );
    const { id } = await w.linked("ann", botId);
    await w.bots.setComputer(w.by("ann"), botId, id, PLAN.id);
    await w.saved(botId, { model: PLAN.models[0].id });
    await w.ask("general-id", "ann", "@Fred hi");
    expect(w.contents()).toEqual(["From my own plan."]);
  });

  it("tell open apps when they come, change and go", async () => {
    const w = await withComputers();
    const changed = vi.spyOn(w.deps, "changed");
    const { program } = await w.lentBot();
    changed.mockClear();
    await program.stop();
    expect(changed).not.toHaveBeenCalled();
    w.silence(40_000);
    expect(changed).toHaveBeenCalledTimes(1);
    await w.call("computers/wait", { offers: [PLAN] }, program.who);
    expect(changed).toHaveBeenCalledTimes(2);
    const waits = { offers: [{ ...PLAN, ready: false }] };
    await w.call("computers/wait", waits, program.who);
    await w.call("computers/wait", waits, program.who);
    expect(changed).toHaveBeenCalledTimes(3);
  });

  it("aren't known to a chat that is gone", async () => {
    const w = await withComputers();
    const { program } = await w.lentBot();
    await program.stop();
    w.world.gone = true;
    const { status } = await w.call("computers/wait", {}, program.who);
    expect(status).toBe(403);
    expect(await failure(w.bots.computers.tidy())).toBeNull();
    expect((await w.call("computers/wait", {}, program.who)).status).toBe(401);
  });
});

describe("a database from before computers", () => {
  it("gets what is new, and keeps its bots", async () => {
    const store = createTestRelationalDb();
    const db = await store.createNamespace<BotsDB>("before");
    await setUpBots(db);
    // As it was: without the table and the columns.
    await db.schema.dropTable("bot_computers").execute();
    for (const column of [
      "computer_id",
      "offer_id",
      "offer_title",
      "uses_tools",
    ]) {
      await db.schema.alterTable("bots").dropColumn(column).execute();
    }
    const from = await standIn();
    await from.make();
    const [row] = await botsOf(from.db, "team");
    const { computer_id, offer_id, offer_title, uses_tools, ...old } = row;
    expect([computer_id, offer_id, offer_title, uses_tools]).toEqual([
      null,
      null,
      null,
      true,
    ]);
    await db
      .insertInto("bots")
      .values(old as typeof row)
      .execute();
    await setUpBots(db);
    await setUpBots(db);
    expect(await botsOf(db, "team")).toEqual([row]);
    expect(await db.selectFrom("bot_computers").selectAll().execute()).toEqual(
      [],
    );
    await store.destroy();
  });
});
