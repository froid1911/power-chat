/** What a bot does when a webhook writes: who sets it up, and when it stands still. */
import { describe, expect, it, vi } from "vitest";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { AN_HOUR_MS, GATHER_MS } from "../events/gathering.js";
import { Engine } from "./engine.js";
import { said, SETTINGS } from "./stand-in.js";
import { setUp } from "./stand-in-triggers.js";
import { askedBy } from "./store.js";
import type { TriggersBy } from "./triggers.js";

const { actions } = ChatServer;

const codeOf = async (task: Promise<unknown>) => {
  try {
    await task;
    return "none";
  } catch (error) {
    return (error as { extensions?: { code?: string } }).extensions?.code;
  }
};

const SEALS = {
  ADDRESS: "hook1",
  CHANNEL: "general-id",
  SIGNATURE: "",
  OWNER: "",
};

describe("what comes in", () => {
  it("is answered once, under the last of it", async () => {
    const { save, comeIn, later, answers, one, asked, botId } = await setUp();
    await save();
    await comeIn("hook1", "web-1 is down");
    const last = await comeIn("hook1", "web-2 is down");
    await later();
    await later();
    expect(asked).toHaveLength(1);
    expect(answers()).toMatchObject([
      { content: "Hello!", replyTo: { id: last }, channelId: "general-id" },
    ]);
    expect(await one()).toMatchObject({
      state: "ON",
      running: false,
      lastResult: "ANSWERED",
      lastMessageId: answers()[0].id,
      spentTodayUsd: 0.01,
      botId: `bot:${botId}`,
      webhookName: "Grafana",
    });
  });

  it("is nothing for another webhook, or for a chat without triggers", async () => {
    const { save, makeHook, comeIn, later, asked } = await setUp();
    makeHook({ id: "other" });
    await save();
    await comeIn("other", "Nothing to do with it");
    await later();
    expect(asked).toEqual([]);
  });

  it("says nothing where the bot finds nothing to say", async () => {
    const { save, comeIn, later, answers, one, world } = await setUp();
    world.think = async ({ call }) => {
      await call("say_nothing", { reason: "It is fine" });
      return { ...said(""), endedBy: "TOOL" };
    };
    await save();
    await comeIn("hook1", "Resolved");
    await later();
    expect(answers()).toEqual([]);
    expect(await one()).toMatchObject({ lastResult: "SILENT", state: "ON" });
  });

  it("can stay silent, too, where its AI can't use tools", async () => {
    const { save, comeIn, later, answers, one, world, asked, given, db } =
      await setUp();
    await db.updateTable("bots").set({ uses_tools: false }).execute();
    await save();
    world.think = () => Promise.resolve(said("`say_nothing`"));
    await comeIn("hook1", "Resolved");
    await later();
    expect(asked[0].tools).toEqual([]);
    expect(given()).toContain("write only say_nothing");
    expect(answers()).toEqual([]);
    expect(await one()).toMatchObject({ lastResult: "SILENT", state: "ON" });
    world.think = () => Promise.resolve(said("say_nothing isn't a command"));
    await comeIn("hook1", "Is say_nothing a command?");
    await later();
    expect(answers()).toHaveLength(1);
    // Words in any script are an answer.
    for (const [at, words] of ["Диск заполнен.", "磁盘已满。"].entries()) {
      world.think = () => Promise.resolve(said(`${words} say_nothing`));
      await comeIn("hook1", `Disk full ${at}`);
      await later();
      expect(answers()).toHaveLength(at + 2);
    }
  });

  it("counts for the bot's money, and not as a question of its maker", async () => {
    const { save, comeIn, later, bots, by, db, deps, runs, botId } =
      await setUp();
    await save();
    await comeIn("hook1", "web-1 is down");
    await later();
    const [bot] = await bots.list(by("ann"));
    expect(bot).toMatchObject({ spentTodayUsd: 0.01, questionsToday: 0 });
    expect(await askedBy(db, botId, "ann", deps.now())).toEqual({
      today: 0,
      waiting: 0,
    });
    expect(await runs(botId)).toMatchObject([{ askerId: "ann" }]);
  });
});

