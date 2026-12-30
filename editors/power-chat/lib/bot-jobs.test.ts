import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BotJob } from "./api.js";
import {
  asKind,
  JobBook,
  jobsCount,
  lastWritten,
  momentWritten,
  newWhen,
  standingIn,
  whenWritten,
  withDay,
} from "./bot-jobs.js";
import { blocksOf, forCopying, plainText } from "./message-text.js";

const job = (more: Partial<BotJob> = {}): BotJob => ({
  id: "j1",
  botId: "bot:1",
  serverId: "s",
  channelId: "general",
  title: "Weekly numbers",
  task: "Sum up",
  when: {
    kind: "WEEKLY",
    date: null,
    days: ["FRI"],
    dayOfMonth: null,
    time: "16:00",
    zone: "Europe/Berlin",
  },
  nextAt: "2027-01-01T15:00:00.000Z",
  lastAt: null,
  lastResult: null,
  lastWhy: null,
  lastMessageId: null,
  state: "ON",
  pausedWhy: null,
  running: false,
  madeBy: "ann",
  madeByName: "Ann",
  madeAt: "2026-12-26T10:00:00.000Z",
  mayChange: true,
  ...more,
});
const book = (
  all: () => Promise<BotJob[]>,
  one?: () => Promise<BotJob | null>,
) => new JobBook({ all, one: one ?? (() => Promise.resolve(null)) });

