import { ChatServer } from "../../../document-models/chat-server/index.js";
import { describe, expect, it, vi } from "vitest";
import {
  mentionsIn,
  piecesOf,
} from "../../../editors/power-chat/lib/message-text.js";
import type { AskResult } from "../bot-ai/types.js";
import type { TaskEntry } from "./kinds.js";
import { nothingSpent, type Asked, said, standIn } from "./stand-in.js";
import { Bots } from "./index.js";
import { runById, usageOf } from "./store.js";
import {
  type BotTaskRow,
  changeTask,
  entriesOf,
  tasksWhere,
} from "./task-store.js";
import { cardOf, inWords, plainLine, replanned, ticked } from "./task-words.js";
import { Tasks } from "./tasks.js";

type World = Awaited<ReturnType<typeof standIn>>;
/** A tool with its arguments, the last words, or something that happens. */
type Move =
  | [tool: string, args?: object]
  | string
  | ((options: Asked) => unknown);

const START_TASK: Move = [
  "start_task",
  { title: "Prices compared", steps: ["Read the offers", "Compare", "Write"] },
];
const ASK: Move = [
  "ask_person",
  { question: "Euros or pounds?", options: ["Euros", "Pounds"] },
];
const failed = (
  reason: "STOPPED" | "TOO_LONG" | "BUSY" | "COMPUTER_OFF",
): AskResult => ({
  ...nothingSpent,
  ok: false,
  reason,
  message: "The company's own words.",
  costUsd: 0,
});

/** Has the AI make these moves, one after another, as askBot would. */
function plays({ world }: World, moves: Move[]) {
  const heard: string[] = [];
  const told: string[] = [];
  const left = [...moves];
  const listen = async (o: Asked, when: "STEP" | "END" | "LAST") => {
    const text = await o.between?.(when);
    if (text) heard.push(text);
    return Boolean(text);
  };
  const play = async (o: Asked): Promise<AskResult> => {
    let steps = 0;
    let costUsd = 0;
    const talk = {
      provider: "OPENROUTER",
      model: "maker/model",
      bytes: 10,
    } as const;
    for (;;) {
      if (o.signal.aborted) return failed("STOPPED");
      const limits = await o.limits?.();
      const isLast = limits !== undefined && steps >= limits.maxSteps;
      await listen(o, isLast ? "LAST" : "STEP");
      if (isLast) return { ...said("As far as I got", 0), steps };
      const move = left.shift() ?? "Done";
      if (typeof move === "function") {
        const given = await move(o);
        if (given && typeof given === "object" && "ok" in given) {
          return { state: talk, ...(given as AskResult) };
        }
        continue;
      }
      steps += 1;
      o.onStep?.({ number: steps, tool: null });
      o.onCost?.((costUsd += 0.01));
      if (typeof move === "string") {
        if (await listen(o, "END")) continue;
        return { ...said(move, costUsd), steps };
      }
      const [name, args = {}] = move;
      o.onStep?.({ number: steps, tool: name });
      const tool = o.tools.find((one) => one.name === name);
      if (!tool) throw new Error(`no tool ${name}`);
      const end = { ...said("", costUsd), steps };
      try {
        const answer = await tool.run(args, o.signal);
        if (o.signal.aborted) return failed("STOPPED");
        told.push(answer.text);
        if (answer.ends) return { ...end, endedBy: "TOOL" } as AskResult;
        if (answer.pauses) {
          return { ...end, endedBy: "PAUSE", state: talk } as AskResult;
        }
      } catch (error) {
        told.push(`That didn't work: ${(error as Error).message}`);
      }
    }
  };
  world.think = play;
  return { heard, told, left };
}

/** Something that the AI is at until a test lets it go on. */
function gate() {
  let open: () => void = () => undefined;
  let begun: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => (open = resolve));
  const reached = new Promise<void>((resolve) => (begun = resolve));
  return {
    open,
    reached,
    move: ({ signal }: Asked) => {
      begun();
      const aborted = new Promise((resolve) =>
        signal.addEventListener("abort", resolve),
      );
      return Promise.race([opened, aborted]).then(() => undefined);
    },
  };
}

async function begun(
  moves: Move[],
  { place = "general-id", settings = {} } = {},
) {
  const all = await standIn();
  const id = await all.make(settings);
  const channel = place === "talk" ? all.talk("cleo", id) : place;
  const ai = plays(all, moves);
  const question = all.post(channel, "cleo", "@Fred compare the offers");
  // The first that there was.
  const task = async () => {
    const rows = await tasksWhere(all.db, { botId: id });
    if (rows.length === 0) throw new Error("no task");
    return rows[0];
  };
  const entries = async (kind?: string) =>
    (await entriesOf(all.db, (await task()).id)).filter(
      (entry) => !kind || entry.kind === kind,
    );
  const result = async () => (await all.runs(id))[0].result;
  return { ...all, all, id, ai, channel, question, task, entries, result };
}
const cleo = { id: "cleo", name: "Cleo" };
const dan = { id: "dan", name: "Dan" };
const DAY = 24 * 60 * 60_000;

