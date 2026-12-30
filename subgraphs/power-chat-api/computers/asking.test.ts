import { afterEach, describe, expect, it, vi } from "vitest";
import { refuses, says, wants } from "../bot-ai/stand-in.js";
import { START } from "../bots/stand-in.js";
import { entriesOf, tasksWhere } from "../bots/task-store.js";
import { computerById } from "./store.js";
import {
  failure,
  OLLAMA,
  PLAN,
  planSays,
  type Think,
  until,
  withComputers,
} from "./stand-in.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const OFF =
  "I think on Ann's computer, and it is off right now. Ask me again when it is on.";
const never = () => new Promise<never>(() => undefined);

describe("a question to a bot on a computer", () => {
  it("goes through ChatGPT's plan and costs nothing", async () => {
    const w = await withComputers();
    const { botId, program } = await w.lentBot(PLAN, () =>
      planSays("From my own plan."),
    );
    await w.ask("general-id", "ann", "@Fred hi");
    expect(w.contents()).toEqual(["From my own plan."]);
    const [order] = program.seen;
    expect(order).toMatchObject({
      kind: "ASK",
      offer: "chatgpt",
      body: { model: "gpt-7-sol", stream: true, store: false },
    });
    const { body } = order as { body: Record<string, unknown> };
    for (const field of [
      "max_output_tokens",
      "prompt_cache_key",
      "temperature",
      "provider",
      "usage",
    ]) {
      expect(body).not.toHaveProperty(field);
    }
    expect(await w.runs(botId)).toMatchObject([
      { result: "ANSWERED", costUsd: 0 },
    ]);
  });

  it("uses tools of the chat over several steps, with a local model", async () => {
    const w = await withComputers();
    const answers = [
      wants([["search_messages", '{"words":"offer"}']], 0),
      says("Two offers.", 0),
    ];
    const think = vi.fn<Think>(() => answers.shift() ?? says("?"));
    const { program } = await w.lentBot(OLLAMA, think);
    await w.saved((await w.bots.list(w.by("ann")))[0].id, {
      askers: "EVERYONE",
    });
    await w.ask("general-id", "cleo", "@Fred how many offers?");
    expect(w.contents()).toEqual(["Two offers."]);
    expect(program.seen).toHaveLength(2);
    const second = program.seen[1] as { body: { messages: object[] } };
    expect(second.body.messages.at(-1)).toMatchObject({ role: "tool" });
    expect(second.body).not.toHaveProperty("max_completion_tokens");
  });

  it("offers no tools to a model that can't use any", async () => {
    const w = await withComputers();
    const { botId, program } = await w.lentBot(OLLAMA, () => says("Yes.", 0));
    const models = await w.bots.models(w.by("ann"), "LOCAL", botId);
    expect(models).toMatchObject([
      { id: "qwen4:14b", usesTools: true, free: true, perAnswerUsd: 0 },
      { id: "gemma4:2b", usesTools: false, readsPictures: false },
    ]);
    await w.saved(botId, { model: "gemma4:2b" });
    await w.ask("general-id", "ann", "@Fred are you there?");
    expect(w.contents()).toEqual(["Yes."]);
    expect(program.seen[0]).not.toHaveProperty("body.tools");
  });

  it("puts nothing of it into a log", async () => {
    const said = (["log", "info", "warn", "error", "debug"] as const).map(
      (name) => vi.spyOn(console, name).mockImplementation(() => undefined),
    );
    const w = await withComputers();
    await w.lentBot(PLAN, () => [
      { status: 200, text: "data: SECRET-ANSWER\n\n" },
      {
        done: true,
        failure: { code: "REFUSED", message: "SECRET-WORDS" },
      },
    ]);
    await w.ask("general-id", "ann", "@Fred SECRET-QUESTION");
    const all = JSON.stringify([
      w.warnings,
      ...said.map(({ mock }) => mock.calls),
      await w.runs((await w.bots.list(w.by("ann")))[0].id),
      w.contents(),
    ]);
    expect(all).not.toMatch(/SECRET-(ANSWER|WORDS|QUESTION)/);
    vi.restoreAllMocks();
  });

  it("stops there when it is stopped here", async () => {
    const w = await withComputers();
    const { botId, program } = await w.lentBot(PLAN, never);
    w.post("general-id", "ann", "@Fred think long");
    await until(() => program.seen.length === 1);
    const [run] = await w.bots.runs(w.by("ann"), botId, null);
    await w.bots.stopRun(w.by("ann"), run.id);
    await w.bots.settled();
    await until(() => program.stopped.length === 1);
    expect(program.stopped).toEqual([program.seen[0].id]);
    const late = await w.call(
      `computers/answers/${program.seen[0].id}`,
      { seq: 0, status: 200, text: "x" },
      program.who,
    );
    expect(late.body).toEqual({ stop: true });
  });

  it("isn't answered by another computer", async () => {
    const w = await withComputers();
    const { botId, program } = await w.lentBot(PLAN, never);
    const other = await w.linked("ann", botId);
    w.post("general-id", "ann", "@Fred who are you?");
    await until(() => program.seen.length === 1);
    const forged = await w.call(
      `computers/answers/${program.seen[0].id}`,
      { seq: 0, status: 200, text: "data: forged\n\n", done: true },
      other.who,
    );
    expect(forged.body).toEqual({ stop: true });
    expect(w.posts).toEqual([]);
  });
});