describe("setting it up", () => {
  it("is for administrators who are proven to be one", async () => {
    const { save, as, world } = await setUp();
    expect(await codeOf(save({}, as("cleo")))).toBe("FORBIDDEN");
    expect(await codeOf(save({}, as("ann", false)))).toBe("SIGN_IN_REQUIRED");
    world.provesPeople = false;
    expect(await codeOf(save())).toBe("NEEDS_SIGN_IN");
    world.provesPeople = true;
    world.hasWebhooks = false;
    expect(await codeOf(save())).toBe("WEBHOOKS_OFF");
  });

  it("is for whoever may ask the bot themselves", async () => {
    const { save, as, bots, by, botId } = await setUp();
    const settings = { ...SETTINGS, model: "maker/model", askers: "OWNER" };
    await bots.save(by("ann"), botId, settings as never);
    expect(await codeOf(save({}, as("olga")))).toBe("FORBIDDEN");
    expect(await codeOf(save())).toBe("none");
  });

  it("notes nothing where nobody is proven to be who they say", async () => {
    const { save, world, comeIn, eventsDb } = await setUp();
    await save();
    world.provesPeople = false;
    await comeIn("hook1", "web-1 is down");
    expect(await eventsDb.selectFrom("events").selectAll().execute()).toEqual(
      [],
    );
  });

  it("needs a webhook of this chat, where the bot answers", async () => {
    const { save, makeHook } = await setUp();
    makeHook({ id: "theirs", serverId: "others" });
    makeHook({ id: "ops", channelId: "ops-id" });
    expect(await codeOf(save({ webhookId: "none" }))).toBe("WEBHOOK_NOT_FOUND");
    expect(await codeOf(save({ webhookId: "theirs" }))).toBe(
      "WEBHOOK_NOT_FOUND",
    );
    expect(await codeOf(save({ webhookId: "ops" }))).toBe("FORBIDDEN");
  });

  it("takes only what makes sense", async () => {
    const { save } = await setUp();
    expect(await codeOf(save({ title: " " }))).toBe("INVALID");
    expect(await codeOf(save({ title: "x".repeat(61) }))).toBe("INVALID");
    expect(await codeOf(save({ task: "" }))).toBe("INVALID");
    expect(await codeOf(save({ task: "x".repeat(1001) }))).toBe("INVALID");
    for (const dailyLimitUsd of [0, 0.05, 101, NaN, -1]) {
      expect(await codeOf(save({ dailyLimitUsd }))).toBe("INVALID_LIMIT");
    }
    expect(await codeOf(save({ botId: "none" }))).toBe("BOT_NOT_FOUND");
    for (let i = 0; i < 10; i++) await save();
    expect(await codeOf(save())).toBe("TOO_MANY_TRIGGERS");
  });

  it("changes one, for whoever changed it last", async () => {
    const { save, one, as, comeIn, later, runs, botId, given, eventsDb } =
      await setUp();
    const { id } = await save();
    await comeIn("hook1", "For what it did before");
    await save({ id, task: "Only say how bad it is." }, as("olga"));
    expect(await one()).toMatchObject({ madeBy: "olga", id });
    await comeIn("hook1", "web-1 is down");
    await later();
    expect(await runs(botId)).toMatchObject([{ askerId: "olga" }]);
    expect(given()).toContain("Only say how bad it is.");
    expect(given()).not.toContain("what to do first");
    // As for one that goes on: nothing old.
    expect(
      await eventsDb.selectFrom("events").selectAll().execute(),
    ).toHaveLength(1);
  });

  it("can't touch another chat's", async () => {
    const { save, bots, as, one } = await setUp();
    const { id } = await save();
    const theirs = { ...as("ann"), serverId: "others" };
    expect(await codeOf(bots.triggers.pause(theirs, id, true))).toBe(
      "TRIGGER_NOT_FOUND",
    );
    expect(await bots.triggers.remove(theirs, id)).toBe(false);
    expect(await bots.triggers.list(theirs, null)).toEqual([]);
    expect(await one()).toMatchObject({ state: "ON" });
  });
});

