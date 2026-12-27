/**
 * What a bot hears of a message when the server stops after storing it and
 * before anybody did a thing with it: a question, a reply to a task, a "Stop".
 */
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { AskResult } from "../bot-ai/types.js";
import type { BotMessage } from "../bots/deps.js";
import {
  type Asked,
  nothingSpent,
  said as answered,
  SETTINGS,
  standIn,
} from "../bots/stand-in.js";
import { runById } from "../bots/store.js";
import { runIdOf } from "../bots/engine.js";
import { entriesOf, tasksWhere } from "../bots/task-store.js";
import { UNHEARD } from "../bots/unheard.js";
import { testDb } from "../stand-in-db.js";
import { Hearing } from "./hearing.js";
import {
  setUpSpoken,
  SPOKEN_NAMESPACE,
  type SpokenDB,
} from "./spoken-store.js";

const A_MINUTE = 60_000;

/** Bots, and a server that stops between a message and all that follows. */
async function office() {
  const all = await standIn();
  const { store, close } = await testDb();
  const db = await store.createNamespace<SpokenDB>(SPOKEN_NAMESPACE);
  await setUpSpoken(db);
  const begin = async () => {
    const hearing = new Hearing({
      db: () => Promise.resolve(db),
      now: () => all.deps.now(),
      bots: () => all.bots,
      services: () => ({ meant: () => Promise.resolve([]) }) as never,
      find: async (id) => (await all.deps.find([id])).at(0),
      warn: (text) => all.deps.warn(text),
    });
    await hearing.start();
    return hearing;
  };
  let hearing = await begin();
  onTestFinished(async () => {
    await hearing.stop();
    await close();
  });
  const settled = async () => {
    await hearing.settled();
    await all.bots.settled();
  };
  /** Posts, and stops before anybody hears of it, if `isCut` says so. */
  const say = async (
    channel: string,
    by: string,
    content: string,
    { replyTo, isCut = true }: { replyTo?: string; isCut?: boolean } = {},
  ) => {
    const message = all.write(channel, by, content, { replyTo });
    const conversation = all.conversations.get(message.serverId) ?? null;
    const state = conversation
      ? { ...all.state(), members: conversation.participants as never }
      : all.state();
    const said = { message, state, conversation, proved: true };
    const noted = await hearing.note(said);
    if (isCut) return message;
    noted?.stored(message);
    await settled();
    return message;
  };
  const restart = async () => {
    await hearing.stop();
    all.pass(1);
    await all.bots.stop();
    await all.bots.start(all.keys);
    hearing = await begin();
    await hearing.settled();
  };
  const under = (id: string) =>
    all.posts.filter(({ replyTo }) => replyTo?.id === id);
  /** Later on, the server looks for what still waits. */
  const look = async () => {
    all.pass(6_000);
    await hearing.look();
    await hearing.settled();
  };
  return { all, say, restart, under, settled, look };
}

const texts = (posts: readonly BotMessage[]) =>
  posts.map(({ content }) => content);

