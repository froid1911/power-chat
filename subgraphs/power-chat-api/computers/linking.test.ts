import { describe, expect, it, vi } from "vitest";
import { Codes } from "./codes.js";
import { botsOn, computerById } from "./store.js";
import { failure, OLLAMA, PLAN, until, withComputers } from "./stand-in.js";

const MINUTE = 60_000;

describe("a code", () => {
  const setUp = () => {
    let now = 1_000;
    const codes = new Codes<string>(() => now);
    return { codes, pass: (ms: number) => void (now += ms) };
  };

  it("has eight signs, none of which looks like another", () => {
    const { codes } = setUp();
    for (let i = 0; i < 200; i += 1) {
      expect(codes.make("x").code).toMatch(
        /^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/,
      );
    }
  });

  it("works once, however it is typed", () => {
    const { codes } = setUp();
    const { code } = codes.make("ann");
    const typed = ` ${code.toLowerCase().replace("-", " ")} `;
    expect(codes.take(typed)).toBe("ann");
    expect(codes.take(code)).toBeNull();
  });

  it("ends after ten minutes", () => {
    const { codes, pass } = setUp();
    const { code } = codes.make("ann");
    pass(10 * MINUTE);
    expect(codes.take(code)).toBeNull();
  });

  it("is over after five wrong ends", () => {
    const { codes } = setUp();
    const { code } = codes.make("ann");
    const wrong = code.slice(0, 5) + (code.endsWith("2222") ? "3333" : "2222");
    for (let i = 0; i < 4; i += 1) expect(codes.take(wrong)).toBeNull();
    const { code: other } = codes.make("olga");
    expect(codes.take(wrong)).toBeNull();
    expect(codes.take(code)).toBeNull();
    expect(codes.take(other)).toBe("olga");
  });
});