describe("who may ask", () => {
  it("a plan: its owner alone, whatever the settings say", async () => {
    const w = await withComputers();
    const { botId, program } = await w.lentBot(PLAN);
    const wide = {
      askers: "EVERYONE",
      directAskers: "PEOPLE",
      directAskerIds: ["cleo"],
    };
    expect(await w.saved(botId, wide)).toMatchObject({
      askers: "OWNER",
      directAskers: "OWNER",
      directAskerIds: [],
    });
    // Kept, so that it doesn't open up with another AI later.
    expect(
      await w.db
        .selectFrom("bots")
        .select(["askers", "direct_askers"])
        .executeTakeFirst(),
    ).toEqual({ askers: "OWNER", direct_askers: "OWNER" });
    // Not even with something else in the database.
    await w.db
      .updateTable("bots")
      .set({ askers: "EVERYONE", direct_askers: "EVERYONE" })
      .execute();
    expect(await w.shown(botId)).toMatchObject({
      askers: "OWNER",
      directAskers: "OWNER",
    });
    expect(await w.face("cleo")).toMatchObject({
      mayAsk: false,
      directMessages: false,
    });
    await w.db
      .updateTable("bots")
      .set({ direct_askers: "PEOPLE", direct_asker_ids: '["cleo"]' })
      .execute();
    expect(await w.face("cleo")).toMatchObject({ directMessages: false });
    w.makeGroup("group", "ann", "cleo", `bot:${botId}`);
    for (const who of ["cleo", "olga"]) {
      await w.ask("general-id", who, "@Fred hi");
      await w.ask("group", who, "@Fred hi");
      await w.ask(w.talk(who, botId), who, "hi");
      expect(
        await failure(w.bots.tryOut(w.by(who), botId, "hi", null)),
      ).not.toBe(null);
    }
    expect(program.seen).toEqual([]);
    expect(w.contents().join()).not.toContain("From my own plan.");
    await w.ask(w.talk("ann", botId), "ann", "hi");
    expect(w.contents().at(-1)).toBe("From my own plan.");
  });

  it("a local model: its owner at first, and only they let in more", async () => {
    const w = await withComputers();
    const { botId } = await w.lentBot(OLLAMA, () => says("Hi.", 0));
    expect(await w.shown(botId)).toMatchObject({
      askers: "OWNER",
      directAskers: "OWNER",
    });
    for (const wide of [
      { askers: "EVERYONE" },
      { askers: "PEOPLE", askerIds: ["cleo"] },
      { directAskers: "EVERYONE" },
    ]) {
      expect(await failure(w.saved(botId, wide, "olga"))).toMatch(
        /^Only Ann, whose computer it is, can let more people/,
      );
    }
    expect(
      await failure(w.saved(botId, { model: "gemma4:2b" }, "olga")),
    ).toMatch(/^Only Ann/);
    // The rest is for every administrator, and so is letting in fewer.
    await w.saved(botId, { purpose: "Something else" }, "olga");
    await w.saved(botId, { askers: "EVERYONE" });
    await w.ask("general-id", "cleo", "@Fred hi");
    expect(w.contents()).toEqual(["Hi."]);
    // In more channels, more people would ask it.
    const add = (who: string) =>
      failure(
        w.bots.setChannel(w.by(who), botId, "help-id", "MENTIONED", false),
      );
    expect(await add("olga")).toMatch(/only Ann can add it/);
    expect(await add("ann")).toBeNull();
    await w.saved(botId, { askers: "OWNER" }, "olga");
    expect((await w.shown(botId)).askers).toBe("OWNER");
  });

  it("a local model: naming people lets in nobody who was kept out", async () => {
    const w = await withComputers();
    const { botId } = await w.lentBot(OLLAMA, () => says("Hi.", 0));
    const name = (who: string) =>
      failure(
        w.saved(
          botId,
          { directAskers: "PEOPLE", directAskerIds: [who] },
          "olga",
        ),
      );
    // "Everyone" are those who may ask it in a channel: here, only Ann.
    await w.saved(botId, { directAskers: "EVERYONE" });
    expect(await name("cleo")).toMatch(/^Only Ann/);
    expect(await name("olga")).toMatch(/^Only Ann/);
    expect((await w.shown(botId)).directAskers).toBe("EVERYONE");
    // Those who may write to it already can be named, which lets in fewer.
    await w.saved(botId, { askers: "PEOPLE", askerIds: ["cleo"] });
    expect(await name("dan")).toMatch(/^Only Ann/);
    expect(await name("cleo")).toBeNull();
    expect(await w.shown(botId)).toMatchObject({
      directAskers: "PEOPLE",
      directAskerIds: ["cleo"],
    });
  });

  it("nobody, once somebody else runs the bot", async () => {
    const w = await withComputers();
    const { botId, id, program } = await w.lentBot(OLLAMA);
    await w.saved(botId, { askers: "EVERYONE" });
    await w.bots.pause(w.by("ann"), botId, true);
    await w.bots.pause(w.by("olga"), botId, false);
    expect(await w.shown(botId)).toMatchObject({
      ownerName: "Olga",
      standing: "NO_AI",
      ai: null,
    });
    await w.ask("general-id", "olga", "@Fred hi");
    expect(program.seen).toEqual([]);
    expect(
      await failure(w.bots.setComputer(w.by("olga"), botId, id, OLLAMA.id)),
    ).toBe("You have no such computer any more.");
    expect(
      await failure(w.bots.setComputer(w.by("ann"), botId, id, OLLAMA.id)),
    ).toMatch(/^Olga runs this bot/);
    // Back with Ann it still has none, until she chooses it again.
    await w.bots.pause(w.by("olga"), botId, true);
    await w.bots.pause(w.by("ann"), botId, false);
    expect((await w.shown(botId)).ai).toBeNull();
  });

  it("nobody, by a bot's row that points at another's computer", async () => {
    const w = await withComputers();
    const { id, program } = await w.lentBot(OLLAMA);
    await w.db
      .updateTable("bots")
      .set({ owner: "olga", askers: "EVERYONE" })
      .execute();
    await w.ask("general-id", "olga", "@Fred hi");
    expect(program.seen).toEqual([]);
    expect(await computerById(w.db, id)).toBeDefined();
  });

  it("nobody, while its owner is out or no administrator", async () => {
    const w = await withComputers();
    const { botId, program } = await w.lentBot(OLLAMA, never);
    await w.saved(botId, { askers: "EVERYONE" });
    w.post("general-id", "cleo", "@Fred hi");
    await until(() => program.seen.length === 1);
    w.out.add("ann");
    const { id } = program.seen[0];
    const answer = await w.call(
      `computers/answers/${id}`,
      { seq: 0, status: 200, text: "data: x\n\n" },
      program.who,
    );
    expect(answer).toMatchObject({
      status: 403,
      body: { error: { code: "OWNER_OUT" } },
    });
    await w.bots.settled();
    expect((await w.call("computers/wait", {}, program.who)).status).toBe(403);
    await w.ask("general-id", "cleo", "@Fred hi again");
    expect(program.seen.filter(({ kind }) => kind === "ASK")).toHaveLength(1);
    // The link stays: they may come back.
    w.out.delete("ann");
    w.bots.computers.times.hold = 5;
    expect((await w.call("computers/wait", {}, program.who)).status).toBe(200);
  });

  it("tells others the name of the computer, and nothing else of it", async () => {
    const w = await withComputers();
    const { botId, id } = await w.lentBot(PLAN);
    const ofOlga = (await w.shown(botId, "olga")).ai?.computer;
    expect(ofOlga).toEqual({
      id,
      name: "nuc",
      ownerName: "Ann",
      isOn: true,
      isMine: false,
      offerId: null,
      title: null,
      ready: null,
      problem: null,
    });
    expect((await w.shown(botId)).ai?.computer).toMatchObject({
      isMine: true,
      offerId: "chatgpt",
      title: "ChatGPT Plus",
      ready: true,
    });
    expect(
      await failure(w.bots.models(w.by("olga"), "CHATGPT", botId)),
    ).toMatch(/^Only Ann/);
    expect(await w.face("cleo")).toMatchObject({
      textsGoTo: "OpenAI, through Ann's computer and ChatGPT plan",
      modelName: "GPT-7 Sol",
    });
  });

  it("takes what needs a company off, and a key takes the computer off", async () => {
    const w = await withComputers();
    const { botId } = await w.lentBot(PLAN);
    expect(await w.shown(botId)).toMatchObject({
      strictPrivacy: false,
      makesPictures: false,
      ai: { provider: "CHATGPT", keyHint: "" },
    });
    expect(
      await failure(w.bots.setKey(w.by("ann"), botId, "LOCAL", "good")),
    ).toMatch(/needs a linked computer/);
    await w.bots.setKey(w.by("ann"), botId, "OPENROUTER", "good-key");
    const bot = await w.shown(botId);
    expect(bot).toMatchObject({
      strictPrivacy: true,
      makesPictures: true,
      model: null,
      ai: { provider: "OPENROUTER", computer: null },
    });
  });
});