describe("a question that a server stopped at", () => {
  it.each(["a channel", "a direct conversation", "a group"])(
    "is answered once in %s",
    async (where) => {
      const { all, say, restart, under, settled } = await office();
      const id = await all.make({ directAskers: "EVERYONE" });
      let channel = "general-id";
      if (where === "a direct conversation") channel = all.talk("cleo", id);
      if (where === "a group") {
        channel = all.makeGroup("group-1", "ann", "cleo");
        const by = all.by("ann");
        await all.bots.setChannel(by, id, channel, "MENTIONED", false);
      }
      const question = await say(channel, "cleo", "@Fred hi");
      expect(under(question.id)).toEqual([]);
      await restart();
      await settled();
      await restart();
      await settled();
      expect(texts(under(question.id))).toEqual(["Hello!"]);
    },
  );

  it("is told of once when it is too late, or was changed", async () => {
    const { all, say, restart, under } = await office();
    await all.make();
    const late = await say("general-id", "cleo", "@Fred one");
    all.pass(16 * A_MINUTE);
    const changed = await say("general-id", "cleo", "@Fred two");
    changed.content = "@Fred three";
    const gone = await say("general-id", "cleo", "@Fred four");
    gone.deleted = true;
    await restart();
    await restart();
    expect(texts(under(late.id))).toEqual([UNHEARD.LATE]);
    expect(texts(under(changed.id))).toEqual([UNHEARD.CHANGED]);
    expect(under(gone.id)).toEqual([]);
    expect(all.asked).toEqual([]);
  });

  it("is told of when whoever asked may not any more", async () => {
    const { all, say, restart, under } = await office();
    const id = await all.make();
    const question = await say("general-id", "cleo", "@Fred one");
    await all.bots.save(all.by("ann"), id, {
      ...{ ...SETTINGS, model: "maker/model" },
      ...{ askers: "PEOPLE", askerIds: ["dan"] },
    });
    await restart();
    await restart();
    expect(texts(under(question.id))).toEqual([UNHEARD.REFUSED]);
    expect(all.asked).toEqual([]);
  });

  it("has the bot say nothing where it may not write any more", async () => {
    const { all, say, restart, under } = await office();
    const id = await all.make();
    const one = await say("general-id", "cleo", "@Fred one");
    await all.bots.removeChannel(all.by("ann"), id, "general-id");
    await restart();
    expect(under(one.id)).toEqual([]);
    const [run] = await all.runs(id);
    expect(run).toMatchObject({
      ...{ result: "REFUSED", reason: "It doesn't read this channel." },
    });
  });

  it("is refused as always when no server stopped", async () => {
    const { all, say, under } = await office();
    await all.make({ askers: "PEOPLE", askerIds: ["dan"] });
    const one = await say("general-id", "cleo", "@Fred one", { isCut: false });
    expect(under(one.id)).toEqual([]);
  });
});

/** An AI that never comes to an end by itself, until it is told to. */
const endless = ({ signal }: Asked) =>
  new Promise<AskResult>((resolve) => {
    const stopped = { ...nothingSpent, ok: false, reason: "STOPPED" } as const;
    const stop = () => resolve({ ...stopped, message: "Stopped.", costUsd: 0 });
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop);
  });

describe("a Stop that a server stopped at", () => {
  it("ends what was open then, however late, and nothing newer", async () => {
    const { all, say, restart, under, settled, look } = await office();
    const id = await all.make();
    all.world.think = endless;
    const old = all.post("general-id", "cleo", "@Fred one");
    await vi.waitFor(() => expect(all.asked).toHaveLength(1));
    const stop = await say("general-id", "cleo", "@Fred stop");
    const newer = all.post("general-id", "cleo", "@Fred two");
    await vi.waitFor(async () => expect(await all.runs(id)).toHaveLength(2));
    all.pass(20 * A_MINUTE);
    const resultOf = async (question: { id: string }) =>
      (await runById(all.db, runIdOf(id, question.id)))?.result;
    await restart();
    // The bots take up what they were at first, and then it is stopped.
    await vi.waitFor(async () => {
      await look();
      expect(await resultOf(old)).toBe("STOPPED");
      expect(await resultOf(newer)).toBe("RUNNING");
    });
    expect(under(stop.id)).toEqual([]);
    await all.bots.stop();
    all.world.think = () => Promise.resolve(answered("Here I am"));
    await restart();
    await settled();
    expect(texts(under(newer.id))).toEqual(["Here I am"]);
    expect(under(old.id)).toEqual([]);
  });
});

describe("a Stop while the bots take up what they were at", () => {
  it("waits until they have it, and then ends it", async () => {
    const { all, say, settled, restart, look } = await office();
    const id = await all.make();
    all.world.think = endless;
    const old = all.post("general-id", "cleo", "@Fred one");
    await vi.waitFor(() => expect(all.asked).toHaveLength(1));
    await say("general-id", "cleo", "@Fred stop");
    // Whether it was answered already takes long to find out.
    const { find } = all.deps;
    let goOn = () => {};
    const gate = new Promise<void>((resolve) => (goOn = resolve));
    all.deps.find = async (ids) => {
      if (ids[0].startsWith("bot-")) await gate;
      return find(ids);
    };
    await restart();
    goOn();
    all.deps.find = find;
    await vi.waitFor(async () => {
      await look();
      const run = await runById(all.db, runIdOf(id, old.id));
      expect(run?.result).toBe("STOPPED");
    });
    await settled();
  });
});

