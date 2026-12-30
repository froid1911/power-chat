import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BotApp, BotChange, ChatEvent } from "./api.js";
import {
  BotChanges,
  folded,
  isTooLate,
  maySay,
  outcomeOf,
} from "./bot-changes.js";
import { blocksOf, forCopying, plainText } from "./message-text.js";

const change = (more: Partial<BotChange> = {}): BotChange => ({
  id: "c1",
  botId: "bot:1",
  serverId: "s1",
  channelId: "general",
  messageId: "m1",
  askerId: "0x1",
  askerName: "Tom",
  driveId: "vault1",
  appName: "Team vault",
  label: "Add a source",
  title: "Add the source “Three talks”",
  lines: [{ label: "Title", before: null, after: "Three talks" }],
  careful: false,
  state: "PROPOSED",
  at: "2026-12-26T10:00:00.000Z",
  endsAt: "2099-01-02T10:00:00.000Z",
  mayDecide: true,
  whyNot: null,
  decidedBy: null,
  decidedByName: null,
  decidedAt: null,
  result: null,
  documents: [],
  ...more,
});

describe("the changes that cards show", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const soon = () => vi.advanceTimersByTimeAsync(30);
  const start = (...known: BotChange[]) => {
    const ask = vi.fn((ids: string[]) =>
      Promise.resolve(known.filter(({ id }) => ids.includes(id))),
    );
    return { ask, known, changes: new BotChanges(ask) };
  };
  const event = (more: Partial<ChatEvent>) => ({
    ...{ kind: "BOT_CHANGE" as const, messageId: null, botChange: null },
    ...more,
  });

  it("are asked for together, and only once", async () => {
    const all = Array.from({ length: 20 }, (_, i) => change({ id: `c${i}` }));
    const { ask, changes } = start(...all);
    for (const { id } of all) changes.draw(id);
    await soon();
    for (const { id } of all) changes.draw(id);
    await soon();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(changes.of("c7")).toBe(all[7]);
  });

  it("only go forward: what comes in late doesn't bring the buttons back", async () => {
    const { changes } = start(change());
    changes.draw("c1");
    changes.hear(event({ botChange: change({ state: "RUNNING" }) }));
    await soon();
    expect(changes.of("c1")?.state).toBe("RUNNING");
    changes.hear(event({ botChange: change({ state: "DONE", result: "a" }) }));
    changes.hear(event({ botChange: change({ state: "RUNNING" }) }));
    expect(changes.of("c1")?.state).toBe("DONE");
    // Who may decide can change while it waits.
    const told = vi.fn();
    changes.subscribe(told);
    changes.take([change({ id: "c2" })]);
    changes.take([change({ id: "c2" })]);
    expect(told).toHaveBeenCalledTimes(1);
    changes.take([change({ id: "c2", mayDecide: false })]);
    expect(changes.of("c2")?.mayDecide).toBe(false);
  });

  it("are asked for again after a break, and when rights may differ", async () => {
    const { ask, changes } = start(
      change(),
      change({ id: "c2", state: "DONE" }),
    );
    changes.draw("c1");
    changes.draw("c2");
    await soon();
    changes.refresh();
    await soon();
    expect(ask).toHaveBeenLastCalledWith(["c1"]);
    changes.hear(event({ kind: "SERVER_UPDATED" }));
    changes.hear(event({ kind: "SERVER_UPDATED" }));
    await vi.advanceTimersByTimeAsync(2000);
    expect(ask).toHaveBeenCalledTimes(3);
    // An event that doesn't say what changed.
    changes.hear(event({}));
    await vi.advanceTimersByTimeAsync(500);
    expect(ask).toHaveBeenCalledTimes(4);
    changes.hear(event({ kind: "SERVER_UPDATED" }));
    changes.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(ask).toHaveBeenCalledTimes(4);
  });

  it("are found out at once where someone else was faster", async () => {
    const { known, changes } = start(change());
    changes.draw("c1");
    await soon();
    known.splice(0, 1, change({ state: "DECLINED" }));
    await changes.look("c1");
    expect(changes.of("c1")?.state).toBe("DECLINED");
  });

  it("go with their message", () => {
    const { changes } = start();
    changes.take([change()]);
    changes.hear(event({ kind: "MESSAGE_DELETED", messageId: "m1" }));
    expect(changes.of("c1")).toBeNull();
  });
});

