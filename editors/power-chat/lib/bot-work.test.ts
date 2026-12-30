import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BotWork, ChatMessage } from "./api.js";
import { BotWorks, FORGET_MS, workLine } from "./bot-work.js";

const work = (more: Partial<BotWork> = {}): BotWork => ({
  runId: "r1",
  botId: "bot:1",
  serverId: "s",
  channelId: "general",
  questionId: "q1",
  askerId: "0x1",
  state: "THINKING",
  text: null,
  startedAt: "2026-12-26T10:00:00.000Z",
  ...more,
});
const hear = (works: BotWorks, more: Partial<BotWork> = {}) =>
  works.hear({ kind: "BOT_WORK", botWork: work(more), message: null });
const ids = (works: BotWorks) => works.list().map(({ runId }) => runId);

describe("what bots do now", () => {
  let works: BotWorks;
  beforeEach(() => {
    vi.useFakeTimers();
    works = new BotWorks();
  });
  afterEach(() => vi.useRealTimers());

  it("shows until it is done, and doesn't come back", () => {
    hear(works);
    expect(ids(works)).toEqual(["r1"]);
    hear(works, { state: "DONE" });
    expect(ids(works)).toEqual([]);
    // Told late by another event, or by the first question.
    hear(works);
    works.begin([work()], Date.now());
    expect(ids(works)).toEqual([]);
  });

  it("is forgotten when nothing is heard of it for a while", () => {
    hear(works);
    vi.advanceTimersByTime(FORGET_MS - 1000);
    hear(works);
    vi.advanceTimersByTime(FORGET_MS - 1000);
    expect(ids(works)).toEqual(["r1"]);
    vi.advanceTimersByTime(1000);
    expect(ids(works)).toEqual([]);
  });

  it("ends with its answer, even when the end wasn't heard", () => {
    hear(works);
    hear(works, { runId: "r2", questionId: "q2" });
    const message = { authorId: "bot:1", replyToId: "q1" } as ChatMessage;
    works.hear({ kind: "MESSAGE_CREATED", message });
    expect(ids(works)).toEqual(["r2"]);
  });

  it("isn't drawn anew when it is only repeated", () => {
    let drawn = 0;
    works.subscribe(() => drawn++);
    hear(works);
    const before = works.list();
    hear(works);
    expect(drawn).toBe(1);
    expect(works.list()).toBe(before);
    hear(works, { state: "WORKING", text: "reads older messages" });
    expect(drawn).toBe(2);
  });

  it("knows better what it heard live than what it asked for", () => {
    hear(works, { state: "WORKING", text: "opens a file" });
    works.begin(
      [work(), work({ runId: "r0", startedAt: "2026-12-26T09" })],
      Date.now(),
    );
    expect(ids(works)).toEqual(["r0", "r1"]);
    expect(works.list()[1].text).toBe("opens a file");
  });

  it("loses what ended during a break, and keeps what began since it asked", () => {
    hear(works);
    hear(works, { runId: "r2" });
    vi.advanceTimersByTime(1000);
    const asked = Date.now();
    hear(works, { runId: "r3" });
    works.begin([work({ runId: "r2" })], asked);
    expect(ids(works)).toEqual(["r2", "r3"]);
    // It went on after all.
    hear(works);
    expect(ids(works)).toContain("r1");
  });
});

it("fits in one line", () => {
  const names: Record<string, string> = {
    "bot:1": "Ada",
    "bot:2": "Bo",
    "bot:3": "Kim",
  };
  const line = (...works: Array<Partial<BotWork>>) =>
    workLine(works.map(work), (id) => names[id]);
  expect(line()).toBeNull();
  expect(line({})).toBe("Ada is thinking");
  expect(line({ state: "WAITING" })).toBe("Ada waits for another answer");
  expect(line({ state: "WORKING", text: "reads older messages" })).toBe(
    "Ada reads older messages",
  );
  expect(line({ state: "WORKING" })).toBe("Ada is working");
  expect(line({}, {})).toBe("Ada works on 2 questions");
  expect(line({}, { botId: "bot:2" })).toBe("Ada and Bo are working");
  expect(line({}, { botId: "bot:2" }, { botId: "bot:3" })).toBe(
    "Ada, Bo and 1 more are working",
  );
});