describe("a reply to a task that a server stopped at", () => {
  /** A task whose bot asks something, or works on. */
  const atWork = async (isAsking: boolean) => {
    const at = await office();
    const { all } = at;
    const id = await all.make();
    let step = 0;
    const heard: string[] = [];
    all.world.think = async (options) => {
      const run = (name: string, args: object) =>
        options.tools
          .find((one) => one.name === name)!
          .run(args, options.signal);
      if (step++ === 0) {
        const steps = ["Read", "Write"];
        await run("start_task", { title: "Prices", steps });
        if (!isAsking) return endless(options);
        const options_ = ["Euros", "Pounds"];
        await run("ask_person", { question: "Which?", options: options_ });
        return {
          ...answered(""),
          endedBy: "PAUSE",
          state: { provider: "OPENROUTER", model: "maker/model", bytes: 10 },
        } as never;
      }
      heard.push((await options.between?.("STEP")) ?? "");
      heard.push(JSON.stringify(options.turns));
      return answered("All done");
    };
    all.post("general-id", "cleo", "@Fred compare");
    const task = async () => (await tasksWhere(all.db, { botId: id }))[0];
    const state = isAsking ? "ASKING" : "WORKING";
    await vi.waitFor(async () => expect((await task()).state).toBe(state));
    const card = all.posts[0].id;
    const entries = async (kind: string) =>
      (await entriesOf(all.db, (await task()).id)).filter(
        (entry) => entry.kind === kind,
      );
    return { ...at, id, task, card, entries, heard };
  };

  it("answers its question once", async () => {
    const w = await atWork(true);
    await w.say("general-id", "cleo", "Euros", { replyTo: w.card });
    await w.restart();
    await w.settled();
    await w.restart();
    await w.settled();
    expect(await w.entries("ANSWERED")).toMatchObject([{ text: "Euros" }]);
    expect((await w.task()).state).toBe("DONE");
    // No question of its own, and one end.
    expect(await w.all.runs(w.id)).toHaveLength(1);
    expect(texts(w.all.posts).filter((text) => text === "All done")).toEqual([
      "All done",
    ]);
  });

  it("adds to it once", async () => {
    const w = await atWork(false);
    await w.say("general-id", "cleo", "And in Rome", { replyTo: w.card });
    await w.restart();
    await w.settled();
    await w.restart();
    await w.settled();
    expect(await w.entries("ADDED")).toMatchObject([{ text: "And in Rome" }]);
    expect(w.heard.join().match(/And in Rome/g)).toHaveLength(1);
    expect(await w.all.runs(w.id)).toHaveLength(1);
  });

  it.each([
    ["an answer", true, "Euros"],
    ["something added", false, "And in Rome"],
  ])("isn't heard again when %s got there", async (_what, isAsking, text) => {
    const w = await atWork(isAsking);
    const { all } = w;
    const message = await w.say("general-id", "cleo", text, {
      replyTo: w.card,
    });
    // The server before did it, and stopped before it noted so.
    const said = { message, state: all.state(), conversation: null };
    const [one] = await all.bots.meant(said as never);
    await all.bots.carryOut({ ...one, ...said, proved: true, isAgain: false });
    if (isAsking) await all.bots.settled();
    await w.restart();
    await w.settled();
    expect(await all.runs(w.id)).toHaveLength(1);
    const kind = isAsking ? "ANSWERED" : "ADDED";
    expect(await w.entries(kind)).toMatchObject([{ text }]);
    expect(texts(all.posts).filter((one) => one === "All done")).toHaveLength(
      1,
    );
  });

  it("stops it", async () => {
    const w = await atWork(false);
    await w.say("general-id", "cleo", "stop", { replyTo: w.card });
    await w.restart();
    await w.settled();
    expect((await w.task()).state).toBe("STOPPED");
    expect(await w.all.runs(w.id)).toHaveLength(1);
  });
});