describe("linking a computer", () => {
  it("takes a yes there and a yes in the app, and keeps no secret", async () => {
    const w = await withComputers();
    const botId = await w.make();
    const { code, until: end } = await w.bots.linkComputer(w.by("ann"), botId);
    expect(Date.parse(end) - w.deps.now()).toBe(10 * MINUTE);
    const { status, body, id, who } = await w.claim(code);
    expect([status, body]).toEqual([
      200,
      { computerId: id, chat: "Team", bot: "Fred", owner: "Ann" },
    ]);
    const mine = () => w.bots.computers.list(w.by("ann"));
    // Nobody said yes on the computer yet.
    expect(await mine()).toEqual([]);
    expect(await failure(w.bots.computers.allow(w.by("ann"), id, true))).toBe(
      "You have no such computer any more.",
    );
    await w.call("computers/join", {}, who);
    expect(await mine()).toMatchObject([
      { id, name: "nuc", system: "Linux", isWaiting: true, isOn: false },
    ]);
    const waiting = { offers: [PLAN], working: [] };
    expect((await w.call("computers/wait", waiting, who)).body).toEqual({
      allowed: false,
      do: [],
    });
    // Before the yes, what it offers counts for nothing.
    expect((await mine())[0].offers).toEqual([]);
    expect(await computerById(w.db, id)).toBeUndefined();

    w.bots.computers.times.hold = 5_000;
    const held = w.call("computers/wait", waiting, who);
    await w.bots.computers.allow(w.by("ann"), id, true);
    // It waited for the yes, so it is on before it calls again.
    expect(await mine()).toMatchObject([{ id, isWaiting: false, isOn: true }]);
    expect((await held).body).toEqual({ allowed: true, do: [] });
    w.bots.computers.times.hold = 10;
    await w.call("computers/wait", waiting, who);
    expect(await mine()).toMatchObject([
      {
        id,
        isWaiting: false,
        isOn: true,
        offers: [{ id: "chatgpt", kind: "CHATGPT", ready: true, models: 1 }],
        bots: [],
      },
    ]);
    const kept = JSON.stringify(await computerById(w.db, id));
    expect(kept).not.toContain(who.split(".")[1]);
  });

  it("is off when its program ended before the yes in the app", async () => {
    const w = await withComputers();
    const { code } = await w.bots.linkComputer(w.by("ann"), await w.make());
    const { id, who } = await w.claim(code);
    await w.call("computers/join", {}, who);
    const waiting = { offers: [PLAN], working: [] };
    await w.call("computers/wait", waiting, who);
    // Nobody waits for the answer to this, so it isn't held.
    w.bots.computers.times.hold = 60_000;
    const { body } = await w.call(
      "computers/wait",
      { ...waiting, leaving: true },
      who,
    );
    expect(body).toEqual({ allowed: false, do: [] });
    const { computers } = w.bots;
    expect(await computers.allow(w.by("ann"), id, true)).toMatchObject({
      ...{ id, isWaiting: false, isOn: false },
    });
  });

  it("is only for the person whose code it was", async () => {
    const w = await withComputers();
    const botId = await w.make();
    const { code } = await w.bots.linkComputer(w.by("ann"), botId);
    const { id, who } = await w.claim(code);
    await w.call("computers/join", {}, who);
    const { computers } = w.bots;
    expect(await computers.list(w.by("olga"))).toEqual([]);
    for (const other of [w.by("olga"), { ...w.by("ann"), serverId: "x" }]) {
      expect(await failure(computers.allow(other, id, true))).toBe(
        "You have no such computer any more.",
      );
      expect(await failure(computers.remove(other, id))).not.toBeNull();
    }
    await computers.allow(w.by("ann"), id, true);
    // It never called to hear the yes.
    expect(await computers.list(w.by("ann"))).toMatchObject([{ isOn: false }]);
    expect(await failure(computers.remove(w.by("olga"), id))).toBe(
      "You have no such computer any more.",
    );
    expect(await computerById(w.db, id)).toBeDefined();
  });

  it("refuses a code that is wrong, used or replaced", async () => {
    const w = await withComputers();
    const botId = await w.make();
    const first = await w.bots.linkComputer(w.by("ann"), botId);
    const one = await w.claim(first.code);
    expect(one.status).toBe(200);
    expect((await w.claim(first.code)).body.error?.code).toBe("CODE_WRONG");
    const second = await w.bots.linkComputer(w.by("ann"), botId);
    // The one before is over, with whoever used its code.
    expect((await w.call("computers/join", {}, one.who)).status).toBe(401);
    const third = await w.bots.linkComputer(w.by("ann"), botId);
    expect((await w.claim(second.code)).status).toBe(404);
    for (const odd of [{ secretHash: "abc" }, { name: " " }]) {
      expect((await w.claim(third.code, odd)).status).toBe(400);
    }
    // What was no proper request hasn't used it up.
    expect((await w.claim(third.code)).status).toBe(200);
  });

  it("ends when nobody says yes, or somebody says no", async () => {
    const w = await withComputers();
    const botId = await w.make();
    const pending = async () => {
      const { code } = await w.bots.linkComputer(w.by("ann"), botId);
      const claimed = await w.claim(code);
      await w.call("computers/join", {}, claimed.who);
      return claimed;
    };
    const late = await pending();
    w.silence(10 * MINUTE);
    expect(
      await failure(w.bots.computers.allow(w.by("ann"), late.id, true)),
    ).not.toBeNull();
    expect(
      (await w.call("computers/wait", {}, late.who)).body.error?.code,
    ).toBe("NOT_LINKED");
    const unwanted = await pending();
    w.bots.computers.times.hold = 5_000;
    const held = w.call("computers/wait", {}, unwanted.who);
    expect(
      await w.bots.computers.allow(w.by("ann"), unwanted.id, false),
    ).toBeNull();
    expect((await held).status).toBe(401);
  });

  it("isn't for bots of others, and ends with the say of its person", async () => {
    const w = await withComputers();
    const botId = await w.make();
    expect(await failure(w.bots.linkComputer(w.by("olga"), botId))).toMatch(
      /^Ann runs this bot/,
    );
    const { code } = await w.bots.linkComputer(w.by("ann"), botId);
    w.out.add("ann");
    expect((await w.claim(code)).status).toBe(404);
  });

  it("knows no computer by a wrong secret, nor by another's", async () => {
    const w = await withComputers();
    const botId = await w.make();
    const { id, who } = await w.linked("ann", botId);
    const secret = who.split(".")[1];
    const forged = [
      "",
      id,
      `${id}.${"x".repeat(43)}`,
      `${id}.${secret}x`,
      `other.${secret}`,
    ];
    for (const one of forged) {
      for (const path of ["wait", "leave", "join", "answers/x"]) {
        const { status, body } = await w.call(`computers/${path}`, {}, one);
        expect([one, path, status, body.error?.code]).toEqual([
          one,
          path,
          401,
          "NOT_LINKED",
        ]);
      }
    }
    expect((await w.call("computers/wait", "no json", who)).status).toBe(400);
  });

  it("is over when either side ends it, and its bots have no AI", async () => {
    const w = await withComputers();
    const { botId, id, program } = await w.lentBot();
    expect(await w.shown(botId)).toMatchObject({ standing: "ON" });
    expect((await w.bots.computers.list(w.by("ann")))[0].bots).toEqual([
      "Fred",
    ]);
    await w.bots.computers.remove(w.by("ann"), id);
    await program.done;
    expect(program.last()?.body.error?.code).toBe("NOT_LINKED");
    expect(await botsOn(w.db, [id])).toEqual([]);
    expect(await w.shown(botId)).toMatchObject({
      standing: "NO_AI",
      ai: null,
      model: null,
      askers: "OWNER",
    });

    const again = await w.linked("ann", botId);
    await w.bots.setComputer(w.by("ann"), botId, again.id, OLLAMA.id);
    // Whoever has no say in the chat any more can still unlink it there.
    w.out.add("ann");
    expect((await w.call("computers/leave", {}, again.who)).status).toBe(200);
    expect(await computerById(w.db, again.id)).toBeUndefined();
    expect((await w.shown(botId)).ai).toBeNull();
  });

  it("is over for a call that is just being checked", async () => {
    const w = await withComputers();
    const { id, who, program } = await w.linked("ann", await w.make());
    await program.stop();
    vi.spyOn(w.deps, "isShutOut").mockImplementationOnce(async () => {
      await w.bots.computers.remove(w.by("ann"), id);
      return false;
    });
    const { status, body } = await w.call("computers/wait", {}, who);
    expect([status, body.error?.code]).toEqual([401, "NOT_LINKED"]);
  });

  it("allows so many and no more", async () => {
    const w = await withComputers();
    const botId = await w.make();
    for (let i = 0; i < 5; i += 1) await w.linked("ann", botId);
    expect(await failure(w.bots.linkComputer(w.by("ann"), botId))).toMatch(
      /at most 5 computers/,
    );
  });

  it("goes with its chat", async () => {
    const w = await withComputers();
    const { id, program } = await w.lentBot();
    await program.stop();
    w.world.gone = true;
    await w.bots.tidy();
    expect(await computerById(w.db, id)).toBeUndefined();
  });

  it("forgets what a computer says about itself that can't be", async () => {
    const w = await withComputers();
    const botId = await w.make();
    const models = Array.from({ length: 80 }, (_, i) => ({ id: `m${i}` }));
    const { id } = await w.linked("ann", botId, undefined, [
      { ...OLLAMA, title: "  Olla\nma ", models },
      { ...OLLAMA, title: "twice" },
      { ...PLAN, id: "no such id" },
      { ...PLAN, id: "x", kind: "ANTHROPIC" },
      "nothing",
    ]);
    await until(() => w.bots.computers.offerOf(id, OLLAMA.id) !== null);
    const [{ offers }] = await w.bots.computers.list(w.by("ann"));
    expect(offers).toEqual([
      {
        id: OLLAMA.id,
        kind: "LOCAL",
        title: "Olla ma",
        ready: true,
        problem: null,
        models: 50,
      },
    ]);
  });
});
