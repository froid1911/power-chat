import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BotRoom, BotTask } from "./api.js";
import { BotRooms, RETRY_MS } from "./bot-rooms.js";
import { BotTasks } from "./bot-tasks.js";
import { SECOND_LOOK_MS } from "./live-cards.js";

const task = (more: Partial<BotTask> = {}): BotTask => ({
  id: "t1",
  botId: "bot:1",
  serverId: "s1",
  channelId: "general",
  messageId: "card-1",
  questionId: "q-1",
  jobId: null,
  askerId: "0x1",
  askerName: "Tom",
  title: "Prices compared",
  state: "WORKING",
  steps: [],
  doing: null,
  startedAt: "2026-12-26T10:00:00.000Z",
  workedSeconds: 60,
  updatedAt: "2026-12-26T10:01:00.000Z",
  endedAt: null,
  endedWhy: null,
  files: 0,
  costUsd: 0,
  resultId: null,
  ask: null,
  revision: 1,
  ...more,
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
const soon = () => vi.advanceTimersByTimeAsync(30);

describe("the longer work that cards show", () => {
  const start = (known: BotTask[] = []) => {
    const ask = vi.fn(
      (of: { ids: string[] } | { channelId: string }): Promise<BotTask[]> =>
        Promise.resolve(
          known.filter((t) =>
            "ids" in of ? of.ids.includes(t.id) : t.channelId === of.channelId,
          ),
        ),
    );
    return { ask, known, tasks: new BotTasks(ask) };
  };

  it("asks once for fifty cards, and at most for a hundred at a time", async () => {
    const all = Array.from({ length: 120 }, (_, i) => task({ id: `t${i}` }));
    const { ask, tasks } = start(all);
    for (const { id } of all.slice(0, 50)) tasks.draw(id);
    await soon();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(tasks.of("t49")).toBe(all[49]);
    for (const { id } of all) tasks.draw(id);
    await soon();
    // What is known isn't asked for again.
    expect(ask).toHaveBeenCalledTimes(2);
    for (const { id } of all) tasks.want(id);
    await soon();
    expect(
      ask.mock.calls.slice(2).map(([of]) => "ids" in of && of.ids.length),
    ).toEqual([100, 20]);
  });

  it("keeps what is newer, whatever comes in last", async () => {
    const { tasks } = start([task({ revision: 2 })]);
    const told = vi.fn();
    tasks.subscribe(told);
    tasks.draw("t1");
    tasks.hear({
      kind: "BOT_TASK",
      messageId: null,
      botTask: task({ revision: 5 }),
    });
    await soon();
    expect(tasks.of("t1")?.revision).toBe(5);
    expect(told).toHaveBeenCalledTimes(1);
  });

  it("looks twice for a new one, and once for one that has ended", async () => {
    const { ask, known, tasks } = start();
    tasks.draw("t1");
    tasks.draw("old", true);
    await soon();
    expect(tasks.of("t1")).toBeUndefined();
    expect(tasks.of("old")).toBeNull();
    known.push(task());
    await vi.advanceTimersByTimeAsync(SECOND_LOOK_MS + 50);
    expect(tasks.of("t1")?.title).toBe("Prices compared");
    expect(ask).toHaveBeenLastCalledWith({ ids: ["t1"] });
    known.length = 0;
    tasks.draw("t2");
    await vi.advanceTimersByTimeAsync(SECOND_LOOK_MS * 2);
    expect(tasks.of("t2")).toBeNull();
  });

  it("tries again after a failure, with pauses and not for ever", async () => {
    const ask = vi.fn(() => Promise.reject(new Error("offline")));
    const tasks = new BotTasks(ask);
    tasks.draw("t1");
    await vi.advanceTimersByTimeAsync(120_000);
    expect(ask).toHaveBeenCalledTimes(4);
    expect(tasks.of("t1")).toBeUndefined();
  });

  it("tries again for each, however often others failed", async () => {
    const { ask, known, tasks } = start();
    ask.mockImplementation(() => Promise.reject(new Error("offline")));
    tasks.draw("t1");
    await vi.advanceTimersByTimeAsync(120_000);
    expect(ask).toHaveBeenCalledTimes(4);
    // One that is drawn later fails once.
    tasks.draw("t2");
    await soon();
    known.push(task(), task({ id: "t2" }));
    ask.mockImplementation(() => Promise.resolve(known));
    await vi.advanceTimersByTimeAsync(2000);
    expect(tasks.of("t2")?.id).toBe("t2");
  });

  it("tries again after the next break, too", async () => {
    const { ask, known, tasks } = start([task()]);
    ask.mockImplementation(() => Promise.reject(new Error("offline")));
    tasks.draw("t1");
    await vi.advanceTimersByTimeAsync(120_000);
    tasks.refresh();
    await soon();
    ask.mockImplementation(() => Promise.resolve(known));
    await vi.advanceTimersByTimeAsync(2000);
    expect(tasks.of("t1")?.id).toBe("t1");
  });

  it.each([
    ["fails", () => Promise.reject(new Error("offline"))],
    ["finds nothing", () => Promise.resolve([])],
  ])(
    "asks nothing more when it closes and what it asked %s",
    async (_, end) => {
      const { ask, tasks } = start();
      ask.mockImplementation(async () => {
        await new Promise((done) => setTimeout(done, 100));
        return end();
      });
      tasks.draw("t1");
      await soon();
      tasks.stop();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(ask).toHaveBeenCalledTimes(1);
      // Opened again, it asks as before.
      tasks.draw("t2");
      await vi.advanceTimersByTimeAsync(20_000);
      expect(ask.mock.calls.length).toBeGreaterThan(2);
    },
  );

  it("asks nothing once the chat is closed", async () => {
    const { ask, tasks } = start();
    tasks.draw("t1");
    tasks.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(ask).not.toHaveBeenCalled();
  });

  it("knows what is under way in a channel, card or no card", async () => {
    const early = task({ id: "a", startedAt: "2026-12-26T09:00:00.000Z" });
    const { known, tasks } = start([task(), early]);
    tasks.take([task({ id: "b", channelId: "plans" })]);
    await tasks.look("general");
    const under = tasks.under("general");
    expect(under.map(({ id }) => id)).toEqual(["a", "t1"]);
    // The same list until something in it changes: nothing is drawn for that.
    tasks.take([task({ id: "b", channelId: "plans", revision: 2 })]);
    expect(tasks.under("general")).toBe(under);
    // One ended while the connection was gone.
    known.splice(0, 1, task({ state: "DONE", revision: 9 }));
    known.push(task({ id: "x", channelId: "other" }));
    const ask = vi.spyOn(tasks, "want");
    known.splice(0, 1);
    await tasks.look("general");
    expect(ask).toHaveBeenCalledWith("t1");
    tasks.take([task({ state: "DONE", revision: 9 })]);
    expect(tasks.under("general").map(({ id }) => id)).toEqual(["a"]);
  });

  it("asks after a break only for what may have changed", async () => {
    const { ask, tasks } = start([task(), task({ id: "t2", state: "DONE" })]);
    tasks.draw("t1");
    tasks.draw("t2");
    const gone = tasks.draw("t3");
    gone();
    await soon();
    ask.mockClear();
    tasks.refresh();
    await soon();
    expect(ask.mock.calls).toEqual([[{ ids: ["t1"] }]]);
  });

  it("loses what went with its card", async () => {
    const { tasks } = start();
    tasks.take([task()]);
    tasks.hear({ kind: "MESSAGE_DELETED", messageId: "card-1" });
    expect(tasks.of("t1")).toBeNull();
    expect(tasks.under("general")).toEqual([]);
  });
});

describe("the room of one", () => {
  const room = (revision: number, texts: string[]): BotRoom => ({
    task: task({ revision }),
    entries: texts.map((text, i) => ({
      id: `e${i}`,
      at: "2026-12-26T10:00:00.000Z",
      kind: "NOTE",
      authorId: "bot:1",
      authorName: "Ada",
      text,
      options: null,
      askId: null,
      file: null,
    })),
  });

  it("asks one at a time, and again when it changed meanwhile", async () => {
    let answer: (room: BotRoom) => void = () => undefined;
    const ask = vi.fn(() => new Promise<BotRoom>((ok) => (answer = ok)));
    const onTask = vi.fn();
    const rooms = new BotRooms(ask, onTask);
    rooms.open("t1");
    rooms.hear({ id: "t1", revision: 3 });
    rooms.hear({ id: "t1", revision: 4 });
    expect(ask).toHaveBeenCalledTimes(1);
    answer(room(2, ["one"]));
    await vi.advanceTimersByTimeAsync(0);
    expect(rooms.of("t1").room?.entries).toHaveLength(1);
    expect(ask).toHaveBeenCalledTimes(2);
    const [first] = rooms.of("t1").room!.entries;
    answer(room(4, ["one", "two"]));
    await vi.advanceTimersByTimeAsync(0);
    expect(ask).toHaveBeenCalledTimes(2);
    // What was there isn't drawn anew.
    expect(rooms.of("t1").room?.entries[0]).toBe(first);
    expect(onTask).toHaveBeenLastCalledWith(room(4, []).task);
    rooms.hear({ id: "t1", revision: 4 });
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("asks nothing while nobody has it open, and keeps it for the next time", async () => {
    const ask = vi.fn(() => Promise.resolve(room(1, ["one"])));
    const rooms = new BotRooms(ask);
    const close = rooms.open("t1");
    await vi.advanceTimersByTimeAsync(0);
    close();
    rooms.hear({ id: "t1", revision: 7 });
    rooms.refresh();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(rooms.of("t1").room?.entries).toHaveLength(1);
    rooms.open("t1");
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("asks again by itself after a failure, while it is open and seen", async () => {
    const page = { hidden: false };
    vi.stubGlobal("document", page);
    const ask = vi
      .fn<() => Promise<BotRoom | null>>()
      .mockResolvedValueOnce(room(1, ["one"]))
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(room(2, ["one", "two"]))
      .mockRejectedValue(new Error("offline"));
    const rooms = new BotRooms(ask);
    const close = rooms.open("t1");
    await vi.advanceTimersByTimeAsync(0);
    // The last change there is: nothing else will ask.
    rooms.hear({ id: "t1", revision: 2 });
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(ask).toHaveBeenCalledTimes(3);
    page.hidden = true;
    await vi.advanceTimersByTimeAsync(3 * RETRY_MS);
    expect(ask).toHaveBeenCalledTimes(3);
    page.hidden = false;
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(rooms.of("t1").room?.entries).toHaveLength(2);
    expect(rooms.of("t1").failed).toBe(false);
    await vi.advanceTimersByTimeAsync(3 * RETRY_MS);
    expect(ask).toHaveBeenCalledTimes(4);
    rooms.hear({ id: "t1", revision: 3 });
    await vi.advanceTimersByTimeAsync(0);
    close();
    await vi.advanceTimersByTimeAsync(3 * RETRY_MS);
    expect(ask).toHaveBeenCalledTimes(5);
    vi.unstubAllGlobals();
  });

  it("asks once for each open one after a break", async () => {
    const ask = vi.fn((_: string) => Promise.resolve(room(1, ["one"])));
    const rooms = new BotRooms(ask);
    rooms.open("t1");
    rooms.open("t2");
    await vi.advanceTimersByTimeAsync(0);
    rooms.refresh();
    await vi.advanceTimersByTimeAsync(0);
    expect(ask.mock.calls).toEqual([["t1"], ["t2"], ["t1"], ["t2"]]);
  });

  it("keeps what it shows when asking fails, and says when it is gone", async () => {
    const ask = vi
      .fn<() => Promise<BotRoom | null>>()
      .mockResolvedValueOnce(room(1, ["one"]))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(null);
    const rooms = new BotRooms(ask);
    await rooms.load("t1");
    await rooms.load("t1");
    expect(rooms.of("t1")).toMatchObject({
      failed: true,
      room: { entries: [{}] },
    });
    await rooms.load("t1");
    expect(rooms.of("t1")).toEqual({ failed: false, room: null });
  });
});
