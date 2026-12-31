import { describe, expect, it } from "vitest";
import type { AskResult } from "../bot-ai/types.js";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { Bots } from "./index.js";
import type { JobInput, JobsBy } from "./jobs.js";
import { jobById } from "./jobs-store.js";
import { NotStored } from "../write-requests.js";
import { type Asked, said, standIn } from "./stand-in.js";
import { UNHEARD } from "./unheard.js";

const { actions } = ChatServer;
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const BERLIN = "Europe/Berlin";

/** Saturday, 26 December 2026, 10:00 in UTC. */
async function setUp(
  ...of: Parameters<Awaited<ReturnType<typeof standIn>>["make"]>
) {
  const all = await standIn();
  const botId = await all.make(...of);
  const { jobs } = all.bots;
  const jobFor = (more: Partial<JobInput> = {}): JobInput => ({
    botId,
    channelId: "general-id",
    title: "The day",
    task: "Sum up the day",
    when: {
      kind: "WEEKLY",
      days: ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"],
      time: "12:00",
      zone: BERLIN,
    },
    ...more,
  });
  const look = async () => {
    await jobs.look();
    await all.bots.settled();
  };
  const now = () => all.deps.now();
  return {
    ...all,
    botId,
    jobs,
    jobFor,
    look,
    save: (more?: Partial<JobInput>, by = "ann") =>
      jobs.save(all.by(by), jobFor(more)),
    list: (who = "ann", of = {}, zone = "UTC") =>
      jobs.list(all.by(who), of, zone),
    row: async (id: string) => {
      const row = await jobById(all.db, id);
      if (!row) throw new Error("no such job");
      return row;
    },
    /** To a moment of that day or later, and has a look. */
    at: async (iso: string) => {
      all.pass(Date.parse(iso) - now());
      await look();
    },
    contents: () => all.posts.map(({ content }) => content),
  };
}
type All = Awaited<ReturnType<typeof setUp>>;

/** What the AI hears back, a refusal too. */
const propose = (options: Asked, job: object) =>
  options.call("propose_job", job).catch((error: Error) => error.message);

/** The AI proposes this, and says something. */
const proposes =
  (...jobs: object[]) =>
  async (options: Asked): Promise<AskResult> => {
    const answers = [];
    for (const job of jobs) answers.push(await propose(options, job));
    return said(answers.length ? `Here it is. ${answers.join(" ")}` : "Here.");
  };
const FRIDAYS = {
  title: "Weekly numbers",
  task: "Sum up the week's numbers",
  when: { kind: "WEEKLY", days: ["FRI"], time: "16:00" },
  saidWhen: ["every Friday at four"],
};
const proposed = async (all: All, who = "cleo") => {
  all.world.think = proposes(FRIDAYS);
  await all.ask(
    "general-id",
    who,
    "@Fred sum up the numbers every Friday at four",
  );
  const [job] = await all.list();
  return job;
};
const refusal = (promise: Promise<unknown>) =>
  promise.then(
    () => "it worked",
    (error: Error) => error.message,
  );