describe("in words", () => {
  it("says what came of it", () => {
    const say = (more: Partial<BotChange>) => outcomeOf(change(more));
    expect(say({ state: "DONE", result: "It is there." })).toBe("It is there.");
    expect(say({ state: "DONE" })).toBe("Done.");
    expect(say({ state: "DECLINED" })).toBe("Nothing was changed.");
    expect(say({ state: "FAILED" })).toBe("It didn't work.");
    expect(say({ state: "UNKNOWN" })).toMatch(
      /nobody knows whether it happened\. Look in Team vault/,
    );
    // It can end sooner. Why is told only to those who can open the app.
    expect(say({ state: "EXPIRED" })).toBe(
      "Nobody decided, so nothing was changed.",
    );
    const result = "There is a newer proposal.";
    expect(say({ state: "EXPIRED", result })).toBe(
      "There is a newer proposal. Nothing was changed.",
    );
  });

  it("is too late once its time is over, also unheard", () => {
    const at = Date.parse("2026-12-26T10:00:00.000Z");
    const endsAt = "2026-12-26T09:00:00.000Z";
    expect(isTooLate(change({ endsAt }), at)).toBe(true);
    expect(isTooLate(change({ endsAt, state: "DONE" }), at)).toBe(false);
    expect(isTooLate(change({ endsAt: null }), at)).toBe(false);
  });

  it("folds long texts, and shows where two of them differ", () => {
    expect(folded("Short")).toBeNull();
    expect(folded("word ".repeat(49).trim(), "word")).toMatch(/word…$/);
    expect(folded("1\n2\n3\n4\n5\n6")).toBe("1\n2\n3\n4\n5…");
    const text = `${"same ".repeat(60)}until January.`;
    const other = text.replace("January", "March");
    expect(folded(text, other)).toMatch(/^…same .*until January\.$/);
    expect(folded(other, text)).toMatch(/^…same .*until March\.$/);
    // Many short lines are folded, too.
    const lines = "1\n2\n3\n4\n5\n6\n";
    expect(folded(`${lines}old`, `${lines}new`)).toBe("…5\n6\nold");
    expect(folded(`${lines}new`, `${lines}old`)).toBe("…5\n6\nnew");
    expect(folded(`${lines}7`, "1\n2\n3\n4\n5")).toBe("…3\n4\n5\n6\n7");
    expect(folded(`1\nold\n${lines}`, `1\nnew\n${lines}`)).toBe(
      "1\nold\n1\n2\n3…",
    );
    const many = "line\n".repeat(40);
    expect(folded(`${many}old`, `${many}new`)).toBe("…line\nline\nold");
    // Without a blank, and without half of an emoji.
    const smile = "😀".repeat(200);
    expect(folded(smile, `${smile.slice(0, 301)}x`)).toMatch(/^…(😀)+…?$/u);
  });

  it("says what a bot may change in an app", () => {
    const offered = (label: string, mode: "OFF" | "ASK" | "DIRECT") => ({
      ...{ name: label, label, about: "", careful: false, mode },
    });
    const app = (changes?: BotApp["changes"]) => ({ changes }) as BotApp;
    expect(maySay(app())).toEqual(["Nothing"]);
    expect(maySay(app([offered("Add", "OFF")]))).toEqual(["Nothing"]);
    expect(
      maySay(
        app([
          offered("Add", "DIRECT"),
          ...["A", "B", "C", "D", "E"].map((one) => offered(one, "ASK")),
        ]),
      ),
    ).toEqual(["Ask first: A, B, C and 2 more", "Right away: Add"]);
  });
});

describe("in a message", () => {
  const content = "Here it is.\n\n[Add \\*talks\\*](<?change=abc>)";
  it("is a line of its own, and words anywhere else", () => {
    expect(blocksOf(content)).toEqual([
      { is: "text", text: "Here it is." },
      { is: "change", to: "?change=abc", label: "Add *talks*" },
    ]);
    expect(blocksOf("See [a](<?change=1>) there")).toEqual([
      { is: "text", text: "See [a](<?change=1>) there" },
    ]);
    expect(plainText(content)).toBe("Here it is.\nAdd *talks*");
    expect(forCopying(content)).not.toContain("?change=");
  });
});