describe("a task", () => {
  it("has a card, steps and notes, and ends with a new reply", async () => {
    const w = await begun([
      START_TASK,
      ["note", { text: "Tom offers 4 euros. @Dan @everyone" }],
      ["next_step"],
      ["next_step", { now: 3 }],
      () => w.pass(6 * 60_000),
      "Tom is the cheapest.",
    ]);
    await w.bots.settled();
    const task = await w.task();
    expect(w.posts).toHaveLength(2);
    const [card, answer] = w.posts;
    expect(card).toMatchObject({
      isQuiet: true,
      content: `[Prices compared](<?task=${task.id}>)`,
      replyTo: { id: w.question.id },
    });
    expect(answer).toMatchObject({
      content: "Tom is the cheapest.",
      replyTo: { id: w.question.id },
    });
    expect(answer.isQuiet).toBeUndefined();
    expect(w.edits).toEqual([
      { id: card.id, content: `${card.content} · done in 6 min` },
    ]);
    expect(task).toMatchObject({
      state: "DONE",
      result_id: answer.id,
      worked_ms: 6 * 60_000 + 0,
      held_by: null,
    });
    const last = w.toldTasks.at(-1);
    expect(last).toMatchObject({ state: "DONE", workedSeconds: 360 });
    expect(last?.steps.map(({ state }) => state)).toEqual([
      "DONE",
      "DONE",
      "DONE",
    ]);
    expect(last?.costUsd).toBeCloseTo(0.05);
    const entries = await w.entries();
    expect(entries.map(({ kind }) => kind)).toEqual(["NOTE", "ENDED"]);
    // Nobody is notified by a note.
    expect(entries[0].text).not.toMatch(/(^|\s)@(Dan|everyone)\b/);
    expect(w.ai.told[2]).toContain("step 2 of 3: Compare");
    expect(await w.runs(w.id)).toMatchObject([
      { result: "ANSWERED", task: true, messageId: answer.id },
    ]);
    // The live line went when the card came.
    expect(w.works.at(-1)?.state).toBe("DONE");
    expect(w.warnings).toEqual([]);
  });

  it("isn't there for a simple question, nor in the settings", async () => {
    const w = await begun(["Four euros."]);
    await w.bots.settled();
    expect(w.posts).toHaveLength(1);
    await expect(w.task()).rejects.toThrow("no task");
    expect(w.toldTasks).toEqual([]);
    await w.bots.tryOut(w.by("ann"), w.id, "Compare", null);
    expect(w.asked.at(-1)?.tools.some((t) => t.name === "start_task")).toBe(
      false,
    );
  });

  it("is suggested once when an answer takes long", async () => {
    const w = await begun([
      ["read_messages"],
      () => w.pass(21_000),
      ["read_messages"],
      ["read_messages"],
      "There",
    ]);
    await w.bots.settled();
    expect(w.ai.told.map((text) => text.includes("start_task"))).toEqual([
      false,
      true,
      false,
    ]);
  });

  it("needs a card before anything else of it works", async () => {
    const w = await begun([
      ["note", { text: "x" }],
      ["next_step"],
      ASK,
      ["start_task", { title: "x", steps: ["only one"] }],
      START_TASK,
      START_TASK,
      "Done",
    ]);
    await w.bots.settled();
    expect(w.ai.told.slice(0, 3)).toEqual(
      Array(3).fill("That didn't work: Call start_task first"),
    );
    expect(w.ai.told[3]).toContain("2 to 8 steps");
    expect(w.ai.told[5]).toContain("a task already");
    expect(w.posts).toHaveLength(2);
  });

  it("links only to what it really read", async () => {
    const all = await standIn();
    const id = await all.make();
    all.write("general-id", "dan", "Tom wants 4 euros");
    const ai = plays(all, [
      START_TASK,
      ["note", { text: "4 euros [Dan, Tuesday](message:m1) [x](message:m99)" }],
      "Done",
    ]);
    await all.ask("general-id", "cleo", "@Fred compare");
    const [run] = await all.runs(id);
    const [note] = await entriesOf(all.db, run.id);
    expect(note.text).toMatch(/\[Dan, Tuesday\]\(<\?channel=general-id&mes/);
    expect(note.text).not.toContain("m99");
    expect(ai.told[1]).toMatch(/^Noted\. .*step 1 of 3/);
  });

  it("says where a note that was too long ends", async () => {
    const text = `${"a ".repeat(400)}so far\n\n${"b ".repeat(700)}`;
    const w = await begun([START_TASK, ["note", { text }], "Done"]);
    await w.bots.settled();
    const [note] = await w.entries("NOTE");
    expect(note.text).toMatch(/so far$/);
    expect(w.ai.told[1]).toMatch(/up to "[a ]+so far", so write all/);
  });

  it("pays for no picture that it has no room for", async () => {
    const paint = (fileName: string): Move => [
      "make_picture",
      { description: "x", fileName, askedWith: "compare the offers" },
    ];
    const files = Array.from({ length: 9 }, (_, at): Move => [
      "make_file",
      { fileName: `${at}.csv`, content: "a,b" },
    ]);
    const w = await begun([
      START_TASK,
      paint("cat"),
      ...files,
      paint("dog"),
      // One that it has can still be painted anew.
      paint("cat"),
      "Done",
    ]);
    await w.bots.settled();
    expect(w.ai.told.at(-2)).toContain("at most 10 files");
    expect(w.ai.told.at(-1)).toContain('"cat.png" goes along');
    expect(w.posts[1].files).toHaveLength(10);
  });

  it("has room for a picture painted anew, of whatever kind it is now", async () => {
    const cat: Move = [
      "make_picture",
      { description: "x", fileName: "cat", askedWith: "compare the offers" },
    ];
    const files = Array.from({ length: 9 }, (_, at): Move => [
      "make_file",
      { fileName: `${at}.csv`, content: "a,b" },
    ]);
    const gif = new Uint8Array(64);
    gif.set(new TextEncoder().encode("GIF89a\x04\0\x03\0"));
    const w = await begun([
      START_TASK,
      cat,
      ...files,
      ({ signal }) => {
        w.deps.ai.makePicture = () =>
          Promise.resolve({
            ok: !signal.aborted,
            bytes: gif,
            mimeType: "image/gif",
            costUsd: 0.04,
          } as never);
      },
      cat,
      "Done",
    ]);
    await w.bots.settled();
    expect(w.ai.told.at(-1)).toContain('"cat.gif" goes along');
    const names = w.posts[1].files.map(({ fileName }) => fileName);
    expect(names).toHaveLength(10);
    expect(names).toContain("cat.gif");
    expect(names).not.toContain("cat.png");
  });

  it("doesn't end without a word about the files that it made", async () => {
    const w = await begun([
      START_TASK,
      ["make_file", { fileName: "prices.csv", content: "a,b" }],
      ["react", { emoji: "👍" }],
      ["say_nothing", { reason: "done" }],
      "Here",
    ]);
    await w.bots.settled();
    expect(w.ai.told.at(-1)).toContain("Say in a sentence");
    expect(w.posts[1].files).toHaveLength(1);
  });

  it("stores files at once, serves them, and sends them along", async () => {
    const wait = gate();
    const w = await begun([
      ["make_file", { fileName: "early.csv", content: "a,b" }],
      START_TASK,
      ["make_file", { fileName: "prices.csv", content: "a,b\n1,2" }],
      ["make_file", { fileName: "Prices.csv", content: "a,b\n3,4" }],
      wait.move,
      "Here",
    ]);
    await wait.reached;
    const card = w.posts[0].id;
    const files = await w.entries("FILE");
    expect(files.map(({ text }) => text)).toEqual(["early.csv", "Prices.csv"]);
    const { id: fileId } = JSON.parse(files[1].file ?? "") as { id: string };
    const found = await w.bots.fileOfCard(card, fileId);
    expect(found?.file.fileName).toBe("Prices.csv");
    expect(await w.bots.fileOfCard(card, "other")).toBeNull();
    expect(await w.bots.fileOfCard(w.question.id, fileId)).toBeNull();
    wait.open();
    await w.bots.settled();
    expect(w.posts[1].files.map(({ fileName }) => fileName)).toEqual([
      "early.csv",
      "Prices.csv",
    ]);
    expect(w.toldTasks.at(-1)?.files).toBe(2);
    expect(w.stored).toHaveLength(3);
  });

  it("begins with the files that can be stored, and says which couldn't", async () => {
    const all = await standIn();
    await all.make();
    const make = (fileName: string, content: string): Move => [
      "make_file",
      { fileName, content },
    ];
    const ai = plays(all, [
      make("a.csv", "old"),
      make("b.csv", "a,b"),
      START_TASK,
      make("a.csv", "new"),
      "Here",
    ]);
    vi.spyOn(all.deps, "store").mockRejectedValueOnce(new Error("disk full"));
    await all.ask("general-id", "cleo", "@Fred compare the offers");
    expect(ai.told[2]).toContain("People see the card now.");
    expect(ai.told[2]).toContain('"a.csv" couldn\'t be stored (disk full).');
    const { content, files } = all.posts[1];
    expect(content).toBe("Here");
    expect(files.map(({ fileName }) => fileName)).toEqual(["b.csv", "a.csv"]);
  });

  it("still answers when no file can be stored at all", async () => {
    const all = await standIn();
    await all.make();
    plays(all, [
      ["make_file", { fileName: "a.csv", content: "a,b" }],
      START_TASK,
      "Tom is the cheapest.",
    ]);
    vi.spyOn(all.deps, "store").mockRejectedValue(new Error("disk full"));
    await all.ask("general-id", "cleo", "@Fred compare the offers");
    expect(all.posts[1]).toMatchObject({
      content: "Tom is the cheapest.",
      files: [],
    });
  });

  it("keeps the earlier file when it ends while a newer one is stored", async () => {
    const all = await standIn();
    const id = await all.make();
    plays(all, [
      START_TASK,
      ["make_file", { fileName: "prices.csv", content: "a,b\n1,2" }],
      ["make_file", { fileName: "Prices.csv", content: "a,b\n3,4" }],
    ]);
    const { store } = all.deps;
    all.deps.store = async (...of) => {
      const file = await store(...of);
      if (all.stored.length === 2) {
        const [{ id: taskId }] = await tasksWhere(all.db, { botId: id });
        await all.bots.stopRun(all.by("cleo"), taskId);
      }
      return file;
    };
    await all.ask("general-id", "cleo", "@Fred compare the offers");
    const [task] = await tasksWhere(all.db, { botId: id });
    expect(task.state).toBe("STOPPED");
    expect(all.stored).toHaveLength(2);
    const kept = (await entriesOf(all.db, task.id)).filter(
      ({ kind }) => kind === "FILE",
    );
    expect(kept).toMatchObject([{ text: "prices.csv" }]);
    expect(kept[0].file).toContain('"stored-1"');
  });

  it("has a chart in the notes that name it, and in its answer", async () => {
    const w = await begun([
      START_TASK,
      [
        "make_chart",
        {
          ...{ kind: "BARS", title: "Prices", labels: ["Tom", "Eva"] },
          series: [{ name: "", values: [4, 5] }],
        },
      ],
      ["note", { text: "Nothing drawn here." }],
      ["note", { text: "Tom is cheaper:\n\n[[c1]]" }],
      ["make_file", { fileName: "prices.csv", content: "a,b" }],
      "Tom.",
    ]);
    await w.bots.settled();
    const [without, drawn] = await w.entries("NOTE");
    expect(without.text).toBe("Nothing drawn here.");
    expect(drawn.text).toContain("```html");
    expect((await w.entries("FILE")).map(({ text }) => text)).toEqual([
      "prices.csv",
    ]);
    expect(w.posts[1].content).toMatch(/^Tom\.\n\n```html/);
  });

  it("hears at which step people see it, when it doesn't say so itself", async () => {
    const chart = { kind: "BARS", title: "Prices", labels: ["Tom", "Eva"] };
    const draw: Move = [
      "make_chart",
      { ...chart, series: [{ name: "", values: [4, 5] }] },
    ];
    const w = await begun([
      START_TASK,
      ...[draw, draw, draw, draw],
      ["note", { text: "x ".repeat(1_500) }],
      ["next_step", { done: 3 }],
      ...[draw, draw],
      "Done",
    ]);
    await w.bots.settled();
    const { told } = w.ai;
    const at = told.flatMap((text, of) =>
      /People see this/.test(text) ? of : [],
    );
    expect(at).toEqual([3, 5]);
    expect(told[3]).toContain("step 1 of 3");
    expect(told[5]).toMatch(/^It was too long\. Only its beginning is there/);
    const [note] = await w.entries("NOTE");
    expect(note.text).toMatch(/x…?$/);
  });

  it("can propose a standing job, also from what was said in its room", async () => {
    const w = await begun([
      START_TASK,
      ["ask_person", { question: "When?", options: ["Now", "Later"] }],
      [
        "propose_job",
        {
          ...{ title: "Prices", task: "Compare the prices" },
          when: { kind: "WEEKLY", days: ["FRI"], time: "16:00" },
          saidWhen: ["every Friday at 16:00"],
        },
      ],
      "I would do that.",
    ]);
    await w.bots.settled();
    const task = await w.task();
    const said = { option: null, text: "every Friday at 16:00" };
    const ask = task.ask_id ?? "";
    expect(await w.bots.answerAsk(task, cleo, w.state(), ask, said)).toBe(true);
    await w.bots.settled();
    expect(w.posts.at(-1)?.content).toMatch(
      /^I would do that\.\n\n\[Prices\]\(<\?job=[^>]+>\)$/,
    );
  });

  it("lets the bot answer quick questions in the same channel meanwhile", async () => {
    const wait = gate();
    const w = await begun([START_TASK, wait.move, "Quick", "Slow"]);
    await wait.reached;
    w.post("general-id", "dan", "@Fred quickly");
    await expect.poll(() => w.posts.map((p) => p.content)).toContain("Quick");
    wait.open();
    await w.bots.settled();
    expect(w.posts.at(-1)?.content).toBe("Slow");
    expect((await usageOf(w.db, [w.id], w.deps.now())).get(w.id)).toMatchObject(
      { questions: 2 },
    );
  });

  it("waits for a place: two for a bot, and goes on by itself", async () => {
    const all = await standIn();
    const id = await all.make();
    const waits = [gate(), gate()];
    let at = 0;
    const scripts = [
      [START_TASK, waits[0].move, "One"],
      [START_TASK, waits[1].move, "Two"],
      [START_TASK, "Three"],
    ].map((moves) => {
      const one = { world: { think: all.world.think } } as World;
      plays(one, moves);
      return one.world;
    });
    all.world.think = (o) =>
      o.resume ? scripts[2].think(o) : scripts[at++].think(o);
    for (const wait of waits) {
      all.post("general-id", "cleo", "@Fred work");
      await wait.reached;
    }
    all.post("general-id", "cleo", "@Fred work");
    await expect
      .poll(() => all.toldTasks.some(({ state }) => state === "WAITING"))
      .toBe(true);
    expect(all.asked).toHaveLength(3);
    waits[0].open();
    await expect
      .poll(() => all.posts.map(({ content }) => content))
      .toContain("Three");
    expect(all.asked).toHaveLength(4);
    waits[1].open();
    await all.bots.settled();
    expect((await all.runs(id)).map(({ result }) => result)).toEqual(
      Array(3).fill("ANSWERED"),
    );
  });
});

describe("what a task may take", () => {
  it("is bound by its own money, and by what is left of the day", async () => {
    const w = await begun(
      [
        START_TASK,
        (o) => o.onCost?.(0.6),
        async (o) => {
          const { maxCostUsd } = (await o.limits?.()) ?? { maxCostUsd: 0 };
          expect(maxCostUsd * 1.25).toBeCloseTo(0.8);
          await w.bots.save(w.by("ann"), w.id, {
            ...(await import("./stand-in.js")).SETTINGS,
            model: "maker/model",
            dailyLimitUsd: 0.7,
          });
          const less = (await o.limits?.()) ?? { maxCostUsd: 0 };
          expect(less.maxCostUsd * 1.25).toBeCloseTo(0.7);
        },
        "Done",
      ],
      { settings: { taskLimitUsd: 0.8 } },
    );
    await w.bots.settled();
    expect(w.warnings).toEqual([]);
    expect(await w.result()).toBe("ANSWERED");
  });

  it("leaves a quick question some of the last money", async () => {
    const wait = gate();
    const w = await begun([START_TASK, wait.move, "Quick", "Slow"], {
      settings: { dailyLimitUsd: 0.2 },
    });
    await wait.reached;
    w.post("general-id", "dan", "@Fred quickly");
    await expect.poll(() => w.posts.map((p) => p.content)).toContain("Quick");
    wait.open();
    await w.bots.settled();
  });

  it("knows what is free once a quick question is done", async () => {
    const [slow, quick] = [gate(), gate()];
    const seen: number[] = [];
    const look = async (o: Asked) => {
      const limits = await o.limits?.();
      seen.push((limits?.maxCostUsd ?? 0) * 1.25);
      seen.push((limits?.laterCostUsd ?? 0) * 1.25);
    };
    const w = await begun(
      [START_TASK, slow.move, quick.move, look, "Slow", "Quick"],
      { settings: { dailyLimitUsd: 0.3 } },
    );
    await slow.reached;
    w.post("general-id", "dan", "@Fred quickly");
    await quick.reached;
    slow.open();
    await expect.poll(() => seen).toHaveLength(2);
    expect(seen[0]).toBeLessThan(0.2);
    expect(seen[1]).toBeCloseTo(0.3);
    quick.open();
    await w.bots.settled();
    expect(w.warnings).toEqual([]);
  });

  it("waits for no money when its time is nearly up", async () => {
    const [slow, quick] = [gate(), gate()];
    const seen: number[] = [];
    const look = async (o: Asked) => {
      seen.push((await o.limits?.())?.laterCostUsd ?? 0);
      w.pass(4 * 60_000);
      seen.push((await o.limits?.())?.laterCostUsd ?? 0);
    };
    const w = await begun([START_TASK, slow.move, quick.move, look, "Quick"], {
      settings: { dailyLimitUsd: 0.3, taskMinutes: 5 },
    });
    await slow.reached;
    w.post("general-id", "dan", "@Fred quickly");
    await quick.reached;
    slow.open();
    await expect.poll(() => seen).toHaveLength(2);
    expect(seen[0]).toBeGreaterThan(0);
    expect(seen[1]).toBe(0);
    quick.open();
    await w.bots.settled();
    expect(w.warnings).toEqual([]);
    expect(w.posts.map((p) => p.content)).toContain("As far as I got");
  });

  it("says under a long answer that something isn't in it", async () => {
    const note = "What was added last isn't in this.";
    const long = "A line of the answer.\n\n".repeat(400);
    const w = await begun([START_TASK, () => ({ ...said(long), note })]);
    await w.bots.settled();
    const { content } = w.posts.at(-1) ?? { content: "" };
    expect(content).toContain("*The whole answer is in the file.*");
    expect(content).toContain(note);
  });

  it("ends with what it has when the money is gone in the middle", async () => {
    const note: Move = ["note", { text: "Tom offers 4 euros" }];
    const w = await begun([
      START_TASK,
      note,
      () => ({ ...failed("BUSY"), reason: "TOO_DEAR" }),
    ]);
    await w.bots.settled();
    expect(w.posts[1].content).toBe(
      "The money is used up. What I found so far is in the task.",
    );
    // Or while it waited for somebody.
    const v = await begun([START_TASK, note, (o) => o.onCost?.(0.2), ASK], {
      settings: { dailyLimitUsd: 0.2 },
    });
    await v.bots.settled();
    await v.ask(v.channel, "cleo", "Euros", { replyTo: v.posts[0].id });
    expect(v.asked).toHaveLength(1);
    expect(await v.task()).toMatchObject({
      state: "FAILED",
      ended_why: "The money is used up.",
      result_id: v.posts[1].id,
    });
    expect((await v.runs(v.id))[0].seconds).toBeLessThan(60);
  });

  it("writes its answer when its time is nearly up", async () => {
    const w = await begun([START_TASK, () => w.pass(4 * 60_000), ASK], {
      settings: { taskMinutes: 5 },
    });
    await w.bots.settled();
    expect(w.posts.at(-1)?.content).toBe("As far as I got");
    expect((await w.task()).door).toBe("CLOSED");
  });

  it("counts steps over everything that it does", async () => {
    const w = await begun([START_TASK, ASK, "Done"]);
    await w.bots.settled();
    await w.ask(w.channel, "cleo", "Euros", { replyTo: w.posts[0].id });
    const limits = await w.asked[1].limits?.();
    expect(limits?.maxSteps).toBeLessThan(60);
    expect((await w.runs(w.id))[0].steps).toBe(3);
  });
});

describe("a question to a person", () => {
  it("waits without a place, tells the asker, and goes on in its talk", async () => {
    const w = await begun([START_TASK, ASK, "In euros."]);
    await w.bots.settled();
    const asking = await w.task();
    expect(asking).toMatchObject({ state: "ASKING", held_by: null });
    expect(w.needed).toHaveLength(1);
    expect(w.needed[0]).toMatchObject({
      askerId: "cleo",
      messageId: w.posts[0].id,
      ask: { question: "Euros or pounds?", options: ["Euros", "Pounds"] },
    });
    w.pass(50 * 60_000);
    const answer = (person: typeof cleo, option: number | null, text = "") =>
      w.bots.answerAsk(asking, person, w.state(), asking.ask_id ?? "", {
        option,
        text: option === null ? text : null,
      });
    await expect(answer(dan, 0)).rejects.toThrow("isn't for you");
    await expect(answer(cleo, 7)).rejects.toThrow("isn't for you");
    await expect(answer(cleo, null)).rejects.toThrow("Choose an answer");
    expect(await answer(cleo, 0)).toBe(true);
    await w.bots.settled();
    expect(w.asked[1].resume).toBeDefined();
    expect(w.asked[1].turns).toEqual([]);
    expect(w.ai.heard).toHaveLength(1);
    expect(w.ai.heard[0]).toContain('"answerTo":"Euros or pounds?"');
    expect(w.ai.heard[0]).toContain('"from":"Cleo"');
    expect(w.posts.at(-1)?.content).toBe("In euros.");
    // The time that it waited isn't work.
    expect((await w.task()).worked_ms).toBeLessThan(60_000);
    expect(await answer(cleo, 1)).toBe(false);
  });

  it("takes one of two answers that come at once", async () => {
    const w = await begun([START_TASK, ASK, "Fine"]);
    await w.bots.settled();
    const task = await w.task();
    const ann = { id: "ann", name: "Ann" };
    const all = await Promise.all(
      [cleo, ann, cleo].map((person, option) =>
        w.bots.answerAsk(task, person, w.state(), task.ask_id ?? "", {
          option: option % 2,
          text: null,
        }),
      ),
    );
    expect(all.filter(Boolean)).toHaveLength(1);
    await w.bots.settled();
    expect(await w.entries("ANSWERED")).toHaveLength(1);
    expect(w.asked).toHaveLength(2);
    expect(w.posts).toHaveLength(2);
  });

  it("checks administrator rights again before accepting a card answer", async () => {
    const w = await begun([START_TASK, ASK, "Fine"]);
    await w.bots.settled();
    w.post(w.channel, "olga", "pounds", { replyTo: w.posts[0].id });
    w.change([
      ChatServer.actions.unassignRole({ memberId: "olga", roleId: "admin" }),
    ]);
    await w.bots.settled();
    expect(await w.entries("ANSWERED")).toHaveLength(0);
    expect((await w.task()).state).toBe("ASKING");
  });

  it("is answered by a reply to the card, by others only if anyone may", async () => {
    for (const anyone of [false, true]) {
      const [name, args] = ASK as [string, object];
      const w = await begun([START_TASK, [name, { ...args, anyone }], "Fine"]);
      await w.bots.settled();
      const card = w.posts[0].id;
      const reply = await w.ask(w.channel, "dan", "pounds, please", {
        replyTo: card,
      });
      const kinds = (await w.entries()).map(({ kind }) => kind);
      // From somebody else it is something to add.
      expect(kinds).toContain(anyone ? "ANSWERED" : "ADDED");
      expect(w.reactions.at(-1)).toMatchObject({ id: reply.id });
      expect(w.posts).toHaveLength(anyone ? 2 : 1);
      if (!anyone) {
        await w.ask(w.channel, "cleo", "euros", { replyTo: card });
        expect(w.posts).toHaveLength(2);
        expect(w.ai.heard.join()).toContain("pounds, please");
      }
    }
  });

  it("begins anew from its room when the talk is gone", async () => {
    const w = await begun([
      START_TASK,
      ["note", { text: "Tom offers 4 euros" }],
      ["make_file", { fileName: "a.csv", content: "a,b" }],
      ASK,
      ["open_file", { messageId: "mine", fileId: "o1" }],
      "In euros.",
    ]);
    await w.bots.settled();
    w.pass(2 * 60 * 60_000);
    await w.bots.tend();
    await w.ask(w.channel, "cleo", "Euros", { replyTo: w.posts[0].id });
    expect(w.asked[1].resume).toBeUndefined();
    const given = w.asked[1].turns
      .flatMap(({ parts }) => parts)
      .map((part) => ("text" in part ? part.text : ""))
      .join("\n");
    for (const words of [
      "You began this earlier",
      "Prices compared",
      "Tom offers 4 euros",
      '"answerTo":"Euros or pounds?"',
      "a.csv",
    ]) {
      expect(given).toContain(words);
    }
    expect(w.ai.told.at(-1)).toContain("a,b");
    expect(w.posts.at(-1)).toMatchObject({
      content: "In euros.",
      files: [{ fileName: "a.csv" }],
    });
  });

  it("ends after three days, with what it has", async () => {
    for (const hasNote of [true, false]) {
      const note: Move = ["note", { text: "Tom offers 4 euros" }];
      const w = await begun([START_TASK, ...(hasNote ? [note] : []), ASK]);
      await w.bots.settled();
      w.pass(3 * DAY - 60_000);
      await w.bots.tend();
      expect((await w.task()).state).toBe("ASKING");
      w.pass(60_000);
      await w.bots.tend();
      const task = await w.task();
      expect(task).toMatchObject({
        state: "FAILED",
        ended_why: "No answer came.",
      });
      expect(w.posts).toHaveLength(hasNote ? 2 : 1);
      expect(task.result_id).toBe(hasNote ? w.posts[1].id : null);
      expect(await w.result()).toBe("FAILED");
      expect(w.edits.at(-1)?.content).toContain("didn't work out");
      const { ask_id } = task;
      expect(ask_id).toBeNull();
    }
  });

  it("keeps an answer that the look after all tasks saw first", async () => {
    const wait = gate();
    const w = await begun([START_TASK, ASK, wait.move, "In euros."]);
    await w.bots.settled();
    const task = await w.task();
    const { goesOn } = Tasks.prototype;
    const spy = vi
      .spyOn(Tasks.prototype, "goesOn")
      .mockImplementationOnce(async function (this: Tasks, ...of) {
        await w.bots.tend();
        return goesOn.apply(this, of);
      });
    const askId = task.ask_id ?? "";
    const given = { option: 0, text: null };
    const isTaken = await w.bots.answerAsk(task, cleo, w.state(), askId, given);
    spy.mockRestore();
    expect(isTaken).toBe(true);
    expect(await w.entries("ANSWERED")).toMatchObject([{ text: "Euros" }]);
    wait.open();
    await w.bots.settled();
    expect(w.ai.heard.join()).toContain('"answerTo":"Euros or pounds?"');
    expect(w.posts.at(-1)?.content).toBe("In euros.");
  });

  it("isn't answered once it was stopped, and leaves no answer behind", async () => {
    const w = await begun([START_TASK, ASK, "Fine"]);
    await w.bots.settled();
    const task = await w.task();
    const [answered, stopped] = await Promise.all([
      w.bots.answerAsk(task, cleo, w.state(), task.ask_id ?? "", {
        option: 0,
        text: null,
      }),
      w.bots.stopRun(w.by("cleo"), task.id),
    ]);
    await w.bots.settled();
    expect(stopped).toBe(true);
    expect((await w.task()).state).toBe("STOPPED");
    expect(await w.entries("ANSWERED")).toHaveLength(answered ? 1 : 0);
    expect(w.posts).toHaveLength(1);
    expect(await w.result()).toBe("STOPPED");
  });
});

describe("what people add", () => {
  it("is heard to its end, however long a reply to the card is", async () => {
    const long = (end: string) => `${"word ".repeat(790)}${end}`;
    const wait = gate();
    const w = await begun([START_TASK, wait.move, ASK, "Done"]);
    await wait.reached;
    const replyTo = w.posts[0].id;
    w.post(w.channel, "dan", long("and pounds"), { replyTo });
    await expect.poll(() => w.entries("ADDED")).toHaveLength(1);
    wait.open();
    await w.bots.settled();
    await w.ask(w.channel, "cleo", long("in euros"), { replyTo });
    const said = await w.entries();
    expect(said.find(({ kind }) => kind === "ADDED")?.text).toBe(
      long("and pounds"),
    );
    expect(said.find(({ kind }) => kind === "ANSWERED")?.text).toBe(
      long("in euros"),
    );
    expect(w.ai.heard.join()).toMatch(/and pounds[^]*in euros/);
  });

  it("isn't heard again when an older server kept only its beginning", async () => {
    const w = await begun([START_TASK, ASK, "Done"]);
    await w.bots.settled();
    const { id: taskId, ask_id: askId } = await w.task();
    const message = await w.ask(w.channel, "cleo", "word ".repeat(400), {
      replyTo: w.posts[0].id,
    });
    const [{ id, text }] = await w.entries("ANSWERED");
    const order = {
      who: `bot:${w.id}`,
      todo: { do: "TASK", in: "CHAT", taskId, askId },
      message,
      conversation: null,
      proved: true,
      isAgain: true,
    } as const;
    for (const [kept, isHeard] of [
      [text, true],
      [text.slice(0, 1000), true],
      ["Euros", false],
    ] as const) {
      await w.db
        .updateTable("bot_task_entries")
        .set({ text: kept })
        .where("id", "=", id)
        .execute();
      expect(await w.bots.took(order)).toBe(isHeard);
    }
  });

  it("reaches the AI before its next step", async () => {
    const wait = gate();
    const w = await begun([START_TASK, wait.move, ["next_step"], "Done"]);
    await wait.reached;
    const task = await w.task();
    expect(await w.bots.addTo(task, dan, "in euros")).toBe(true);
    // A second click.
    expect(await w.bots.addTo(task, dan, "in euros")).toBe(true);
    const reply = w.post(w.channel, "dan", "and pounds", {
      replyTo: w.posts[0].id,
    });
    await expect
      .poll(() => w.reactions.map(({ id }) => id))
      .toContain(reply.id);
    wait.open();
    await w.bots.settled();
    expect(await w.entries("ADDED")).toHaveLength(2);
    expect(w.ai.heard).toHaveLength(1);
    expect(w.ai.heard[0]).toMatch(/"from":"Dan".*in euros[^]*and pounds/);
    expect(w.posts).toHaveLength(2);
    expect(await w.bots.addTo(task, dan, "too late")).toBe(false);
  });

  it("is heard in the last second, or refused, never lost", async () => {
    for (let round = 0; round < 12; round++) {
      let adding: Promise<boolean> = Promise.resolve(false);
      const w = await begun([
        START_TASK,
        () => {
          adding = (async () => {
            for (let i = 0; i < round; i++) {
              await new Promise((resolve) => setTimeout(resolve, 1));
            }
            return w.bots.addTo(await w.task(), dan, "in euros");
          })();
        },
        "First",
        "Second",
      ]);
      await w.bots.settled();
      const isTaken = await adding;
      expect(w.ai.heard.join().includes("in euros")).toBe(isTaken);
      expect(await w.entries("ADDED")).toHaveLength(isTaken ? 1 : 0);
      expect(w.posts).toHaveLength(2);
      await w.close();
    }
    // Twelve whole chats, one after the other.
  }, 30_000);

  it("is a new question once the task is over", async () => {
    const w = await begun([START_TASK, "Done", "Another answer"]);
    await w.bots.settled();
    await w.ask(w.channel, "dan", "and in pounds?", { replyTo: w.posts[0].id });
    expect(w.posts.at(-1)?.content).toBe("Another answer");
    expect(await w.entries("ADDED")).toHaveLength(0);
  });

  it("has a limit, and is for those who may ask the bot", async () => {
    const w = await begun([START_TASK, ASK], {
      settings: { askers: "PEOPLE", askerIds: ["cleo"] },
    });
    await w.bots.settled();
    const task = await w.task();
    await expect(w.bots.addTo(task, dan, "x")).rejects.toThrow("may not ask");
    await expect(w.bots.addTo(task, cleo, "x".repeat(1001))).rejects.toThrow(
      "at most 1,000",
    );
    for (let i = 0; i < 20; i++) {
      expect(await w.bots.addTo(task, cleo, `more ${i}`)).toBe(true);
    }
    await expect(w.bots.addTo(task, cleo, "x")).rejects.toThrow("Enough");
  });
});

describe("the end of a task", () => {
  it("is there at once when somebody stops it, in any state", async () => {
    for (const how of ["button", "reply", "channel"]) {
      for (const isAsking of [true, false]) {
        const wait = gate();
        const w = await begun([
          START_TASK,
          isAsking ? ASK : wait.move,
          "Never",
        ]);
        if (isAsking) await w.bots.settled();
        else await wait.reached;
        w.pass(3 * 60_000);
        const task = await w.task();
        if (how === "button") {
          await expect(w.bots.stopRun(w.by("dan"), task.id)).rejects.toThrow(
            "Only whoever asked",
          );
          expect(await w.bots.stopRun(w.by("ann"), task.id)).toBe(true);
          expect(await w.bots.stopRun(w.by("ann"), task.id)).toBe(false);
        } else {
          const more = how === "reply" ? { replyTo: w.posts[0].id } : {};
          await w.ask(w.channel, "cleo", "@Fred stop", more);
        }
        await w.bots.settled();
        const name = how === "button" ? "Ann" : "Cleo";
        expect(await w.task()).toMatchObject({
          state: "STOPPED",
          ended_why: `${name} stopped it.`,
        });
        expect(w.edits).toHaveLength(1);
        expect(w.edits[0].content).toMatch(
          new RegExp(` · stopped by ${name} after \\d+ (s|min)$`),
        );
        expect(w.posts).toHaveLength(1);
        expect(await w.result()).toBe("STOPPED");
        expect(w.toldTasks.at(-1)?.state).toBe("STOPPED");
        await w.close();
      }
    }
  });

  it("is told once it is written down, however long its card takes", async () => {
    const ways: Array<(w: Awaited<ReturnType<typeof begun>>) => unknown> = [
      async (w) => w.bots.stopRun(w.by("cleo"), (await w.task()).id),
      async (w) => {
        w.pass(3 * DAY + 60_000);
        await w.bots.tend();
      },
    ];
    for (const end of ways) {
      const w = await begun([START_TASK, ASK]);
      await w.bots.settled();
      const seen: Array<Promise<string>> = [];
      w.deps.tellTask = ({ state }) => {
        if (state !== "ASKING") seen.push(w.result());
      };
      const { edit } = w.deps;
      w.deps.edit = async (id, content) => {
        await new Promise((resolve) => setTimeout(resolve, 50));
        return edit(id, content);
      };
      await end(w);
      await w.bots.settled();
      await new Promise((resolve) => setTimeout(resolve, 50));
      const results = await Promise.all(seen);
      expect(results.at(-1)).toBe(await w.result());
      expect(results.at(-1)).not.toBe("RUNNING");
      await w.close();
    }
  });

  it("comes with whatever takes the bot or the asker away", async () => {
    const ways: Array<(w: Awaited<ReturnType<typeof begun>>) => unknown> = [
      (w) => w.bots.pause(w.by("ann"), w.id, true),
      (w) => w.bots.quiet(w.by("dan"), w.id, "general-id", true),
      (w) => w.bots.removeChannel(w.by("ann"), w.id, "general-id"),
      (w) => w.bots.removeKey(w.by("ann"), w.id),
      (w) => w.bots.memberGone("team", "cleo"),
      (w) => w.bots.messageGone(w.question.id),
    ];
    for (const away of ways) {
      const w = await begun([START_TASK, ASK]);
      await w.bots.settled();
      await away(w);
      expect((await w.task()).state).toBe("STOPPED");
      expect(await w.result()).toBe("STOPPED");
      await w.close();
    }
  });

  it("takes the room along when the card is deleted, even while it posts", async () => {
    const w = await begun([START_TASK, "Done"]);
    let isFirst = true;
    w.world.beforePost = async () => {
      if (isFirst) return void (isFirst = false);
      await w.bots.messageGone(w.posts[0].id);
    };
    await w.bots.settled();
    await expect(w.task()).rejects.toThrow("no task");
    expect(
      await w.db.selectFrom("bot_task_entries").selectAll().execute(),
    ).toEqual([]);
    expect(await w.result()).toBe("ANSWERED");
    expect(w.edits).toEqual([]);
  });

  it("can't be stopped any more while its result is being posted", async () => {
    const w = await begun([START_TASK, "Done"]);
    let isFirst = true;
    let stopped: boolean | undefined;
    w.world.beforePost = async () => {
      if (isFirst) return void (isFirst = false);
      stopped = await w.bots.stopRun(w.by("cleo"), (await w.task()).id);
    };
    await w.bots.settled();
    expect(stopped).toBe(false);
    expect((await w.task()).state).toBe("DONE");
    expect(w.posts).toHaveLength(2);
    expect(await w.result()).toBe("ANSWERED");
  });

  it("says what went wrong, without the company's words, and gives what there is", async () => {
    const w = await begun([
      START_TASK,
      ["note", { text: "Tom offers 4 euros" }],
      ["make_file", { fileName: "a.csv", content: "a,b" }],
      () => ({ ...failed("STOPPED"), reason: "BLOCKED" }),
    ]);
    await w.bots.settled();
    const task = await w.task();
    expect(task).toMatchObject({
      state: "FAILED",
      ended_why: "My AI won't answer that.",
      result_id: w.posts[1].id,
    });
    expect(w.posts[1]).toMatchObject({
      content: "My AI won't answer that. What I found so far is in the task.",
      files: [{ fileName: "a.csv" }],
    });
    const [run] = await w.runs(w.id);
    expect(run.reason).toBe("The company's own words.");
  });

  it("begins anew when the talk got too long, twice at most", async () => {
    const tooLong = () => failed("TOO_LONG");
    const w = await begun([START_TASK, tooLong, tooLong, "There"]);
    await w.bots.settled();
    expect(w.asked).toHaveLength(3);
    expect(w.posts.at(-1)?.content).toBe("There");
    const again = await begun([START_TASK, tooLong, tooLong, tooLong, "No"]);
    await again.bots.settled();
    expect(again.asked).toHaveLength(3);
    expect((await again.task()).state).toBe("FAILED");
  });

  it("goes on in its talk after a short trouble", async () => {
    const w = await begun([START_TASK, () => failed("BUSY"), "There"]);
    await w.bots.settled();
    expect(w.asked[1].resume).toBeDefined();
    expect(w.posts.at(-1)?.content).toBe("There");
  });

  it("can still note something when its last request is tried again", async () => {
    const last = async (o: Asked) => {
      await o.between?.("LAST");
      return failed("BUSY");
    };
    const note: Move = ["note", { text: "Tom offers 4 euros" }];
    const w = await begun([START_TASK, last, note, "There"]);
    await w.bots.settled();
    expect(w.posts.at(-1)?.content).toBe("There");
    expect(await w.entries("NOTE")).toHaveLength(1);
    expect(await w.task()).toMatchObject({ state: "DONE", restarts: 0 });
  });

  it("waits for a computer that goes off during its last request, and says so", async () => {
    const last = async (o: Asked) => {
      await o.between?.("LAST");
      return failed("COMPUTER_OFF");
    };
    const w = await begun([START_TASK, last, "There"]);
    await expect.poll(async () => (await w.task()).state).toBe("WAITING");
    expect((await w.entries("NOTE")).map(({ text }) => text)).toEqual([
      expect.stringMatching(/computer is off\. I go on when it is on again\.$/),
    ]);
    await w.bots.tend();
    await w.bots.settled();
    expect(w.posts.at(-1)?.content).toBe("There");
    expect(await w.task()).toMatchObject({ state: "DONE", restarts: 0 });
  });

  it("comes when something it had read is closed before a note is shown", async () => {
    const all = await standIn();
    const id = await all.make({}, [
      ["general-id", "MENTIONED", true],
      ["help-id", "READS", true],
    ]);
    all.write("help-id", "dan", "a secret");
    plays(all, [
      START_TASK,
      ["read_messages", { channel: "help" }],
      () => all.bots.removeChannel(all.by("ann"), id, "help-id"),
      ["note", { text: "a secret" }],
      "a secret",
    ]);
    await all.ask("general-id", "cleo", "@Fred compare");
    const [run] = await all.runs(id);
    expect(run.result).toBe("FAILED");
    const entries = await entriesOf(all.db, run.id);
    expect(entries.map(({ kind }) => kind)).toEqual(["ENDED"]);
    expect(entries[0].text).toContain("isn't open here any more");
    expect(all.posts.at(-1)?.content).toContain("isn't open here any more");
    expect(JSON.stringify(all.posts)).not.toContain("secret");
  });
});

describe("a task and its server", () => {
  /** Another server on the same database, with the same chat. */
  const another = async (all: World) => {
    const other = new Bots(all.deps);
    await other.start(all.keys);
    return other;
  };

  it("goes on after a restart, from its room", async () => {
    const wait = gate();
    const w = await begun([
      START_TASK,
      ["note", { text: "Tom offers 4 euros" }],
      ["next_step"],
      wait.move,
    ]);
    await wait.reached;
    await w.bots.stop();
    expect(await w.task()).toMatchObject({ state: "WAITING", held_by: null });
    expect(w.edits).toEqual([]);
    const ai = plays(w.all, ["Tom is the cheapest."]);
    await w.bots.start(w.keys);
    await w.bots.settled();
    expect(ai.left).toEqual([]);
    expect(w.given()).toContain("Tom offers 4 euros");
    expect(w.given()).toContain("2. Compare (you were at this one)");
    expect(w.posts).toHaveLength(2);
    expect(await w.task()).toMatchObject({ state: "DONE", restarts: 0 });
    // What it cost before counts on.
    expect((await w.runs(w.id))[0].costUsd).toBeCloseTo(0.04);
  });

  it("isn't worked on twice, and is taken up when its server goes away", async () => {
    const wait = gate();
    const w = await begun([START_TASK, wait.move, "Never"]);
    await wait.reached;
    const other = await another(w.all);
    await other.settled();
    await other.tend();
    expect(w.asked).toHaveLength(1);
    // The first one doesn't say anything for over a minute.
    w.pass(61_000);
    plays(w.all, ["From the other one"]);
    await other.tend();
    await other.settled();
    expect(w.posts.at(-1)?.content).toBe("From the other one");
    expect((await w.task()).restarts).toBe(1);
    // It comes back, and finds that there is nothing left to do.
    await w.bots.tend();
    wait.open();
    await w.bots.settled();
    expect(w.posts).toHaveLength(2);
    expect(await w.result()).toBe("ANSWERED");
    await other.stop();
  });

  it("is stopped and answered on either of two servers", async () => {
    const wait = gate();
    const w = await begun([START_TASK, wait.move, "Never"]);
    await wait.reached;
    const other = await another(w.all);
    const { id } = await w.task();
    expect(await other.stopRun(w.by("cleo"), id)).toBe(true);
    await w.bots.tend();
    await w.bots.settled();
    expect(w.asked[0].signal.aborted).toBe(true);
    expect(w.posts).toHaveLength(1);

    const v = await begun([START_TASK, ASK, "Fine"]);
    await v.bots.settled();
    const second = await another(v.all);
    const task = await v.task();
    const given = { option: 0, text: null };
    const answers = await Promise.all(
      [v.bots, second].map((bots) =>
        bots.answerAsk(task, cleo, v.state(), task.ask_id ?? "", given),
      ),
    );
    expect(answers.filter(Boolean)).toHaveLength(1);
    await v.bots.settled();
    await second.settled();
    expect(v.asked).toHaveLength(2);
    expect(v.posts).toHaveLength(2);
    await other.stop();
    await second.stop();
  });

  it("doesn't go on in a talk that another server is ahead of", async () => {
    const w = await begun([
      START_TASK,
      ASK,
      ["note", { text: "Tom offers 4 euros" }],
      () => w.pass(1000),
      ASK,
      "In euros.",
    ]);
    await w.bots.settled();
    const other = await another(w.all);
    for (const bots of [other, w.bots]) {
      const task = await w.task();
      expect(task.state).toBe("ASKING");
      const given = { option: 0, text: null };
      await bots.answerAsk(task, cleo, w.state(), task.ask_id ?? "", given);
      await bots.settled();
    }
    expect(w.asked).toHaveLength(3);
    // The first server still has the talk of before the first answer.
    expect(w.asked[2].resume).toBeUndefined();
    expect(JSON.stringify(w.asked[2].turns)).toContain("Tom offers 4 euros");
    expect(w.posts.at(-1)?.content).toBe("In euros.");
    await other.stop();
  });

  it("doesn't go on in its old talk when another server crashed at it", async () => {
    const w = await begun([START_TASK, ASK]);
    await w.bots.settled();
    const other = await another(w.all);
    const wait = gate();
    plays(w.all, [wait.move]);
    const task = await w.task();
    const given = { option: 0, text: null };
    await other.answerAsk(task, cleo, w.state(), task.ask_id ?? "", given);
    // It has heard the answer, and says nothing any more.
    await wait.reached;
    w.pass(61_000);
    plays(w.all, ["In euros."]);
    await w.bots.tend();
    await w.bots.settled();
    expect((await w.task()).worked_ms).toBe(task.worked_ms);
    expect(w.asked).toHaveLength(3);
    expect(w.asked[2].resume).toBeUndefined();
    expect(JSON.stringify(w.asked[2].turns)).toContain("Euros");
    expect(w.posts.at(-1)?.content).toBe("In euros.");
    wait.open();
    await other.stop();
  });

  it("gets its card when the server went away before it was there", async () => {
    const all = await standIn();
    const id = await all.make();
    const wait = gate();
    plays(all, [START_TASK, wait.move]);
    let posts = 0;
    all.world.beforePost = () => {
      posts += 1;
      return posts === 1
        ? Promise.reject(new Error("away"))
        : Promise.resolve();
    };
    all.post("general-id", "cleo", "@Fred compare");
    await wait.reached;
    expect(all.posts).toEqual([]);
    await all.bots.stop();
    plays(all, ["Done"]);
    await all.bots.start(all.keys);
    await all.bots.settled();
    expect(all.posts.map(({ content }) => content)).toEqual([
      expect.stringContaining("Prices compared") as string,
      "Done",
    ]);
    expect((await all.runs(id))[0].result).toBe("ANSWERED");
  });

  it("notices an answer that came just before the server went away", async () => {
    const w = await begun([START_TASK, ASK, "Fine"]);
    await w.bots.settled();
    const task = await w.task();
    const { ask_id: askId } = task;
    await w.bots.answerAsk(task, cleo, w.state(), askId ?? "", {
      option: 0,
      text: null,
    });
    await w.bots.settled();
    // As if only the entry had been written.
    await changeTask(
      w.db,
      task.id,
      { state: "ASKING", ask_id: askId, asked_at: task.asked_at, door: "OPEN" },
      { states: ["DONE"] },
    );
    await w.db
      .updateTable("bot_runs")
      .set({ result: "RUNNING", ended_at: null })
      .execute();
    plays(w.all, ["Fine"]);
    await w.bots.tend();
    await w.bots.settled();
    expect(await w.task()).toMatchObject({ state: "DONE" });
    expect(w.posts).toHaveLength(2);
  });

  it("isn't gone on with after a day, nor forever", async () => {
    for (const change of [{}, { restarts: 5 }]) {
      const wait = gate();
      const w = await begun([START_TASK, wait.move]);
      await wait.reached;
      await w.db
        .updateTable("bot_tasks")
        .set(change.restarts ? change : { restarts: 0 })
        .execute();
      w.pass(change.restarts ? 61_000 : DAY + 61_000);
      const other = await another(w.all);
      await other.settled();
      expect(await w.task()).toMatchObject({
        state: "FAILED",
        ended_why: "Power Chat was restarted meanwhile.",
      });
      expect(await w.result()).toBe("FAILED");
      expect(w.asked).toHaveLength(1);
      await w.bots.tend();
      await other.stop();
      await w.bots.settled();
    }
  });
});

it("leaves no job behind that it proposed, when its answer never came", async () => {
  const wait = gate();
  const job = {
    title: "Weekly prices",
    task: "Compare the prices",
    when: { kind: "WEEKLY", days: ["FRI"], time: "16:00" },
    saidWhen: ["compare the offers"],
  };
  const w = await begun([
    START_TASK,
    wait.move,
    ["propose_job", job],
    "Here it is.",
  ]);
  await wait.reached;
  w.deps.post = () => Promise.reject(new Error("Operation aborted"));
  wait.open();
  await w.bots.settled();
  const jobs = () => w.db.selectFrom("bot_jobs").selectAll().execute();
  expect(await jobs()).toHaveLength(1);
  // As if its server had ended while it was writing, over a day ago.
  await w.bots.stop();
  const { id } = await w.task();
  const open = { state: "WORKING", held_until: null } as const;
  await changeTask(w.db, id, open, { states: ["FAILED"] });
  await w.db
    .updateTable("bot_runs")
    .set({ result: "RUNNING", ended_at: null })
    .execute();
  w.pass(DAY + 61_000);
  await w.bots.start(w.keys);
  await w.bots.settled();
  expect(await w.task()).toMatchObject({ state: "FAILED" });
  expect(await jobs()).toEqual([]);
});

describe("a standing job as a task", () => {
  it("has a card without a question, and tells of its end once", async () => {
    const all = await standIn();
    const id = await all.make();
    plays(all, [START_TASK, "The week"]);
    const started = await all.bots.startJob({
      id: "job",
      botId: id,
      serverId: "team",
      channelId: "general-id",
      conversationId: null,
      title: "The week",
      task: "Sum up the week",
      askerId: "ann",
      askerName: "Ann",
      plannedAt: new Date(all.deps.now()).toISOString(),
    });
    await all.bots.settled();
    expect(started).toHaveProperty("runId");
    expect(all.posts.map(({ replyTo }) => replyTo)).toEqual([null, null]);
    expect(all.toldTasks.at(-1)).toMatchObject({
      jobId: "job",
      questionId: null,
      state: "DONE",
    });
    expect(all.jobEnds).toHaveLength(1);
    expect(all.jobEnds[0]).toMatchObject({
      result: "ANSWERED",
      messageId: all.posts[1].id,
    });
  });
});

describe("rooms", () => {
  it("show what there is, and go after 90 days and with the bot", async () => {
    const w = await begun([START_TASK, ["note", { text: "x" }], "Done"]);
    await w.bots.settled();
    const { task, entries } = await w.bots.room(await w.task());
    expect(task.title).toBe("Prices compared");
    expect(entries.map(({ kind }: TaskEntry) => kind)).toEqual([
      "NOTE",
      "ENDED",
    ]);
    expect(entries.at(-1)?.text).toMatch(/^Done in \d+ s\.$/);
    const none = () => Promise.resolve(false);
    expect(await w.bots.tasksFor({ ids: [task.id] }, none)).toEqual([]);
    expect(await w.bots.tasksFor({ ids: [task.id] }, () => true)).toHaveLength(
      1,
    );
    w.pass(91 * DAY);
    await w.bots.tidy();
    expect(await w.bots.taskRow(task.id)).toBeNull();
    expect(await runById(w.db, task.id)).toBeUndefined();

    const v = await begun([START_TASK, "Done"]);
    await v.bots.settled();
    await v.bots.remove(v.by("ann"), v.id);
    expect(await v.db.selectFrom("bot_tasks").selectAll().execute()).toEqual(
      [],
    );
  });
});

it("puts nothing into the chat that a title brings along", () => {
  const card = (title: string, more = {}) =>
    cardOf({
      id: "t",
      title: plainLine(title, 60),
      state: "WORKING",
      worked_ms: 60_000,
      ended_why: null,
      ...more,
    } as BotTaskRow);
  expect(card("Prices")).toBe("[Prices](<?task=t>)");
  for (const title of [
    "a](https://evil.example) [b",
    "@everyone @Dan look",
    "one\ntwo\n# three",
    "[x](https://evil.example)",
    "![x](https://evil.example/a.png)",
    "`code` **bold** <b>",
  ]) {
    const text = card(title);
    expect(text).toMatch(/^\[[^\n]+\]\(<\?task=t>\)$/);
    expect(mentionsIn(text)).toEqual([]);
    const pieces = piecesOf(text);
    expect(pieces).toHaveLength(1);
    expect(JSON.stringify(pieces)).not.toMatch(/"(url|href|to)":"https/);
  }
  const ended_why = "[Tom](https://evil.example) stopped it.";
  const stopped = card("Prices", { state: "STOPPED", ended_why });
  expect(stopped).toMatch(/ · stopped by .+ after 1 min$/);
  expect(JSON.stringify(piecesOf(stopped))).not.toMatch(
    /"(url|href|to)":"https/,
  );
});

it("ticks steps, and replaces those that are open", () => {
  const steps = [
    { text: "a", state: "NOW" as const },
    { text: "b", state: "TODO" as const },
    { text: "c", state: "TODO" as const },
  ];
  const states = (list: ReturnType<typeof ticked>) =>
    list.map(({ state }) => state).join();
  expect(states(ticked(steps))).toBe("DONE,NOW,TODO");
  expect(states(ticked(steps, 1, 3))).toBe("DONE,TODO,NOW");
  expect(states(ticked(steps, undefined, "b"))).toBe("DONE,NOW,TODO");
  expect(states(ticked(steps, [1, 2, 3]))).toBe("DONE,DONE,DONE");
  expect(() => ticked(steps, 9)).toThrow("There are 3 steps");
  expect(() => ticked(steps, 0)).toThrow("There are 3 steps");
  const now = replanned(ticked(steps), ["x", "y"]);
  expect(now.map(({ text, state }) => `${text} ${state}`)).toEqual([
    "a DONE",
    "x NOW",
    "y TODO",
  ]);
  expect(() =>
    replanned(ticked(steps), Array(12).fill("x") as string[]),
  ).toThrow("at most 12");
  expect([900, 60_000, 6 * 60_000, 65 * 60_000].map(inWords)).toEqual([
    "1 s",
    "1 min",
    "6 min",
    "1 h 5 min",
  ]);
});

it("keeps a place from history in steps and in a note that can be read again", async () => {
  const all = await standIn();
  const id = await all.make();
  const mark = "{{2027-01-11T09:00Z}}";
  const words = "Mon, 11 Jan 2027, 10:00 (Berlin)";
  const link = `[${words}](<?time=2027-01-11T09:00Z&zone=Europe%2FBerlin>)`;
  all.write("general-id", `bot:${id}`, link);
  plays(all, [
    ["start_task", { title: mark, steps: [mark, "Write"] }],
    ["note", { text: mark }],
    "Done",
  ]);
  await all.ask("general-id", "cleo", "@Fred compare");
  const [task] = await tasksWhere(all.db, { botId: id });
  expect(task.title).toBe(words);
  expect(task.steps).toContain(words);
  const [note] = await entriesOf(all.db, task.id);
  expect(note.text).toBe(link);
});