describe("when a job runs", () => {
  it("comes at its time, once, and then the next day", async () => {
    const all = await setUp();
    const { id } = await all.save();
    await all.at("2026-12-26T10:59:00.000Z");
    expect(all.contents()).toEqual([]);
    await all.at("2026-12-26T11:00:10.000Z");
    await all.look();
    expect(all.contents()).toEqual(["Hello!"]);
    expect(all.jobEnds).toMatchObject([{ jobId: id, result: "ANSWERED" }]);
    expect(await all.list()).toMatchObject([
      {
        state: "ON",
        running: false,
        lastResult: "ANSWERED",
        lastMessageId: all.posts[0].id,
        nextAt: "2026-12-27T11:00:00.000Z",
      },
    ]);
    await all.at("2026-12-27T11:00:00.000Z");
    expect(all.posts).toHaveLength(2);
    expect(all.posts[1].replyTo).toBeNull();
  });

  it("says what it is, whose, and what it wrote last time", async () => {
    const all = await setUp();
    await all.save();
    all.world.think = () =>
      Promise.resolve(
        said(
          "**Three** new customers. Monday 2027-01-11 10:00 (Europe/Berlin)",
        ),
      );
    await all.at("2026-12-26T11:00:00.000Z");
    expect(all.given()).toMatch(/standing job of yours in #general: "The day"/);
    expect(all.given()).toMatch(/say_nothing/);
    expect(all.given()).not.toMatch(/last time, /);
    all.asked.length = 0;
    await all.at("2026-12-27T11:00:00.000Z");
    expect(all.given()).toMatch(
      /What you wrote for this job last time, Sat, 26 Dec 2026, 11:00 UTC \{\{2026-12-26T11:00Z\}\}:\n"Three new customers\. Mon, 11 Jan 2027, 10:00 \(Berlin\)"/,
    );
    // Deleted since: that is gone for the bot, too.
    all.messages.forEach((message) => (message.deleted = true));
    all.asked.length = 0;
    await all.at("2026-12-28T11:00:00.000Z");
    expect(all.given()).not.toMatch(/Three/);
  });

  it("can keep quiet, and proposes no jobs of its own", async () => {
    const all = await setUp();
    await all.save();
    all.world.think = async (options) => {
      expect(options.tools.map(({ name }) => name)).not.toContain(
        "propose_job",
      );
      await options.call("say_nothing", { reason: "nothing new" });
      return said("");
    };
    await all.at("2026-12-26T11:00:00.000Z");
    expect(all.posts).toEqual([]);
    expect((await all.list())[0]).toMatchObject({
      lastResult: "SILENT",
      state: "ON",
    });
  });

  it("can keep quiet, too, where its AI can't use tools", async () => {
    const all = await setUp();
    await all.db.updateTable("bots").set({ uses_tools: false }).execute();
    await all.save();
    all.world.think = () => Promise.resolve(said("say_nothing"));
    await all.at("2026-12-26T11:00:00.000Z");
    expect(all.given()).toContain("write only say_nothing");
    expect(all.posts).toEqual([]);
    expect((await all.list())[0]).toMatchObject({ lastResult: "SILENT" });
    // Somebody who asks gets what it wrote: they were told of no such word.
    await all.ask("general-id", "cleo", "@Fred which word keeps you quiet?");
    expect(all.contents()).toEqual(["say_nothing"]);
  });

  it("can keep quiet also after it made something", async () => {
    const chart = {
      kind: "COLUMNS",
      title: "Sales",
      labels: ["May", "June"],
      series: [{ name: "", values: [4, 5] }],
    };
    const file = { fileName: "list.csv", content: "a,b" };
    for (const [name, args, isTask] of [
      ["make_chart", chart, false],
      ["make_file", file, false],
      ["make_file", file, true],
    ] as const) {
      const all = await setUp();
      await all.save();
      all.world.think = async ({ call }) => {
        if (isTask) {
          await call("start_task", { title: "Sales", steps: ["Look", "Draw"] });
        }
        await call(name, args);
        await call("say_nothing", { reason: "nothing new" });
        return said("");
      };
      await all.at("2026-12-26T11:00:00.000Z");
      expect((await all.list())[0]).toMatchObject({ lastResult: "SILENT" });
      // The card of a task notifies nobody.
      expect(all.posts.map(({ isQuiet }) => isQuiet)).toEqual(
        isTask ? [true] : [],
      );
    }
  });

  it("keeps its time of day when the clocks change", async () => {
    const all = await setUp();
    all.pass(Date.parse("2027-03-27T10:00:00.000Z") - all.deps.now());
    const { nextAt } = await all.save();
    expect(nextAt).toBe("2027-03-27T11:00:00.000Z");
    await all.at("2027-03-27T11:00:00.000Z");
    expect((await all.list())[0].nextAt).toBe("2027-03-28T10:00:00.000Z");
  });

  it("two servers with one database start it once", async () => {
    const all = await setUp();
    await all.save();
    // Locks of its own, as another process has them.
    const locks = new Map<string, Promise<unknown>>();
    const other = new Bots({
      ...all.deps,
      lock: (key, task) => {
        const run = (locks.get(key) ?? Promise.resolve()).then(task, task);
        locks.set(
          key,
          run.catch(() => undefined),
        );
        return run;
      },
      jobEnded: (end) => other.jobEnded(end),
    });
    await other.start(all.keys);
    all.pass(HOUR);
    await Promise.all([all.jobs.look(), other.jobs.look()]);
    await Promise.all([all.bots.settled(), other.settled()]);
    expect(all.posts).toHaveLength(1);
    expect(all.asked).toHaveLength(1);
    await other.stop();
  });

  it("two that press at once run it once", async () => {
    const all = await setUp();
    const { id } = await all.save();
    const results = await Promise.all(
      ["ann", "olga"].map((who) => refusal(all.jobs.runNow(all.by(who), id))),
    );
    expect(results.sort()).toEqual(["It is at it already.", "it worked"]);
    await all.bots.settled();
    expect(all.posts).toHaveLength(1);
    // Beside its times: they stay.
    expect((await all.list())[0].nextAt).toBe("2026-12-26T11:00:00.000Z");
  });

  it("after a day off runs once if it isn't late, or waits", async () => {
    const all = await setUp();
    await all.save();
    // Days of it, and the last one two hours ago.
    await all.at("2026-12-29T13:00:00.000Z");
    expect(all.posts).toHaveLength(1);
    await all.at("2026-12-30T17:00:00.000Z");
    expect(all.posts).toHaveLength(1);
    expect((await all.list())[0]).toMatchObject({
      state: "ON",
      nextAt: "2026-12-31T11:00:00.000Z",
    });
  });

  it("one that comes once and was missed waits for a person", async () => {
    const all = await setUp();
    const when = {
      kind: "ONCE",
      date: "2026-12-26",
      time: "12:00",
      zone: BERLIN,
    };
    const { id } = await all.save({ when });
    await all.at("2026-12-27T11:00:00.000Z");
    expect(all.posts).toEqual([]);
    expect(await all.list()).toMatchObject([
      { state: "PAUSED", pausedWhy: "Power Chat was off at that time." },
    ]);
    expect(await refusal(all.jobs.pause(all.by("ann"), id, false))).toMatch(
      /time is over/,
    );
    await all.jobs.runNow(all.by("ann"), id);
    await all.bots.settled();
    expect(all.posts).toHaveLength(1);
  });

  it("one that comes once is done then, and leaves the list", async () => {
    const all = await setUp();
    const when = {
      kind: "ONCE",
      date: "2026-12-26",
      time: "12:00",
      zone: BERLIN,
    };
    const { id } = await all.save({ when });
    await all.at("2026-12-26T11:00:00.000Z");
    expect(all.posts).toHaveLength(1);
    expect(await all.list()).toEqual([]);
    expect(await all.jobs.one(all.by("cleo"), id, null)).toMatchObject({
      state: "DONE",
      nextAt: null,
    });
  });

  it("one that comes once is done also when it was paused while it ran", async () => {
    const all = await setUp();
    const when = {
      kind: "ONCE",
      date: "2026-12-26",
      time: "12:00",
      zone: BERLIN,
    };
    let done: (result: AskResult) => void = () => undefined;
    all.world.think = () => new Promise((resolve) => (done = resolve));
    const { id } = await all.save({ when });
    all.pass(Date.parse("2026-12-26T11:00:00.000Z") - all.deps.now());
    await all.jobs.look();
    await expect.poll(() => all.asked.length).toBe(1);
    await all.jobs.pause(all.by("ann"), id, true);
    done(said("The day"));
    await all.bots.settled();
    expect(all.contents()).toEqual(["The day"]);
    expect(await all.list()).toEqual([]);
    expect(await all.jobs.one(all.by("ann"), id, null)).toMatchObject({
      state: "DONE",
      pausedWhy: null,
    });
  });

  it("one that comes once, was paused and didn't work can get a new time", async () => {
    const all = await setUp();
    const when = {
      kind: "ONCE",
      date: "2026-12-26",
      time: "12:00",
      zone: BERLIN,
    };
    let done: (result: AskResult) => void = () => undefined;
    all.world.think = () => new Promise((resolve) => (done = resolve));
    const { id } = await all.save({ when });
    all.pass(Date.parse("2026-12-26T11:00:00.000Z") - all.deps.now());
    await all.jobs.look();
    await expect.poll(() => all.asked.length).toBe(1);
    await all.jobs.pause(all.by("ann"), id, true);
    done({ ...said(""), ok: false, reason: "OTHER", message: "No." } as never);
    await all.bots.settled();
    expect(await all.list()).toMatchObject([
      { state: "PAUSED", pausedWhy: "Ann paused it.", lastResult: "FAILED" },
    ]);
    await all.save({ id, when: { ...when, date: "2026-12-27" } });
    await all.jobs.pause(all.by("ann"), id, false);
    all.world.think = () => Promise.resolve(said("A day later"));
    await all.at("2026-12-27T11:00:00.000Z");
    expect(all.contents()).toEqual(["A day later"]);
    expect(await all.list()).toEqual([]);
  });

  it("is handed over again if the server stopped in between", async () => {
    const all = await setUp();
    const { id } = await all.save();
    const planned = "2026-12-26T11:00:00.000Z";
    await all.db
      .updateTable("bot_jobs")
      .set({
        next_at: "2026-12-27T11:00:00.000Z",
        handed_for: planned,
        handed_at: planned,
      })
      .execute();
    await all.at("2026-12-26T11:01:00.000Z");
    expect(all.posts).toEqual([]);
    await all.at("2026-12-26T11:03:00.000Z");
    expect(all.posts).toHaveLength(1);
    expect(await all.row(id)).toMatchObject({ handed_at: null, run_id: null });
  });

  it("that comes once waits for a person if that is found too late", async () => {
    const all = await setUp();
    const when = {
      kind: "ONCE",
      date: "2026-12-26",
      time: "12:00",
      zone: BERLIN,
    };
    const { id } = await all.save({ when });
    const planned = "2026-12-26T11:00:00.000Z";
    await all.db
      .updateTable("bot_jobs")
      .set({ next_at: null, handed_for: planned, handed_at: planned })
      .execute();
    all.jobsChanged.length = 0;
    await all.at("2026-12-26T18:00:00.000Z");
    expect(all.posts).toEqual([]);
    expect(all.jobsChanged).toHaveLength(1);
    expect(await all.list()).toMatchObject([
      { id, state: "PAUSED", pausedWhy: "It couldn't run on time." },
    ]);
    await all.jobs.runNow(all.by("ann"), id);
    await all.bots.settled();
    expect(all.posts).toHaveLength(1);
  });

  it("that repeats just goes on if that is found too late", async () => {
    const all = await setUp();
    const { id } = await all.save();
    const planned = "2026-12-26T11:00:00.000Z";
    const next_at = "2026-12-27T11:00:00.000Z";
    await all.db
      .updateTable("bot_jobs")
      .set({ next_at, handed_for: planned, handed_at: planned })
      .execute();
    await all.at("2026-12-26T18:00:00.000Z");
    expect(all.posts).toEqual([]);
    expect(await all.row(id)).toMatchObject({
      state: "ON",
      next_at,
      handed_at: null,
    });
  });

  it("learns of an end that nobody told", async () => {
    const all = await setUp();
    const { id } = await all.save();
    await all.db.updateTable("bot_jobs").set({ run_id: "lost" }).execute();
    await all.look();
    expect(await all.row(id)).toMatchObject({
      run_id: null,
      last_result: "STOPPED",
    });
  });

  it("skips a time while it is still at the last one", async () => {
    const all = await setUp();
    const { id } = await all.save();
    let done: (result: AskResult) => void = () => undefined;
    all.world.think = () => new Promise((resolve) => (done = resolve));
    await all.jobs.runNow(all.by("ann"), id);
    await expect.poll(() => all.asked.length).toBe(1);
    all.pass(HOUR);
    await all.jobs.look();
    expect((await all.list())[0]).toMatchObject({
      running: true,
      nextAt: "2026-12-27T11:00:00.000Z",
    });
    done(said("At last"));
    await all.bots.settled();
    expect(all.contents()).toEqual(["At last"]);
  });

  it("changed while it runs, it keeps the change and its end", async () => {
    const all = await setUp();
    const { id } = await all.save();
    let done: (result: AskResult) => void = () => undefined;
    all.world.think = () => new Promise((resolve) => (done = resolve));
    await all.jobs.runNow(all.by("ann"), id);
    await expect.poll(() => all.asked.length).toBe(1);
    await all.save({ id, title: "The evening" }, "olga");
    done(said("Done"));
    await all.bots.settled();
    expect(await all.list()).toMatchObject([
      {
        title: "The evening",
        madeByName: "Olga",
        running: false,
        lastResult: "ANSWERED",
      },
    ]);
  });

  it("deleted while it runs, it writes nothing any more", async () => {
    const all = await setUp();
    const { id } = await all.save();
    all.world.think = ({ signal }) =>
      new Promise((resolve) =>
        signal.addEventListener("abort", () => resolve(said("Too late"))),
      );
    await all.jobs.runNow(all.by("ann"), id);
    await expect.poll(() => all.asked.length).toBe(1);
    expect(await all.jobs.remove(all.by("olga"), id)).toBe(true);
    await all.bots.settled();
    expect(all.posts).toEqual([]);
    expect(await all.list()).toEqual([]);
    expect(await all.jobs.remove(all.by("olga"), id)).toBe(false);
  });
});

describe("a job that doesn't work", () => {
  const fails = (): Promise<AskResult> =>
    Promise.resolve({
      ...said(""),
      ok: false,
      reason: "BROKEN_OFF",
      message: "The AI had a problem.",
    } as AskResult);

  it("pauses after three times in a row, and says so once", async () => {
    const all = await setUp();
    const { id } = await all.save({ title: "News for @everyone" });
    all.world.think = fails;
    for (const day of [26, 27]) await all.at(`2026-12-${day}T11:00:00.000Z`);
    expect(all.posts).toEqual([]);
    await all.at("2026-12-28T11:00:00.000Z");
    expect(all.posts).toHaveLength(1);
    expect(all.contents()[0]).toMatch(
      /I have paused my job “News for @\u200beveryone”: it didn't work 3 times/,
    );
    expect((await all.list())[0]).toMatchObject({
      state: "PAUSED",
      nextAt: null,
      lastWhy: "The AI had a problem.",
    });
    await all.at("2026-12-29T11:00:00.000Z");
    expect(all.posts).toHaveLength(1);
    // Put on again, it counts from the beginning.
    await all.jobs.pause(all.by("olga"), id, false);
    await all.at("2026-12-30T11:00:00.000Z");
    expect(await all.row(id)).toMatchObject({ state: "ON", failures: 1 });
  });

  it("starts to count again after one that worked", async () => {
    const all = await setUp();
    const { id } = await all.save();
    for (const [day, think] of [
      [26, fails],
      [27, fails],
      [28, () => Promise.resolve(said("Fine"))],
      [29, fails],
    ] as const) {
      all.world.think = think;
      await all.at(`2026-12-${day}T11:00:00.000Z`);
    }
    expect(await all.row(id)).toMatchObject({ state: "ON", failures: 1 });
    expect(all.contents()).toEqual(["Fine"]);
  });

  it("isn't a failure when the money is used up", async () => {
    const all = await setUp({ dailyLimitUsd: 0.1 });
    const { id } = await all.save();
    all.world.think = () => Promise.resolve(said("One", 0.2));
    await all.jobs.runNow(all.by("ann"), id);
    await all.bots.settled();
    await all.at("2026-12-26T11:00:00.000Z");
    expect((await all.list())[0]).toMatchObject({
      state: "ON",
      lastResult: "REFUSED",
      nextAt: "2026-12-27T11:00:00.000Z",
    });
    expect((await all.list())[0].lastWhy).toMatch(/used up/);
  });

  it("one that comes once says so, as nobody would notice", async () => {
    const all = await setUp();
    const when = {
      kind: "ONCE",
      date: "2026-12-26",
      time: "12:00",
      zone: BERLIN,
    };
    await all.save({ when });
    all.world.think = fails;
    await all.at("2026-12-26T11:00:00.000Z");
    expect(all.contents()).toEqual([
      "It is time for “The day”, and it didn't work. The AI had a problem.",
    ]);
    expect((await all.list())[0].state).toBe("PAUSED");
  });
});

describe("whom it acts for", () => {
  /** Lets something happen to the job, and sees what becomes of it. */
  const after = async (
    all: All,
    task: () => unknown,
  ): Promise<string | null> => {
    await task();
    const [job] = await all.list("olga");
    await all.at("2026-12-26T11:00:00.000Z");
    expect(all.asked).toEqual([]);
    expect(all.posts).toEqual([]);
    expect(job).toMatchObject({ state: "PAUSED", nextAt: null });
    return job.pausedWhy;
  };

  it("stands still with a reason once its maker is gone or lost their rights", async () => {
    const gone = await setUp();
    // Olga answers for the bot: it goes on, and Ann's job doesn't.
    const takeOver = async (all: All) => {
      await all.bots.save(all.by("olga"), all.botId, {
        ...(await all.bots.list(all.by("olga")))[0],
        owner: "olga",
      } as never);
      await all.db.updateTable("bots").set({ owner: "olga" }).execute();
    };
    await gone.save();
    await takeOver(gone);
    expect(
      await after(gone, () =>
        gone.change([actions.removeMember({ id: "ann" })]),
      ),
    ).toMatch(/^Ann set it up and isn't in the chat any more\.$/);

    const demoted = await setUp();
    await demoted.save();
    await takeOver(demoted);
    expect(
      await after(demoted, () =>
        demoted.change([
          actions.unassignRole({ memberId: "ann", roleId: "admin" }),
        ]),
      ),
    ).toMatch(/^Ann set it up and is no administrator any more\.$/);
    // Another administrator puts it on again, and answers for it.
    const [{ id }] = await demoted.list("olga");
    expect(
      await demoted.jobs.pause(demoted.by("olga"), id, false),
    ).toMatchObject({ state: "ON", madeByName: "Olga", pausedWhy: null });
    await demoted.at("2026-12-27T11:00:00.000Z");
    expect(demoted.posts).toHaveLength(1);

    const banned = await setUp();
    await banned.save();
    await takeOver(banned);
    expect(await after(banned, () => banned.out.add("ann"))).toMatch(/Ann/);
  });

  it("stands still while the bot is paused, away or quiet, and goes on by itself", async () => {
    const all = await setUp();
    await all.save();
    await all.bots.pause(all.by("ann"), all.botId, true);
    expect((await all.list())[0]).toMatchObject({
      state: "PAUSED",
      pausedWhy: "The bot is paused.",
    });
    await all.at("2026-12-26T11:00:00.000Z");
    expect(all.asked).toEqual([]);
    await all.bots.pause(all.by("ann"), all.botId, false);
    expect((await all.list())[0]).toMatchObject({ state: "ON" });
    await all.bots.quiet(all.by("ann"), all.botId, "general-id", true);
    expect((await all.list())[0].pausedWhy).toMatch(/quiet/);
    await all.bots.quiet(all.by("ann"), all.botId, "general-id", false);
    await all.at("2026-12-27T11:00:00.000Z");
    expect(all.posts).toHaveLength(1);
    await all.bots.removeChannel(all.by("ann"), all.botId, "general-id");
    expect((await all.list())[0].pausedWhy).toBe(
      "The bot isn't in this channel.",
    );
  });

  it("goes with its channel, its bot and its chat", async () => {
    const all = await setUp({}, [
      ["general-id", "MENTIONED", true],
      ["help-id", "MENTIONED", true],
    ]);
    await all.save({ channelId: "help-id" });
    const { id } = await all.save();
    all.change([actions.removeChannel({ id: "help-id" })]);
    await all.bots.tidy();
    expect((await all.list()).map((job) => job.id)).toEqual([id]);
    await all.bots.remove(all.by("ann"), all.botId);
    expect(await jobById(all.db, id)).toBeUndefined();
  });
});

describe("who sees and changes a job", () => {
  it("a private channel's job isn't there for anyone outside", async () => {
    const all = await setUp({}, [["ops-id", "MENTIONED", true]]);
    const { id } = await all.save({ channelId: "ops-id" });
    expect(await all.list("dan")).toHaveLength(1);
    for (const who of ["cleo", "eve"]) {
      expect(await all.list(who)).toEqual([]);
      expect(await all.list(who, { channelId: "ops-id" })).toEqual([]);
      expect(await all.jobs.one(all.by(who), id, null)).toBeNull();
      const words = "There is no such job any more.";
      expect(await refusal(all.jobs.pause(all.by(who), id, true))).toBe(words);
      expect(await refusal(all.jobs.runNow(all.by(who), id))).toBe(words);
      expect(await all.jobs.remove(all.by(who), id)).toBe(false);
    }
    // Dan sees it and can't change it.
    expect((await all.list("dan"))[0].mayChange).toBe(false);
    for (const task of [
      () => all.jobs.pause(all.by("dan"), id, true),
      () => all.jobs.runNow(all.by("dan"), id),
      () => all.jobs.remove(all.by("dan"), id),
    ]) {
      expect(await refusal(task())).toBe(
        "Only Ann or an administrator can do that.",
      );
    }
    expect((await all.row(id)).state).toBe("ON");
  });

  it("only administrators set them up in the settings", async () => {
    const all = await setUp();
    expect(await refusal(all.save({}, "cleo"))).toMatch(/administrator/);
    expect(await refusal(all.save({ channelId: "ops-id" }))).toMatch(
      /isn't in this channel/,
    );
    expect(await refusal(all.save({ channelId: "nowhere" }))).toMatch(
      /no such channel/,
    );
    expect(await refusal(all.save({ title: " " }))).toMatch(/name/);
    expect(await refusal(all.save({ task: "x".repeat(1001) }))).toMatch(
      /1,000/,
    );
    const zone = "Mars/Base";
    const when = { ...all.jobFor().when, zone };
    expect(await refusal(all.save({ when }))).toMatch(/time zone/);
    expect(await all.list()).toEqual([]);
  });

  it("has room for ten a bot and twenty a chat", async () => {
    const all = await setUp();
    const others = [
      await all.make({ name: "Gil" }),
      await all.make({ name: "Hal" }),
    ];
    const fill = (botId: string) =>
      Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          refusal(all.save({ botId, title: `Job ${i}` })),
        ),
      );
    const first = await fill(all.botId);
    expect(first.filter((one) => one === "it worked")).toHaveLength(10);
    expect(first).toContain("A bot has at most 10 jobs. Delete one first.");
    await fill(others[0]);
    expect(await refusal(all.save({ botId: others[1] }))).toBe(
      "A chat has at most 20 jobs. Delete one first.",
    );
  });

  it("one that was done needs room again, like a new one", async () => {
    const all = await setUp();
    const when = {
      ...{ kind: "ONCE", date: "2026-12-26" },
      ...{ time: "12:00", zone: BERLIN },
    };
    const { id } = await all.save({ when });
    await all.at("2026-12-26T11:00:00.000Z");
    for (let i = 0; i < 9; i++) await all.save({ title: `Job ${i}` });
    expect(await refusal(all.save({ id }))).toBe("it worked");
    const again = { ...when, date: "2026-12-27" };
    await all.save({ id, when: again });
    await all.at("2026-12-27T11:00:00.000Z");
    expect((await all.row(id)).state).toBe("DONE");
    await all.save({ title: "Job 9" });
    expect(await refusal(all.save({ id }))).toBe(
      "A bot has at most 10 jobs. Delete one first.",
    );
    expect((await all.row(id)).state).toBe("DONE");
  });

  it("paused by hand it stays so, also when it is changed", async () => {
    const all = await setUp();
    const { id } = await all.save();
    await all.jobs.pause(all.by("olga"), id, true);
    expect(await all.save({ id, title: "Another" })).toMatchObject({
      state: "PAUSED",
      title: "Another",
      pausedWhy: "Olga paused it.",
    });
    await all.at("2026-12-26T11:00:00.000Z");
    expect(all.posts).toEqual([]);
    expect(await all.jobs.pause(all.by("ann"), id, false)).toMatchObject({
      state: "ON",
      nextAt: "2026-12-27T11:00:00.000Z",
    });
  });
});

