import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BotTask } from "./api.js";
import { forCopying, plainText, taskCardIn } from "./message-text.js";
import {
  answerTo,
  asksLine,
  atNow,
  endingOf,
  factsOf,
  lasted,
  progressOf,
  workedBy,
} from "./task-words.js";
import { createTicking } from "./ticking.js";

const steps = (...states: BotTask["steps"][number]["state"][]) =>
  states.map((state, i) => ({ text: `Part ${i + 1}`, state }));
const working = { state: "WORKING", doing: null, ask: null, askerName: "Tom" };
const at = (more: object, mine = false) =>
  atNow(
    { ...working, steps: [], ...more } as Parameters<typeof atNow>[0],
    mine,
  );

describe("the words of a card", () => {
  it("finds a card in a bot's message, with what is said of its end", () => {
    expect(taskCardIn("[Prices compared](<?task=r1>)")).toEqual({
      taskId: "r1",
      title: "Prices compared",
      ending: "",
    });
    expect(
      taskCardIn("[Prices](<?task=r1>) · stopped by Tom after 3 min"),
    ).toMatchObject({ ending: "stopped by Tom after 3 min" });
    expect(taskCardIn("See [Prices](<?task=r1>)")).toBeNull();
    expect(taskCardIn("[Prices](https://a.example/?task=r1)")).toBeNull();
    expect(taskCardIn("[Prices](<?task=r1>)\nand more")).toBeNull();
  });

  it("is words where no card can be", () => {
    const text = "[Prices compared](<?task=r1>) · done in 6 min";
    expect(plainText(text)).toBe("Prices compared · done in 6 min");
    expect(forCopying(text)).toBe("Prices compared · done in 6 min");
  });
});

describe("how long, and how far", () => {
  it("rounds as the server does", () => {
    expect([0, 40, 60, 372, 3599, 3900].map(lasted)).toEqual([
      "1 s",
      "40 s",
      "1 min",
      "6 min",
      "1 h",
      "1 h 5 min",
    ]);
  });

  it("counts on only while it works, whatever this clock says", () => {
    const updatedAt = "2026-12-26T10:00:00.000Z";
    const now = Date.parse(updatedAt) + 60_000;
    const of = (state: BotTask["state"], when = now) =>
      workedBy({ state, workedSeconds: 30, updatedAt }, when);
    expect(of("WORKING")).toBe(90);
    expect(of("ASKING")).toBe(30);
    expect(of("DONE")).toBe(30);
    // A clock that is behind the server's.
    expect(of("WORKING", now - 600_000)).toBe(30);
  });

  it("leaves out what isn't there yet", () => {
    expect(factsOf({ costUsd: 0, state: "WAITING" }, 0)).toBe("");
    expect(factsOf({ costUsd: 0, state: "WORKING" }, 0)).toBe("under 1 min");
    expect(factsOf({ costUsd: 0.11, state: "WORKING" }, 372)).toBe(
      "6 min · $0.11",
    );
  });

  it("counts steps without those that were left out", () => {
    expect(progressOf(steps("DONE", "SKIPPED", "NOW", "TODO"))).toEqual({
      at: 2,
      of: 3,
      share: 0.5,
      text: "Part 3",
    });
    expect(progressOf([])).toMatchObject({ at: 0, of: 0, share: 0 });
    expect(progressOf(steps("DONE", "DONE")).share).toBe(1);
  });

  it("says what it is at", () => {
    expect(at({ steps: steps("DONE", "NOW") })).toBe("Step 2 of 2: Part 2");
    expect(at({ doing: "reads older messages" })).toBe("Reads older messages");
    expect(at({})).toBe("Works on it");
    expect(at({ state: "WAITING" })).toBe("Waits for its turn");
    const ask = { anyone: false };
    expect(at({ state: "ASKING", ask }, true)).toBe("Waits for your answer");
    expect(at({ state: "ASKING", ask })).toBe("Waits for an answer from Tom");
    expect(at({ state: "ASKING", ask: { anyone: true } })).toBe(
      "Waits for an answer",
    );
  });

  it("says how it ended, best in the words of the message", () => {
    const of = (state: BotTask["state"], stored = "") =>
      endingOf({ state, workedSeconds: 372 }, stored);
    expect(of("DONE")).toBe("done in 6 min");
    expect(of("STOPPED")).toBe("stopped after 6 min");
    expect(of("FAILED")).toBe("didn't work out");
    expect(of("STOPPED", "stopped by Tom after 6 min")).toContain("by Tom");
  });
});

describe("questions", () => {
  const ask = (id: string, botId: string, title = "Prices compared") =>
    ({ id, botId, title }) as BotTask;
  const nameOf = (id: string) => (id === "bot:1" ? "Ada" : "Powpow");

  it("has one line over the text box, however many ask", () => {
    expect(asksLine([], nameOf)).toBeNull();
    expect(asksLine([ask("1", "bot:2")], nameOf)).toBe(
      "Powpow has a question about Prices compared",
    );
    expect(asksLine([ask("1", "bot:1"), ask("2", "bot:1")], nameOf)).toBe(
      "Ada has 2 questions for you",
    );
    expect(asksLine([ask("1", "bot:1"), ask("2", "bot:2")], nameOf)).toBe(
      "2 bots have questions for you",
    );
    const three = [ask("1", "bot:1"), ask("2", "bot:2"), ask("3", "bot:2")];
    expect(asksLine(three, nameOf)).toBe("2 bots have questions for you");
  });

  it("knows who answered which", () => {
    const entry = {
      ...{ id: "e", at: "", authorId: "0x2", authorName: "Mia" },
      ...{ text: "Both", options: null, askId: "a1", file: null },
    };
    const asked = { ...entry, kind: "ASKED" as const };
    const answered = { ...entry, kind: "ANSWERED" as const };
    expect(answerTo([asked], "a1")).toBeNull();
    expect(answerTo([asked, answered], "a1")).toEqual({
      authorId: "0x2",
      name: "Mia",
      text: "Both",
    });
    expect(answerTo([answered], "a2")).toBeNull();
  });
});

describe("the clock", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("is one for all, and none for nobody", () => {
    const ticking = createTicking(1000);
    const heard = vi.fn<() => void>();
    const offs = Array.from({ length: 50 }, () =>
      ticking.subscribe(() => heard()),
    );
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(1000);
    expect(heard).toHaveBeenCalledTimes(50);
    for (const off of offs) off();
    expect(vi.getTimerCount()).toBe(0);
    expect(ticking.runs()).toBe(false);
  });
});