describe("a computer that is off", () => {
  it("is said before a question, and in the answer to one", async () => {
    const w = await withComputers();
    const { botId, program } = await w.lentBot(PLAN);
    await program.stop();
    w.silence(MINUTE);
    expect((await w.shown(botId)).standing).toBe("COMPUTER_OFF");
    expect(await w.face("ann")).toMatchObject({
      awake: false,
      awayWhy: "It thinks on Ann's computer “nuc”, and that is off now.",
    });
    await w.ask("general-id", "ann", "@Fred hi");
    expect(w.contents()).toEqual([OFF]);
    expect((await w.runs(botId))[0]).toMatchObject({
      reason: "Ann's computer “nuc” is off.",
    });
  });

  it("is off at once when the program there says that it ends", async () => {
    const w = await withComputers();
    const { botId, who, program } = await w.lentBot(PLAN);
    await program.stop();
    const { body } = await w.call(
      "computers/wait",
      { offers: [], working: [], leaving: true },
      who,
    );
    expect(body).toEqual({ allowed: true, do: [] });
    expect((await w.shown(botId)).standing).toBe("COMPUTER_OFF");
  });

  it("stays off when the last word on a question comes after that", async () => {
    const w = await withComputers();
    const { id, botId, who, program } = await w.lentBot(PLAN, never);
    w.post("general-id", "ann", "@Fred hi");
    await until(() => program.seen.length === 1);
    await program.stop();
    const leaving = { offers: [], working: [], leaving: true };
    await w.call("computers/wait", leaving, who);
    await w.call(
      `computers/answers/${program.seen[0].id}`,
      { seq: 0, done: true, failure: { code: "BROKEN_OFF" } },
      who,
    );
    await w.bots.settled();
    expect(w.posts).toHaveLength(1);
    expect((await w.shown(botId)).standing).toBe("COMPUTER_OFF");
    // Started again, it is on at once.
    w.run(who, [PLAN], never);
    await until(() => w.bots.computers.isOn(id));
    expect((await w.shown(botId)).standing).toBe("ON");
  });

  it("is waited for a short while, and then said", async () => {
    const w = await withComputers();
    const { program } = await w.lentBot(PLAN, never);
    await program.stop();
    w.post("general-id", "ann", "@Fred hi");
    w.silence(50_000);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(w.posts).toEqual([]);
    w.silence(20_000);
    await w.bots.settled();
    expect(w.contents()).toEqual([OFF]);
  });

  it("goes on when it is back in time, and asks nothing twice", async () => {
    const w = await withComputers();
    const think = vi.fn<Think>(() => planSays("There I am."));
    const { who, program } = await w.lentBot(PLAN, think);
    await program.stop();
    w.post("general-id", "ann", "@Fred hi");
    w.silence(30_000);
    const again = w.run(who, [PLAN], think);
    await w.bots.settled();
    expect(w.contents()).toEqual(["There I am."]);
    expect(again.seen).toHaveLength(1);
    expect(think).toHaveBeenCalledTimes(1);
  });

  it("waits while its AI is still being chosen there, and then says it is off", async () => {
    const w = await withComputers();
    const think = vi.fn<Think>(() => planSays("There I am."));
    const { botId, who, program } = await w.lentBot(PLAN, think);
    await program.stop();
    // The program was started again, and offers nothing before the choice.
    const choosing = w.run(who, [], think);
    await until(() => choosing.last() !== null);
    w.post("general-id", "ann", "@Fred hi");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(w.posts).toEqual([]);
    await choosing.stop();
    const again = w.run(who, [PLAN], think);
    await w.bots.settled();
    expect(w.contents()).toEqual(["There I am."]);
    expect(choosing.seen).toEqual([]);
    expect(again.seen).toHaveLength(1);

    // Also when it was off for the night, and the choice takes long.
    await again.stop();
    w.silence(8 * HOUR);
    const slow = w.run(who, [], think);
    await until(() => slow.last() !== null);
    const goesBy = async (ms: number) => {
      w.pass(ms);
      const before = slow.last();
      await until(() => slow.last() !== before);
      w.bots.computers.tick();
    };
    for (let half = 0; half < 4; half += 1) await goesBy(30_000);
    w.post("general-id", "ann", "@Fred hi");
    await new Promise((resolve) => setTimeout(resolve, 100));
    await goesBy(30_000);
    expect(w.contents()).toEqual(["There I am."]);
    await goesBy(30_000);
    await w.bots.settled();
    expect(w.contents().at(-1)).toBe(OFF);
    expect((await w.runs(botId))[0]).toMatchObject({
      reason: "Ann's computer “nuc” is off.",
    });

    w.post("general-id", "ann", "@Fred hi");
    await new Promise((resolve) => setTimeout(resolve, 100));
    await goesBy(30_000);
    await slow.stop();
    w.run(who, [PLAN], think);
    await w.bots.settled();
    expect(w.contents().slice(1)).toEqual([OFF, "There I am."]);
  });

  it("breaks an answer off in the middle, and isn't asked again", async () => {
    const w = await withComputers();
    const { botId, program } = await w.lentBot(PLAN, () => [
      {
        status: 200,
        text: 'data: {"type":"response.output_text.delta","delta":"Half"}\n\n',
      },
    ]);
    w.post("general-id", "ann", "@Fred hi");
    await until(() => program.seen.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 30));
    await program.stop();
    w.silence(MINUTE);
    await w.bots.settled();
    expect(w.contents()).toEqual([OFF]);
    expect(program.seen).toHaveLength(1);
    expect((await w.runs(botId))[0]).toMatchObject({ costUsd: 0 });
  });
});