describe("it stands still", () => {
  type Office = Awaited<ReturnType<typeof setUp>>;
  const no: Array<[string, (of: Office) => unknown, RegExp]> = [
    [
      "when who set it up is no administrator any more",
      ({ change }) =>
        change([actions.unassignRole({ memberId: "olga", roleId: "admin" })]),
      /Olga set it up and is no administrator any more/,
    ],
    [
      "when who set it up has left",
      ({ change }) => change([actions.removeMember({ id: "olga" })]),
      /Olga set it up and isn't in the chat any more/,
    ],
    [
      "when who set it up is banned",
      ({ out }) => out.add("olga"),
      /isn't in the chat any more/,
    ],
    [
      "when who set it up may not ask the bot any more",
      async ({ bots, by, botId }) => {
        const settings = { ...SETTINGS, model: "maker/model", askers: "OWNER" };
        await bots.save(by("ann"), botId, settings as never);
      },
      /Olga may not ask this bot/,
    ],
    [
      "when the bot is paused",
      ({ bots, by, botId }) => bots.pause(by("ann"), botId, true),
      /The bot is paused/,
    ],
    [
      "when the bot is told to be quiet there",
      ({ bots, by, botId }) => bots.quiet(by("ann"), botId, "general-id", true),
      /told to be quiet/,
    ],
    [
      "when the bot is taken out of the channel",
      ({ bots, by, botId }) =>
        bots.removeChannel(by("ann"), botId, "general-id"),
      /isn't in this channel/,
    ],
    [
      "when the webhook is paused",
      ({ makeHook }) => makeHook({ id: "hook1", standing: "PAUSED" }),
      /The webhook is paused/,
    ],
    [
      "when the webhook's owner is no administrator any more",
      ({ makeHook }) => makeHook({ id: "hook1", standing: "MAKER_GONE" }),
      /responsible for the webhook/,
    ],
    [
      "when the webhook is deleted",
      ({ hooks }) => hooks.delete("hook1"),
      /The webhook was deleted/,
    ],
    [
      "when it isn't checked who is writing",
      ({ world }) => (world.provesPeople = false),
      /doesn't check who is writing/,
    ],
    ...(["ADDRESS", "SIGNATURE", "OWNER"] as const).map(
      (part): [string, (of: Office) => unknown, RegExp] => [
        `when the webhook got another ${part.toLowerCase()}`,
        ({ makeHook, hooks }) => {
          const seals = { ...hooks.get("hook1")!.seals, [part]: "another" };
          makeHook({ id: "hook1", seals });
        },
        new RegExp(`has another ${part.toLowerCase()} since Olga`),
      ],
    ),
    [
      "when the webhook got another channel",
      ({ makeHook }) => makeHook({ id: "hook1", channelId: "help-id" }),
      /has another channel since Olga/,
    ],
  ];

  it.each(no)("%s, and says so", async (_, change, why) => {
    const of = await setUp();
    const { save, comeIn, later, asked, one, answers, as } = of;
    await save({}, as("olga"));
    await change(of);
    await comeIn("hook1", "web-1 is down");
    await later();
    expect(asked).toEqual([]);
    expect(answers().filter(({ replyTo }) => replyTo)).toEqual([]);
    expect(await one()).toMatchObject({
      state: "PAUSED",
      pausedWhy: expect.stringMatching(why) as string,
    });
  });

  it.each(no)(
    "%s while the bot thinks, and nothing is posted",
    async (_, change) => {
      const of = await setUp();
      const { save, comeIn, later, asked, world, answers, as } = of;
      await save({}, as("olga"));
      world.think = async () => {
        await change(of);
        return said("A secret");
      };
      await comeIn("hook1", "web-1 is down");
      await later();
      expect(asked).toHaveLength(1);
      expect(answers().map(({ content }) => content)).not.toContain("A secret");
    },
  );

  it("begins with nothing old once it goes on, for who said so", async () => {
    const { save, comeIn, later, asked, one, bots, as, makeHook, given } =
      await setUp();
    const { id } = await save({}, as("olga"));
    await comeIn("hook1", "Before the change");
    makeHook({ id: "hook1", channelId: "help-id" });
    expect(await one()).toMatchObject({
      channelId: "general-id",
      movesTo: "help-id",
    });
    await bots.triggers.pause(as("ann"), id, false);
    expect(await one()).toMatchObject({
      state: "ON",
      madeBy: "ann",
      channelId: "help-id",
      movesTo: null,
    });
    await later();
    expect(asked).toEqual([]);
    await comeIn("hook1", "After it");
    await later();
    expect(asked).toHaveLength(1);
    expect(given()).toContain("After it");
  });

  it.each([
    [
      "goes on",
      async ({ bots, as, makeHook }: Office, id: string) => {
        makeHook({ id: "hook1", seals: { ...SEALS, ADDRESS: "new" } });
        await bots.triggers.pause(as("ann"), id, false);
      },
    ],
    [
      "is for another webhook",
      async ({ save, makeHook }: Office, id: string) => {
        makeHook({ id: "hook2" });
        await save({ id, webhookId: "hook2" });
      },
    ],
  ])("ends what had begun with something old once it %s", async (_, yes) => {
    const of = await setUp();
    const { save, comeIn, later, asked, world, answers } = of;
    const { id } = await save();
    // At work on it when somebody says yes to something else.
    world.think = async () => {
      await yes(of, id);
      return said("What the old one wants");
    };
    await comeIn("hook1", "By whoever has the old address");
    await later();
    expect(asked).toHaveLength(1);
    expect(answers()).toEqual([]);
    expect(await of.one()).toMatchObject({ state: "ON", running: false });
  });

  it("begins with no batch that waited from before that", async () => {
    const of = await setUp();
    const { save, comeIn, later, asked, eventsDb, as, bots, makeHook } = of;
    const { id } = await save();
    await comeIn("hook1", "By whoever has the old address");
    // The bot can't begin, so its batch stays open.
    const starting = vi
      .spyOn(Engine.prototype, "startEvent")
      .mockResolvedValue("LATER");
    await later();
    const open = () =>
      eventsDb.selectFrom("event_batches").select("state").execute();
    expect(await open()).toEqual([{ state: "OPEN" }]);
    starting.mockRestore();
    makeHook({ id: "hook1", seals: { ...SEALS, ADDRESS: "new" } });
    await bots.triggers.pause(as("ann"), id, false);
    await later();
    expect(asked).toEqual([]);
  });

  it("does nothing with what the old webhook writes while it is changed", async () => {
    const {
      save,
      comeIn,
      later,
      asked,
      makeHook,
      gathering,
      given,
      runs,
      botId,
    } = await setUp();
    const { id } = await save();
    makeHook({ id: "hook2" });
    const drop = gathering.drop.bind(gathering);
    vi.spyOn(gathering, "drop").mockImplementationOnce(async (...of) => {
      await drop(...of);
      await comeIn("hook1", "Just before the change");
    });
    await save({ id, webhookId: "hook2" });
    await later();
    expect(asked).toEqual([]);
    const [{ reason }] = await runs(botId);
    expect(reason).toBe("Another webhook was chosen meanwhile.");
    await comeIn("hook2", "web-1 is down");
    await later();
    expect(asked).toHaveLength(1);
    expect(given()).toContain("web-1 is down");
  });

  it("goes on only by a proven administrator, and only if it can", async () => {
    const { save, bots, as, by, botId } = await setUp();
    const { id } = await save();
    const goOn = (who: TriggersBy) => bots.triggers.pause(who, id, false);
    expect(await codeOf(goOn(as("cleo")))).toBe("FORBIDDEN");
    expect(await codeOf(goOn(as("ann", false)))).toBe("SIGN_IN_REQUIRED");
    await bots.pause(by("ann"), botId, true);
    expect(await codeOf(goOn(as("ann")))).toBe("CANT_GO_ON");
  });

  it("is noted before the webhook changes, whatever becomes of that", async () => {
    const { save, bots, one, comeIn, later, asked, as } = await setUp();
    const { id } = await save();
    await bots.hookChanging("hook1", "ADDRESS");
    await bots.hookChanging("hook1", "OWNER");
    expect(await one()).toMatchObject({
      state: "PAUSED",
      pausedWhy: expect.stringContaining(
        "another address and another owner",
      ) as string,
    });
    await comeIn("hook1", "By whoever has the address now");
    await later();
    expect(asked).toEqual([]);
    await bots.triggers.pause(as("ann"), id, false);
    expect(await one()).toMatchObject({ state: "ON", pausedWhy: null });
  });

  it("when somebody pauses it, and stays so when it is changed", async () => {
    const { save, bots, as, one, comeIn, later, asked } = await setUp();
    const { id } = await save();
    await comeIn("hook1", "web-1 is down");
    await bots.triggers.pause(as("olga", false), id, true);
    await later();
    await save({ id, title: "Other" });
    expect(await one()).toMatchObject({
      state: "PAUSED",
      pausedWhy: "Olga paused it.",
      title: "Other",
    });
    await comeIn("hook1", "web-2 is down");
    await later();
    expect(asked).toEqual([]);
  });

  it("no longer, once it is deleted", async () => {
    const { save, bots, as, comeIn, later, asked, eventsDb } = await setUp();
    const { id } = await save();
    await comeIn("hook1", "web-1 is down");
    expect(await codeOf(bots.triggers.remove(as("cleo"), id))).toBe(
      "FORBIDDEN",
    );
    expect(await bots.triggers.remove(as("ann"), id)).toBe(true);
    await later();
    expect(asked).toEqual([]);
    expect(await eventsDb.selectFrom("events").selectAll().execute()).toEqual(
      [],
    );
    expect(await bots.triggers.remove(as("ann"), id)).toBe(false);
  });

  it("goes with its bot", async () => {
    const { save, bots, as, by, botId } = await setUp();
    await save();
    await bots.remove(by("ann"), botId);
    expect(await bots.triggers.list(as("ann"), null)).toEqual([]);
  });
});