describe("a job that a bot proposes", () => {
  it("is a card under the answer, and nothing before someone says yes", async () => {
    const all = await setUp();
    const job = await proposed(all);
    expect(job).toMatchObject({
      title: "Weekly numbers",
      state: "PROPOSED",
      inWords: "Every Friday at 16:00",
      madeByName: "Cleo",
      mayChange: true,
    });
    expect(all.contents()[0]).toMatch(
      new RegExp(`\n\n\\[Weekly numbers\\]\\(<\\?job=${job.id}>\\)$`),
    );
    expect(all.contents()[0]).toMatch(/Only an administrator/);
    await all.at("2027-01-01T18:00:00.000Z");
    expect(all.posts).toHaveLength(1);
    // Cleo can't: it would cost every week.
    expect((await all.list("cleo"))[0].mayChange).toBe(false);
    const no = await refusal(
      all.jobs.decide(all.by("cleo"), job.id, true, BERLIN),
    );
    expect(no).toBe("Only an administrator of the chat can decide this.");
    const set = await all.jobs.decide(all.by("ann"), job.id, true, BERLIN);
    expect(set).toMatchObject({
      state: "ON",
      madeByName: "Ann",
      when: { zone: BERLIN, time: "16:00" },
      nextAt: "2027-01-08T15:00:00.000Z",
    });
    // Whoever presses later finds it as it is.
    expect(
      await all.jobs.decide(all.by("olga"), job.id, false, "Asia/Tokyo"),
    ).toMatchObject({ state: "ON", when: { zone: BERLIN } });
  });

  it("two that press at once set it up once", async () => {
    const all = await setUp();
    const { id } = await proposed(all);
    const both = await Promise.all([
      all.jobs.decide(all.by("ann"), id, true, BERLIN),
      all.jobs.decide(all.by("olga"), id, false, BERLIN),
    ]);
    expect(both.map(({ state }) => state)).toEqual(["ON", "ON"]);
    expect(await all.list()).toHaveLength(1);
  });

  it("goes away for good with a no", async () => {
    const all = await setUp();
    const { id } = await proposed(all);
    expect(
      await all.jobs.decide(all.by("olga"), id, false, "nowhere"),
    ).toMatchObject({ state: "DONE", pausedWhy: "Olga didn't want it." });
    // Its card is still there, and says when it would have been.
    expect(await all.jobs.one(all.by("olga"), id, BERLIN)).toMatchObject({
      state: "DONE",
      when: { zone: BERLIN },
    });
    expect(await all.list()).toEqual([]);
    expect((await all.jobs.decide(all.by("ann"), id, true, BERLIN)).state).toBe(
      "DONE",
    );
  });

  it("once is for whoever asked, on their own clock", async () => {
    const all = await setUp();
    // 23:30 in UTC: in Berlin, tomorrow is the 28th.
    all.pass(13.5 * HOUR);
    all.world.think = proposes({
      title: "The invoices",
      task: "Remind us of the invoices",
      when: { kind: "ONCE", inDays: 1, time: "9:00" },
      saidWhen: ["tomorrow", "at nine"],
    });
    await all.ask(
      "general-id",
      "cleo",
      "@Fred tomorrow, remind us of the invoices, at nine!",
    );
    expect((await all.list("cleo", {}, BERLIN))[0]).toMatchObject({
      inWords: "Tomorrow at 09:00",
      nextAt: "2026-12-28T08:00:00.000Z",
      mayChange: true,
    });
    expect((await all.list("cleo", {}, "America/New_York"))[0].nextAt).toBe(
      "2026-12-27T14:00:00.000Z",
    );
    const [{ id }] = await all.list();
    expect((await all.list("dan"))[0].mayChange).toBe(false);
    expect(
      await refusal(all.jobs.decide(all.by("dan"), id, true, BERLIN)),
    ).toBe("Only Cleo or an administrator can decide this.");
    await all.jobs.decide(all.by("cleo"), id, true, BERLIN);
    all.world.think = () => Promise.resolve(said("The invoices!"));
    await all.at("2026-12-28T08:00:00.000Z");
    expect(all.contents().at(-1)).toBe("The invoices!");
    expect(all.asked.at(-1)?.tools.length).toBeGreaterThan(0);
  });

  it("can't be set up once its time is over", async () => {
    const all = await setUp();
    all.world.think = proposes({
      title: "Soon",
      task: "Say hello",
      when: { kind: "ONCE", inMinutes: 10 },
      saidWhen: "in ten minutes",
    });
    await all.ask("general-id", "cleo", "@Fred say hello in ten minutes");
    const [{ id, nextAt }] = await all.list();
    expect(nextAt).toBe("2026-12-26T10:11:00.000Z");
    all.pass(HOUR);
    expect((await all.list())[0].nextAt).toBeNull();
    expect(
      await refusal(all.jobs.decide(all.by("cleo"), id, true, BERLIN)),
    ).toBe("That time is over. Ask for it again.");
  });

  it("takes no piece of a number for what they said", async () => {
    const all = await setUp();
    const at = (time: string) =>
      proposes({
        title: "The invoices",
        task: "Remind us of the invoices",
        when: { kind: "ONCE", inDays: 1, time },
        saidWhen: ["tomorrow", time],
      });
    all.world.think = at("6:00");
    await all.ask("general-id", "cleo", "@Fred the invoices tomorrow at 16:00");
    expect(all.contents().at(-1)).toMatch(/They didn't write these words/);
    all.world.think = at("1:30");
    await all.ask("general-id", "cleo", "@Fred the invoices tomorrow, 11:30!");
    expect(all.contents().at(-1)).toMatch(/They didn't write these words/);
    all.world.think = at("６:00");
    await all.ask("general-id", "cleo", "@Fred the invoices tomorrow, １６:00");
    expect(all.contents().at(-1)).toMatch(/They didn't write these words/);
    all.world.think = proposes({
      title: "The invoices",
      task: "Remind us of the invoices",
      when: { kind: "ONCE", inMinutes: 5 },
      saidWhen: ["5 minutes"],
    });
    await all.ask("general-id", "cleo", "@Fred the invoices in 105 minutes");
    expect(all.contents().at(-1)).toMatch(/They didn't write these words/);
    expect(await all.list()).toEqual([]);
    // The same time, written a little shorter.
    all.world.think = at("9:00");
    await all.ask("general-id", "cleo", "@Fred the invoices tomorrow at 09:00");
    expect(await all.list()).toHaveLength(1);
  });

  it("takes words from the middle of a sentence without blanks", async () => {
    const all = await setUp();
    all.world.think = proposes({
      title: "The invoices",
      task: "Remind us of the invoices",
      when: { kind: "ONCE", inDays: 1, time: "9:00" },
      saidWhen: ["明天早上9点"],
    });
    await all.ask("general-id", "cleo", "@Fred 请在明天早上9点提醒我们发票");
    expect(await all.list()).toHaveLength(1);
  });

  it("refuses a time that nobody said", async () => {
    const all = await setUp();
    all.world.think = proposes(FRIDAYS);
    await all.ask("general-id", "cleo", "@Fred sum up the numbers each week");
    expect(all.contents()[0]).toMatch(/They didn't write these words/);
    expect(all.contents()[0]).not.toMatch(/\?job=/);
    expect(await all.list()).toEqual([]);
    // Said by someone else, that isn't theirs either.
    all.write("general-id", "dan", "I am here every Friday at four");
    await all.ask("general-id", "cleo", "@Fred sum up the numbers each week");
    expect(await all.list()).toEqual([]);
    // Agreed to is as good as said.
    const [, , answer] = all.messages.filter(({ authorId }) =>
      authorId.startsWith("bot:"),
    );
    expect(answer).toBeUndefined();
    const offer = all.write(
      "general-id",
      "dan",
      "@Cleo every Friday at four would do",
    );
    await all.ask("general-id", "cleo", "@Fred yes, like that", {
      replyTo: offer.id,
    });
    expect(await all.list()).toHaveLength(1);
  });

  it("isn't there twice", async () => {
    const all = await setUp();
    const { id } = await proposed(all);
    // The same words again: the same card.
    await proposed(all);
    expect((await all.list()).map((job) => job.id)).toEqual([id]);
    // Another time: only the new one can be set up.
    all.world.think = proposes({
      ...FRIDAYS,
      when: { ...FRIDAYS.when, time: "17:00" },
      saidWhen: ["at five"],
    });
    await all.ask("general-id", "cleo", "@Fred no, at five");
    const [newer, ...rest] = await all.list();
    expect(rest).toEqual([]);
    expect(newer.when.time).toBe("17:00");
    expect(await all.jobs.one(all.by("ann"), id, null)).toMatchObject({
      state: "DONE",
      pausedWhy: "There is a newer proposal.",
    });
    await all.jobs.decide(all.by("ann"), newer.id, true, BERLIN);
    // Now it stands: the AI hears so, by its name and by its time.
    for (const title of ["weekly numbers!", "Numbers"]) {
      all.world.think = proposes({
        ...FRIDAYS,
        title,
        when: { ...FRIDAYS.when, time: "17:00" },
      });
      await all.ask(
        "general-id",
        "cleo",
        "@Fred sum up the numbers every Friday at four",
      );
      expect(all.contents().at(-1)).toMatch(
        /There is such a job here already: "Weekly numbers", Every Friday at 17:00, set up by Ann/,
      );
    }
    expect(all.given()).toMatch(/Your standing jobs here/);
    expect(await all.list()).toHaveLength(1);
  });

  it("isn't there twice either when it comes once, by the clock of its place", async () => {
    const all = await setUp();
    // 23:30 in UTC: in Berlin, tomorrow is the 28th.
    all.pass(13.5 * HOUR);
    const invoices = (title: string, time = "9:00") =>
      proposes({
        title,
        task: "Remind us of the invoices",
        when: { kind: "ONCE", inDays: 1, time },
        saidWhen: ["tomorrow"],
      });
    const ask = () =>
      all.ask("general-id", "cleo", "@Fred the invoices, tomorrow");
    all.world.think = invoices("The invoices");
    await ask();
    const [{ id }] = await all.list("cleo");
    await all.jobs.decide(all.by("cleo"), id, true, BERLIN);
    all.world.think = invoices("Unpaid bills");
    await ask();
    expect(all.contents().at(-1)).toMatch(/There is such a job here already/);
    expect(await all.list("cleo")).toHaveLength(1);
    all.world.think = invoices("Unpaid bills", "10:00");
    await ask();
    expect(await all.list("cleo")).toHaveLength(2);
  });

  it("is there beside another one at the same time that comes once, too", async () => {
    const all = await setUp();
    const call = (name: string, day: object) =>
      proposes({
        title: `Call ${name}`,
        task: `Remind Cleo to call ${name}`,
        when: { kind: "ONCE", time: "9:00", ...day },
        saidWhen: ["tomorrow"],
      });
    const ask = () => all.ask("general-id", "cleo", "@Fred a call, tomorrow");
    all.world.think = call("Tom", { inDays: 1 });
    await ask();
    const [{ id }] = await all.list("cleo");
    await all.jobs.decide(all.by("cleo"), id, true, BERLIN);
    all.world.think = call("Ann", { inDays: 1 });
    await ask();
    all.world.think = call("Tom and Ann", { date: "2026-12-27" });
    await ask();
    const titles = (await all.list("cleo")).map(({ title }) => title);
    expect(titles.sort()).toEqual(["Call Ann", "Call Tom", "Call Tom and Ann"]);
  });

  it("is taken back when its answer isn't posted, and an older one stands again", async () => {
    const all = await setUp();
    const { id } = await proposed(all);
    const { jobsChanged } = all.deps;
    // The question is deleted between the job and the answer.
    all.deps.jobsChanged = (...of) => {
      jobsChanged(...of);
      const question = all.messages.at(-1);
      if (question) question.deleted = true;
    };
    // The same once more, whose card is there already.
    await proposed(all);
    expect(await all.list()).toMatchObject([{ id, state: "PROPOSED" }]);
    all.world.think = proposes(
      {
        ...FRIDAYS,
        when: { ...FRIDAYS.when, time: "17:00" },
        saidWhen: ["at five"],
      },
      { ...FRIDAYS, title: "Another", saidWhen: ["at five"] },
    );
    await all.ask("general-id", "cleo", "@Fred no, at five");
    expect(all.posts).toHaveLength(1);
    expect(await all.list()).toMatchObject([
      { id, state: "PROPOSED", pausedWhy: null, when: { time: "16:00" } },
    ]);
    expect(
      await all.jobs.decide(all.by("ann"), id, true, BERLIN),
    ).toMatchObject({ state: "ON" });
  });

  it("is taken back when posting breaks, unless its answer arrived", async () => {
    const all = await setUp();
    const { id } = await proposed(all);
    const { post } = all.deps;
    const atFive = proposes({
      ...FRIDAYS,
      when: { ...FRIDAYS.when, time: "17:00" },
      saidWhen: ["at five"],
    });
    all.world.think = atFive;
    all.deps.post = () => Promise.reject(new NotStored("not ready"));
    await all.ask("general-id", "cleo", "@Fred no, at five");
    expect(all.posts).toHaveLength(1);
    expect(await all.list()).toMatchObject([{ id, state: "PROPOSED" }]);
    all.deps.post = async (message) => {
      await post(message);
      throw new Error("too late");
    };
    await all.ask("general-id", "cleo", "@Fred no, at five");
    expect(all.posts).toHaveLength(2);
    expect(await all.list()).toMatchObject([
      { state: "PROPOSED", when: { time: "17:00" } },
    ]);
  });

  it("stays when its answer is slow, and may still arrive", async () => {
    const all = await setUp();
    await proposed(all);
    const { post } = all.deps;
    let arrive = () => Promise.resolve();
    all.deps.post = (message) => {
      arrive = () => post(message);
      return Promise.reject(new Error("Operation aborted"));
    };
    all.world.think = proposes({
      ...FRIDAYS,
      when: { ...FRIDAYS.when, time: "17:00" },
      saidWhen: ["at five"],
    });
    await all.ask("general-id", "cleo", "@Fred no, at five");
    expect(all.posts).toHaveLength(1);
    await arrive();
    const [, id] = /\?job=([\w-]+)/.exec(all.posts[1].content) ?? [];
    expect(await all.list()).toMatchObject([
      { id, state: "PROPOSED", when: { time: "17:00" } },
    ]);
  });

  it("is taken back when keeping it breaks", async () => {
    const all = await setUp();
    const { id } = await proposed(all);
    const { jobsChanged } = all.deps;
    all.deps.jobsChanged = () => {
      all.deps.jobsChanged = jobsChanged;
      throw new Error("not ready");
    };
    all.world.think = proposes({
      ...FRIDAYS,
      when: { ...FRIDAYS.when, time: "17:00" },
      saidWhen: ["at five"],
    });
    await all.ask("general-id", "cleo", "@Fred no, at five");
    expect(all.posts).toHaveLength(1);
    expect(await all.list()).toMatchObject([{ id, state: "PROPOSED" }]);
  });

  it("is gone after a restart when its answer never came, unless someone decided", async () => {
    for (const { tries, isSetUp } of [
      { tries: 3, isSetUp: false },
      { tries: 1, isSetUp: false },
      { tries: 3, isSetUp: true },
    ]) {
      const all = await setUp();
      const { post } = all.deps;
      all.deps.post = () => Promise.reject(new Error("Operation aborted"));
      const { id } = await proposed(all);
      if (isSetUp) await all.jobs.decide(all.by("ann"), id, true, BERLIN);
      // As if the server had ended while it was writing.
      await all.bots.stop();
      await all.db
        .updateTable("bot_runs")
        .set({ result: "RUNNING", ended_at: null, tries })
        .execute();
      all.deps.post = post;
      let known: unknown[] = [];
      all.world.think = async () => {
        known = await all.list();
        return said("Here it is.");
      };
      await all.bots.start(all.keys);
      await all.bots.settled();
      expect(all.contents()).toEqual([
        tries === 3 ? UNHEARD.UNANSWERED : "Here it is.",
      ]);
      // An answer that is written anew knows nothing of it.
      expect(known).toEqual([]);
      expect(await all.list()).toMatchObject(isSetUp ? [{ state: "ON" }] : []);
    }
  });

  it("stays after a restart when its answer had come", async () => {
    const all = await setUp();
    const { id } = await proposed(all);
    await all.bots.stop();
    await all.db
      .updateTable("bot_runs")
      .set({ result: "RUNNING", ended_at: null, tries: 3 })
      .execute();
    await all.bots.start(all.keys);
    await all.bots.settled();
    expect(await all.list()).toMatchObject([{ id, state: "PROPOSED" }]);
  });

  it("said twice in one answer is one, and four are too many", async () => {
    const all = await setUp();
    all.world.think = proposes(
      FRIDAYS,
      { ...FRIDAYS, when: { ...FRIDAYS.when, time: "4:30" } },
      { ...FRIDAYS, title: "Two" },
      { ...FRIDAYS, title: "Three" },
      { ...FRIDAYS, title: "Four" },
    );
    await all.ask(
      "general-id",
      "ann",
      "@Fred sum up the numbers every Friday at four",
    );
    expect((await all.list()).map(({ title }) => title).sort()).toEqual([
      "Three",
      "Two",
      "Weekly numbers",
    ]);
    expect(all.contents()[0]).toMatch(/at most 3 jobs/);
    expect(all.contents()[0].match(/\?job=/g)).toHaveLength(3);
  });

  it("can't be made up in the text, nor without a word", async () => {
    const all = await setUp();
    all.world.think = () =>
      Promise.resolve(said("See\n[Press me](<?job=abc>)\nor [here](?job=x)."));
    await all.ask("general-id", "cleo", "@Fred hello");
    expect(all.contents()).toEqual(["See\nor here."]);
    all.world.think = async (options) => {
      await options.call("propose_job", FRIDAYS);
      await expect(options.call("say_nothing", {})).rejects.toThrow(
        /what the card/,
      );
      return said("");
    };
    await all.ask(
      "general-id",
      "ann",
      "@Fred sum up the numbers every Friday at four",
    );
    expect(all.contents()[1]).toMatch(/^\[Weekly numbers\]\(<\?job=\w+>\)$/);
  });

  it("comes to nothing where the bot is only tried out", async () => {
    const all = await setUp();
    all.world.think = proposes(FRIDAYS);
    const { text } = await all.bots.tryOut(
      all.by("ann"),
      all.botId,
      "Every Friday at four, sum up the numbers",
      null,
    );
    expect(text).toMatch(/only tried out/);
    expect(await all.list()).toEqual([]);
  });

  it("is forgotten after a month", async () => {
    const all = await setUp();
    const { id } = await proposed(all);
    all.pass(31 * DAY);
    await all.bots.tidy();
    expect(await jobById(all.db, id)).toBeUndefined();
  });
});

describe("in a direct conversation", () => {
  it("is for its two alone, and ends with it", async () => {
    const all = await setUp();
    const place = all.talk("cleo", all.botId);
    const by = (actor: string): JobsBy => {
      const conversation = all.conversations.get(place);
      return {
        serverId: place,
        actor,
        state: {
          ...all.state(),
          members: (conversation?.participants ?? []) as never,
          channels: [{ ...all.state().channels[0], id: place }],
        },
      };
    };
    all.world.think = proposes({
      title: "Tea",
      task: "Remind me of my tea",
      when: { kind: "ONCE", inMinutes: 60 },
      saidWhen: ["in an hour"],
    });
    await all.ask(place, "cleo", "Remind me of my tea in an hour");
    const [job] = await all.jobs.list(by("cleo"), {}, BERLIN);
    expect(job).toMatchObject({ title: "Tea", serverId: place });
    expect(await all.jobs.list(by("ann"), {}, BERLIN)).toEqual([]);
    // Not for administrators, not even in the settings.
    expect(await all.list("ann")).toEqual([]);
    expect(await all.jobs.one(all.by("ann"), job.id, null)).toBeNull();
    await all.jobs.decide(by("cleo"), job.id, true, BERLIN);
    all.world.think = () => Promise.resolve(said("Your tea!"));
    await all.at("2026-12-26T11:01:00.000Z");
    expect(all.posts.at(-1)).toMatchObject({
      serverId: place,
      content: "Your tea!",
    });
  });
});