describe("what goes wrong there", () => {
  const cases: Array<[string, Think, RegExp, string]> = [
    [
      "a plan that is used up",
      () =>
        refuses(429, {
          type: "usage_limit_reached",
          message: "SECRET",
          resets_in_seconds: 3 * 60 * 60,
        }),
      /^Ann's ChatGPT plan has reached its limit\. It goes on in about 3 hours\.$/,
      "NO_CREDIT",
    ],
    [
      "a plan that is used up, as the program says it",
      () => [{ done: true, failure: { code: "PLAN_USED_UP", message: "x" } }],
      /^Ann's ChatGPT plan has reached its limit\. Ask me again later\.$/,
      "NO_CREDIT",
    ],
    [
      "a sign-in that ended",
      () => [{ done: true, failure: { code: "NOT_SIGNED_IN", message: "x" } }],
      /^The sign-in to ChatGPT that I use has ended\. Ann has to sign in again/,
      "KEY_REFUSED",
    ],
    [
      "a model that was removed",
      () => refuses(404, { message: "model 'x' not found", type: "not_found" }),
      /^The model that I use isn't there any more\. Ann has to choose another/,
      "ON",
    ],
    [
      "a refusal that the program names too, with the service's own",
      () => [
        {
          status: 404,
          text: '{"error":{"code":"model_not_found","param":"model"}}',
          done: true,
          failure: { code: "REFUSED", message: "x" },
        },
      ],
      /^The model that I use isn't there any more\. Ann has to choose another/,
      "ON",
    ],
    [
      "a plan that may not be used for this",
      () => [
        {
          status: 403,
          text: '{"error":{"code":"subscription_sharing_user_not_eligible"}}',
          done: true,
          failure: { code: "REFUSED", message: "x" },
        },
      ],
      /^(?!.*sign-in)/,
      "ON",
    ],
    [
      "no way to ChatGPT",
      () => [{ done: true, failure: { code: "UNREACHABLE", message: "x" } }],
      /^Ann's computer can't reach ChatGPT right now/,
      "ON",
    ],
  ];
  afterEach(() => void vi.useRealTimers());
  it.each(cases)("%s", async (_, think, words, standing) => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "Date"],
      now: START,
      shouldAdvanceTime: true,
      advanceTimeDelta: 400,
    });
    const w = await withComputers();
    const { botId, id } = await w.lentBot(PLAN, think);
    await w.ask("general-id", "ann", "@Fred hi");
    expect(w.contents()).toHaveLength(1);
    expect(w.contents()[0]).toMatch(words);
    expect((await w.shown(botId)).standing).toBe(standing);
    // It passes by itself: nobody enters another key.
    if (standing === "ON") return;
    w.pass(11 * MINUTE);
    await until(() => w.bots.computers.isOn(id));
    expect((await w.shown(botId)).standing).toBe("ON");
  });

  it("a model that the computer doesn't have any more isn't asked", async () => {
    const w = await withComputers();
    const { program, who } = await w.lentBot(OLLAMA);
    await program.stop();
    const without = { ...OLLAMA, models: OLLAMA.models.slice(1) };
    const now = w.run(who, [without], () => says("?"));
    await until(() => now.last() !== null);
    await w.ask("general-id", "ann", "@Fred hi");
    expect(w.contents()).toEqual([
      "The model that I use isn't there any more. Ann has to choose another one in my settings.",
    ]);
    expect(now.seen).toEqual([]);
  });

  it("a model of one local program isn't kept for another one there", async () => {
    const w = await withComputers();
    const { botId, who, id, program } = await w.lentBot(OLLAMA);
    await program.stop();
    const studio = { ...OLLAMA, id: "local:1234", title: "LM Studio" };
    const now = w.run(who, [OLLAMA, studio], never);
    await until(() => now.last() !== null);
    const { computers } = w.bots;
    const lentTo = computers.lentTo.bind(computers);
    const bot = await w.shown(botId);
    vi.spyOn(computers, "lentTo").mockImplementationOnce(async (rows) => {
      const lent = await lentTo(rows);
      await w.bots.setComputer(w.by("ann"), botId, id, studio.id);
      return lent;
    });
    const input = { ...bot, model: "gemma4:2b" };
    expect(await failure(w.bots.save(w.by("ann"), botId, input))).toBe(
      "This bot has another AI now. Choose its model again.",
    );
    const [row] = await w.db.selectFrom("bots").selectAll().execute();
    expect(row).toMatchObject({ offer_id: studio.id, model: null });
  });

  it("an AI that isn't ready can't be chosen, and is said", async () => {
    const w = await withComputers();
    const botId = await w.make();
    const problem = "Sign in to ChatGPT first.";
    const { id } = await w.linked("ann", botId, undefined, [
      { ...PLAN, ready: false, problem },
    ]);
    const choose = (offer: string) =>
      failure(w.bots.setComputer(w.by("ann"), botId, id, offer));
    expect(await choose("chatgpt")).toBe(
      `ChatGPT Plus on “nuc” isn't ready. ${problem}`,
    );
    expect(await choose("local:1")).toMatch(/doesn't offer this AI/);
    // The key it had is still there.
    expect((await w.shown(botId)).ai?.provider).toBe("OPENROUTER");
  });
});