describe("limits", () => {
  it("lets one thing start six runs an hour", async () => {
    const { save, comeIn, later, asked } = await setUp();
    await save();
    for (let i = 0; i < 9; i++) {
      await comeIn("hook1", `web-${i} is down`);
      await later();
    }
    expect(asked).toHaveLength(6);
    await later(AN_HOUR_MS);
    await comeIn("hook1", "Still down");
    await later();
    expect(asked).toHaveLength(7);
  });

  it("works on one at a time", async () => {
    const { save, comeIn, asked, world, pass, gathering, bots, later } =
      await setUp();
    let go = () => undefined as void;
    world.think = () =>
      new Promise((done) => {
        go = () => done(said("Hello!"));
      });
    await save();
    await comeIn("hook1", "One");
    pass(GATHER_MS);
    await gathering.look();
    await comeIn("hook1", "Two");
    pass(GATHER_MS);
    await gathering.look();
    await gathering.look();
    await expect.poll(() => asked.length).toBe(1);
    go();
    await bots.settled();
    world.think = () => Promise.resolve(said("Hello!"));
    await later(0);
    expect(asked).toHaveLength(2);
  });

  it("spends no more than its own money in a day", async () => {
    const { save, comeIn, later, asked, world, one, eventsDb } = await setUp();
    await save({ dailyLimitUsd: 0.1 });
    const given: number[] = [];
    world.think = ({ maxCostUsd }) => {
      given.push(maxCostUsd);
      return Promise.resolve(said("Hello!", 0.06));
    };
    for (let i = 0; i < 4; i++) {
      await comeIn("hook1", `web-${i} is down`);
      await later();
    }
    expect(asked).toHaveLength(2);
    // What the AI hears it may spend is what is left of it.
    expect(given[0]).toBeCloseTo(0.1 / 1.25);
    expect(given[1]).toBeCloseTo(0.04 / 1.25);
    // What came since waits. It isn't refused, so nothing is lost by it.
    expect(await one()).toMatchObject({
      ...{ spentTodayUsd: 0.12, state: "ON", lastResult: "ANSWERED" },
    });
    expect(
      await eventsDb
        .selectFrom("events")
        .selectAll()
        .where("batch_id", "is", null)
        .execute(),
    ).toHaveLength(2);
    // The next day it goes on, without what is too old by then.
    await later(14 * AN_HOUR_MS);
    expect(asked).toHaveLength(2);
    await comeIn("hook1", "web-9 is down");
    await later();
    expect(asked).toHaveLength(3);
  });

  it("waits while the bot itself has no money", async () => {
    const { save, comeIn, later, asked, bots, by, botId, world, ask } =
      await setUp();
    await save();
    const settings = { ...SETTINGS, model: "maker/model" };
    await bots.save(by("ann"), botId, { ...settings, dailyLimitUsd: 0.1 });
    world.think = () => Promise.resolve(said("Hello!", 0.1));
    await ask("general-id", "cleo", "@Fred what is new?");
    await comeIn("hook1", "web-1 is down");
    await later();
    expect(asked).toHaveLength(1);
    await bots.save(by("ann"), botId, settings);
    await later();
    expect(asked).toHaveLength(2);
  });

  it("waits while the bot has too much to do, and loses nothing", async () => {
    const { save, comeIn, later, asked, one, bots } = await setUp();
    await save();
    const engine = Reflect.get(bots, "engine") as { waiting: unknown };
    const { waiting } = engine;
    engine.waiting = { length: 1000 };
    await comeIn("hook1", "web-1 is down");
    await later();
    expect(await one()).toMatchObject({ lastResult: null });
    engine.waiting = waiting;
    await later(1000);
    expect(asked).toHaveLength(1);
    expect(await one()).toMatchObject({ lastResult: "ANSWERED" });
  });

  it("pauses it after three failures in a row, and says so once", async () => {
    const { save, comeIn, later, asked, world, one, posts, bots, as } =
      await setUp();
    const { id } = await save({ title: "Alerts for @everyone" });
    const fail = () =>
      Promise.resolve({
        ...said(""),
        ok: false as const,
        reason: "BUSY" as const,
        message: "Overloaded: internal words of the company",
      });
    world.think = () => fail();
    const comes = async () => {
      await comeIn("hook1", "web-1 is down");
      await later();
    };
    await comes();
    await comes();
    expect(posts).toEqual([]);
    // One that works in between, and it counts anew.
    world.think = () => Promise.resolve(said("Hello!"));
    await comes();
    world.think = () => fail();
    for (let i = 0; i < 4; i++) await comes();
    expect(asked).toHaveLength(6);
    expect(await one()).toMatchObject({
      state: "PAUSED",
      lastResult: "FAILED",
      pausedWhy: expect.stringContaining("3 times in a row") as string,
    });
    const [, notice, ...more] = posts;
    expect(more).toEqual([]);
    expect(notice.content).toContain("I have paused");
    expect(notice.content).not.toMatch(/internal words|@everyone/);
    await bots.triggers.pause(as("ann"), id, false);
    expect(await one()).toMatchObject({ state: "ON" });
    await later(AN_HOUR_MS);
    await comes();
    expect(await one()).toMatchObject({ state: "ON" });
  });
});