describe("what stands", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("is asked for once more when something changes while asking", async () => {
    const answers = [[job()], [job({ title: "Newer" })]];
    const ask = vi.fn(() => Promise.resolve(answers.shift() ?? []));
    const jobs = book(ask);
    await Promise.all([jobs.refresh(), jobs.refresh()]);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(jobs.now().jobs).toMatchObject([{ title: "Newer" }]);
  });

  it("is asked for soon after news, and once for many", async () => {
    const ask = vi.fn(() => Promise.resolve([job()]));
    const jobs = book(ask);
    for (let i = 0; i < 5; i++) jobs.hear({ kind: "BOT_JOB" });
    jobs.hear({ kind: "TYPING" });
    expect(ask).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("stays as it was when the server can't be asked", async () => {
    const ask = vi
      .fn<() => Promise<BotJob[]>>()
      .mockResolvedValueOnce([job()])
      .mockRejectedValueOnce(new Error("away"));
    const jobs = book(ask);
    await jobs.refresh();
    await jobs.refresh();
    expect(jobs.now().jobs).toHaveLength(1);
  });

  it("is asked for again when it failed, until the chat is closed", async () => {
    const ask = vi
      .fn<() => Promise<BotJob[]>>()
      .mockRejectedValueOnce(new Error("away"))
      .mockResolvedValueOnce([job()])
      .mockRejectedValue(new Error("away"));
    const jobs = book(ask);
    await jobs.refresh();
    expect(jobs.now().jobs).toBeNull();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(jobs.now().jobs).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ask).toHaveBeenCalledTimes(2);
    const last = jobs.refresh();
    jobs.close();
    await last;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it("is asked for at once when news came while a question failed", async () => {
    const ask = vi
      .fn<() => Promise<BotJob[]>>()
      .mockRejectedValueOnce(new Error("away"))
      .mockResolvedValue([job()]);
    const jobs = book(ask);
    await Promise.all([jobs.refresh(), jobs.refresh()]);
    expect(jobs.now().jobs).toHaveLength(1);
  });

  it("doesn't put off what news asks for when a question fails", async () => {
    const ask = vi
      .fn<() => Promise<BotJob[]>>()
      .mockRejectedValueOnce(new Error("away"))
      .mockResolvedValue([job()]);
    const jobs = book(ask);
    const first = jobs.refresh();
    jobs.hear({ kind: "BOT_JOB" });
    await first;
    await vi.advanceTimersByTimeAsync(500);
    expect(jobs.now().jobs).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("waits with asking again while nobody sees the page", async () => {
    const page = { hidden: true };
    vi.stubGlobal("document", page);
    const ask = vi
      .fn<() => Promise<BotJob[]>>()
      .mockRejectedValueOnce(new Error("away"))
      .mockResolvedValue([job()]);
    const jobs = book(ask);
    await jobs.refresh();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ask).toHaveBeenCalledTimes(1);
    page.hidden = false;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(jobs.now().jobs).toHaveLength(1);
    vi.unstubAllGlobals();
  });

  it("finds one that is done for its card, asking once", async () => {
    const one = vi.fn(() => Promise.resolve(job({ state: "DONE" })));
    const jobs = book(() => Promise.resolve([]), one);
    await jobs.refresh();
    expect(jobs.find("j1")).toBeUndefined();
    await Promise.all([jobs.look("j1"), jobs.look("j1")]);
    expect(one).toHaveBeenCalledTimes(1);
    expect(jobs.find("j1")?.state).toBe("DONE");
  });

  it("asks again about one when it couldn't", async () => {
    const one = vi
      .fn<() => Promise<BotJob | null>>()
      .mockRejectedValueOnce(new Error("away"))
      .mockResolvedValueOnce(job({ state: "DONE" }));
    const jobs = book(() => Promise.resolve([]), one);
    await jobs.look("j1");
    expect(jobs.find("j1")).toBeUndefined();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(jobs.find("j1")?.state).toBe("DONE");
    expect(one).toHaveBeenCalledTimes(2);
  });

  it("asks no more about one once the chat is closed", async () => {
    const one = vi.fn(() => Promise.reject(new Error("away")));
    const jobs = book(() => Promise.resolve([]), one);
    const asked = jobs.look("j1");
    jobs.close();
    await asked;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(one).toHaveBeenCalledTimes(1);
  });

  it("asks what became of one that went from the list", async () => {
    const answers = [[job()], []];
    const jobs = book(
      () => Promise.resolve(answers.shift() ?? []),
      () => Promise.resolve(null),
    );
    await jobs.refresh();
    expect(jobs.find("j1")).toMatchObject({ id: "j1" });
    await jobs.refresh();
    expect(jobs.find("j1")).toBeUndefined();
    await jobs.look("j1");
    expect(jobs.find("j1")).toBeNull();
  });

  it("shows a change at once", async () => {
    const jobs = book(() => Promise.resolve([job({ state: "PROPOSED" })]));
    await jobs.refresh();
    const heard = vi.fn();
    jobs.subscribe(heard);
    jobs.put(job());
    expect(standingIn(jobs.now().jobs, "general")).toHaveLength(1);
    expect(standingIn(jobs.now().jobs, "ops")).toHaveLength(0);
    jobs.put(job({ state: "DONE" }));
    expect(jobs.now().jobs).toEqual([]);
    expect(jobs.find("j1")?.state).toBe("DONE");
    jobs.drop("j1");
    expect(jobs.find("j1")).toBeNull();
    expect(heard).toHaveBeenCalledTimes(3);
  });

  it("isn't a job while it is only proposed", () => {
    const all = [job(), job({ state: "PROPOSED" }), job({ state: "PAUSED" })];
    expect(standingIn(all, "general")).toHaveLength(2);
    expect(standingIn(null, "general")).toEqual([]);
    expect([jobsCount(1), jobsCount(2)]).toEqual(["1 job", "2 jobs"]);
  });
});

describe("in words", () => {
  it("names the place for whoever is somewhere else", () => {
    const now = Date.parse("2026-12-26T10:00:00.000Z");
    const { when } = job();
    const said = (zone: string, is24h = true) =>
      whenWritten(when, is24h, zone, now);
    expect(said("Europe/Paris")).toBe("Every Friday at 16:00");
    expect(said("Asia/Kolkata")).toBe("Every Friday at 16:00 in Berlin");
    expect(said("Europe/Paris", false)).toMatch(/^Every Friday at 4:00\sPM$/i);
  });

  it("says a day as people do", () => {
    const now = new Date(2026, 11, 26, 10).getTime();
    const at = (day: number, hour = 16) =>
      momentWritten(new Date(2026, 11, day, hour).toISOString(), true, now);
    expect(at(26)).toBe("today at 16:00");
    expect(at(27, 0)).toBe("tomorrow at 00:00");
    expect(at(25)).toBe("yesterday at 16:00");
    expect(at(28)).toBe("Monday at 16:00");
    expect(at(33)).toBe("2 January 2027 at 16:00");
    expect(at(20)).toBe("20 December at 16:00");
  });

  it("says how it went", () => {
    const lastAt = new Date().toISOString();
    const last = (more: Partial<BotJob>) =>
      lastWritten(job({ lastAt, ...more }), true);
    expect(last({ lastAt: null })).toBeNull();
    expect(last({ lastResult: "ANSWERED" })).toMatch(/^Wrote today at/);
    expect(last({ lastResult: "SILENT" })).toMatch(/nothing to tell$/);
    expect(last({ lastResult: "FAILED", lastWhy: "Too slow." })).toMatch(
      /^Didn't work today at .+\. Too slow\.$/,
    );
  });

  it("goes from one way to another in the form", () => {
    const weekly = newWhen("Europe/Berlin");
    expect(withDay(["MON", "FRI"], "WED")).toEqual(["MON", "WED", "FRI"]);
    expect(withDay(["MON"], "MON")).toEqual([]);
    expect(asKind(weekly, "MONTHLY")).toMatchObject({
      days: null,
      dayOfMonth: 1,
    });
    const once = asKind(weekly, "ONCE");
    expect(once.date).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(asKind(once, "WEEKLY")).toMatchObject({ date: null, days: ["MON"] });
  });
});

it("begins with tomorrow also when the clocks change", () => {
  vi.stubEnv("TZ", "Europe/Berlin");
  const from = (now: string) => {
    vi.useFakeTimers({ now: new Date(now) });
    return asKind(newWhen(), "ONCE").date;
  };
  try {
    // This day has 25 hours, and the one after the other has 23.
    expect(from("2027-10-31T00:30:00+02:00")).toBe("2027-11-01");
    expect(from("2027-03-27T23:30:00+01:00")).toBe("2027-03-28");
  } finally {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  }
});

describe("a card in a message", () => {
  const content = "Here it is.\n\n[Weekly \\*numbers\\*](<?job=abc>)";
  it("is a block of its own on a line of its own", () => {
    expect(blocksOf(content)).toEqual([
      { is: "text", text: "Here it is." },
      { is: "job", to: "?job=abc", label: "Weekly *numbers*" },
    ]);
    expect(blocksOf("[a](<?job=1>)\n[b](<?job=2>)")).toHaveLength(2);
    expect(blocksOf("See [a](<?job=1>) there")).toEqual([
      { is: "text", text: "See [a](<?job=1>) there" },
    ]);
  });
  it("is its name in words, and copied", () => {
    expect(plainText(content)).toBe("Here it is.\nWeekly *numbers*");
    expect(forCopying(content)).not.toContain("?job=");
  });
});