describe("longer work", () => {
  const TASK = JSON.stringify({ title: "Prices", steps: ["Read", "Write"] });

  it("pauses when the computer goes off, and goes on when it is back", async () => {
    const w = await withComputers();
    let isBack = false;
    const answers = [() => wants([["start_task", TASK]], 0)];
    const think: Think = () => {
      const next = answers.shift();
      if (next) return next();
      return isBack ? says("All done.", 0) : never();
    };
    const { botId, who, program } = await w.lentBot(OLLAMA, think);
    w.post("general-id", "ann", "@Fred compare the prices");
    await until(() => program.seen.length === 2);
    await program.stop();
    w.silence(MINUTE);
    const task = async () => (await tasksWhere(w.db, { botId }))[0];
    await expect.poll(async () => (await task()).state).toBe("WAITING");
    const notes = await entriesOf(w.db, (await task()).id);
    expect(notes.map(({ text }) => text)).toEqual([
      "Ann's computer is off. I go on when it is on again.",
    ]);
    // Looking for it doesn't try anything while it is off.
    await w.bots.tend();
    expect((await task()).state).toBe("WAITING");
    // Nor while its AI is still being chosen there.
    const choosing = w.run(who, [], think);
    await until(() => choosing.last() !== null);
    await w.bots.tend();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect((await task()).state).toBe("WAITING");
    await choosing.stop();
    isBack = true;
    const again = w.run(who, [OLLAMA], think);
    await until(() => w.bots.computers.lends(who.split(".")[0]));
    await w.bots.tend();
    await w.bots.settled();
    expect((await task()).state).toBe("DONE");
    expect(w.contents().at(-1)).toBe("All done.");
    expect(again.seen.filter(({ kind }) => kind === "ASK")).toHaveLength(1);
  });

  it("isn't waited for longer than a day", async () => {
    const w = await withComputers();
    const answers = [() => wants([["start_task", TASK]], 0)];
    const { botId, program } = await w.lentBot(
      OLLAMA,
      () => answers.shift()?.() ?? never(),
    );
    w.post("general-id", "ann", "@Fred compare the prices");
    await until(() => program.seen.length === 2);
    await program.stop();
    w.silence(MINUTE);
    const state = async () => (await tasksWhere(w.db, { botId }))[0].state;
    await expect.poll(state).toBe("WAITING");
    w.silence(25 * HOUR);
    await w.bots.tend();
    await w.bots.settled();
    expect(await state()).toBe("FAILED");
    expect(w.contents().at(-1)).toContain("Ann's computer");
  });

  it("of a schedule says why it didn't run, and isn't paused for it", async () => {
    const w = await withComputers();
    const { botId, program } = await w.lentBot(PLAN);
    const days = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"] as const;
    const job = await w.bots.jobs.save(w.by("ann"), {
      botId,
      channelId: "general-id",
      title: "The day",
      task: "Sum up the day",
      when: { kind: "WEEKLY", days: [...days], time: "12:00", zone: "UTC" },
    });
    await program.stop();
    w.silence(2 * HOUR + MINUTE);
    for (let day = 0; day < 4; day += 1) {
      await w.bots.jobs.look();
      await w.bots.settled();
      w.silence(24 * HOUR);
    }
    const [shown] = await w.bots.jobs.list(w.by("ann"), { botId }, "UTC");
    expect(shown).toMatchObject({
      id: job.id,
      state: "ON",
      lastResult: "REFUSED",
      lastWhy: "Ann's computer “nuc” is off.",
    });
    expect(program.seen).toEqual([]);
  });

  it("of a schedule runs on a plan only for the owner", async () => {
    const w = await withComputers();
    const { botId, program } = await w.lentBot(PLAN);
    const save = (who: string) =>
      w.bots.jobs.save(w.by(who), {
        botId,
        channelId: "general-id",
        title: "The day",
        task: "Sum up the day",
        when: { kind: "WEEKLY", days: ["SAT"], time: "12:00", zone: "UTC" },
      });
    expect(await failure(save("olga"))).not.toBeNull();
    const { id } = await save("ann");
    expect(await failure(w.bots.jobs.runNow(w.by("olga"), id))).toMatch(
      /may not ask it/,
    );
    expect(program.seen).toEqual([]);
    await w.bots.jobs.runNow(w.by("ann"), id);
    await w.bots.settled();
    expect(program.seen).toHaveLength(1);
  });
});
