/** What a click does around bots, now and later, without a browser. */
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BotChange, BotTask, BotWork } from "../lib/api.js";
import { drafts } from "../lib/drafts.js";
import { type Drawn, hold } from "../lib/held-hooks.js";
import { TaskDeskContext } from "../lib/task-desk.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/held-hooks.js")).heldHooks,
  useId: () => "id",
}));
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => null,
  useRenownUrl: () => undefined,
}));
vi.mock("../lib/back.js", () => ({
  useBack: () => undefined,
  useBackInHand: () => undefined,
}));
const now = vi.hoisted(() => ({
  change: null as unknown,
  task: null as unknown,
  api: { decideBotChange: vi.fn(async () => ({})) },
}));
vi.mock("../lib/chat.js", async (real) => ({
  ...(await real<object>()),
  useChat: () => ({
    ...{ api: now.api, me: { id: "0x1" }, writer: "w", features: {} },
    changes: { take: () => undefined, look: async () => undefined },
    rooms: {},
  }),
  useBotChange: () => now.change,
  useBotTask: () => now.task,
  useBotRoom: () => ({
    room: { task: now.task, entries: [] },
    failed: false,
  }),
}));
vi.stubGlobal("document", { activeElement: null });
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });

const { BotTaskRoom } = await import("./BotTaskRoom.js");
const { BotWorkLine } = await import("./BotWorkLine.js");
const { ChangeCard } = await import("./ChangeCard.js");
const { Tabs } = await import("./settings-parts.js");

const nothing = () => undefined;
/** The part of that name in what `draw` draws, held by itself. */
const partOf = (draw: () => ReactNode, name: string) => {
  const { type, props } = hold(draw).find(
    ({ type }) => typeof type === "function" && type.name === name,
  );
  return () => (type as (props: Drawn["props"]) => ReactNode)(props);
};
const says = (label: string) => (element: Drawn) =>
  element.props["aria-label"] === label || element.props.children === label;

describe("the box of a longer task", () => {
  const key = "w|task|r1";
  const task = {
    ...{ id: "r1", botId: "bot:1", serverId: "s", channelId: "general" },
    ...{ title: "Prices compared", state: "WORKING", steps: [], files: 0 },
    ...{ askerId: "0x1", askerName: "Tom", costUsd: 0, workedSeconds: 1 },
    ...{ startedAt: "2026-12-26T10:00:00.000Z", ask: null, doing: null },
  } as unknown as BotTask;
  /** Sends what is there, and closes the room before the server answers. */
  const leave = async (taken: boolean, meanwhile?: string) => {
    now.task = task;
    let answer = nothing as (taken: boolean) => void;
    const add = () => new Promise<boolean>((done) => (answer = done));
    const may = () => ({ stop: true, answer: false, add: true });
    Object.assign(TaskDeskContext, {
      _currentValue: { may, add, isMine: () => true, answering: null },
    });
    drafts.set(key, "Also the deposit ");
    const room = () =>
      BotTaskRoom({
        ...{ taskId: "r1", colorOf: () => null },
        who: { name: "Tom", former: [], others: [] },
        ...{ onClose: nothing, onJump: nothing },
      });
    hold(partOf(partOf(room, "Inside"), "Foot"))
      .find(says("Send to the task"))
      .props.onClick();
    if (meanwhile) drafts.set(key, meanwhile);
    answer(taken);
    await new Promise((done) => setTimeout(done));
    return drafts.get(key);
  };

  it("is empty when one comes back, once its words were taken", async () => {
    expect(await leave(true)).toBe("");
  });
  it("keeps words that weren't taken, or that came later", async () => {
    expect(await leave(false)).toBe("Also the deposit ");
    expect(await leave(true, "And the tax")).toBe("And the tax");
  });
});

it("opens the list of bots to stop only for whoever asks for it", () => {
  const work = (runId: string) =>
    ({ runId, botId: `bot:${runId}`, state: "THINKING" }) as BotWork;
  let works = [work("1"), work("2")];
  const line = hold(() =>
    BotWorkLine({
      works,
      nameOf: (id) => id,
      mayStop: () => true,
      onStop: async () => {},
    }),
  );
  const isOpen = () => line.find(says("Stop…")).props["aria-expanded"];
  line.find(says("Stop…")).props.onClick();
  expect(isOpen()).toBe(true);
  works = [work("2")];
  line.elements();
  works = [work("2"), work("3")];
  expect(isOpen()).toBe(false);
});

describe("a change that can't be undone", () => {
  const clock = vi.spyOn(performance, "now");
  const buttons = () => {
    now.change = {
      ...{ id: "c1", title: "Delete it", appName: "Vault", label: "Delete" },
      ...{ lines: [], documents: [], careful: true, state: "PROPOSED" },
      ...{ askerId: "0x1", askerName: "Tom", mayDecide: true, whyNot: null },
      endsAt: "2099-01-02T10:00:00.000Z",
    } as unknown as BotChange;
    const card = () => ChangeCard({ id: "c1", title: "", words: null });
    const decide = hold(partOf(partOf(card, "Foot"), "Decide"));
    return (label: string, at: number) => {
      clock.mockReturnValue(at);
      decide.find(says(label)).props.onClick?.();
    };
  };
  beforeEach(() => void now.api.decideBotChange.mockClear());

  it("isn't declined by a double click on Cancel, or a key held down", () => {
    const click = buttons();
    click("Do it", 10_000);
    click("Cancel", 12_000);
    click("Not now", 12_200);
    click("Not now", 12_800);
    expect(now.api.decideBotChange).not.toHaveBeenCalled();
    click("Not now", 14_000);
    expect(now.api.decideBotChange).toHaveBeenCalledWith(
      ...["c1", false, undefined],
    );
  });
  it("is declined at once by whoever never pressed Cancel", () => {
    buttons()("Not now", 100);
    expect(now.api.decideBotChange).toHaveBeenCalledOnce();
  });
});

it("moves the keyboard to another tab only once that is open", () => {
  const buttons = [vi.fn(), vi.fn()].map((focus) => ({ focus }));
  vi.stubGlobal("document", { activeElement: buttons[0] });
  const onChange = vi.fn();
  let value: "a" | "b" = "a";
  const tabs = hold(() =>
    Tabs({ label: "Pages", tabs: { a: "A", b: "B" }, value, onChange }),
  );
  const list = tabs.find(({ props }) => props.role === "tablist").props;
  list.ref.current = {
    contains: (one: unknown) => buttons.includes(one as never),
    querySelectorAll: () => buttons,
  };
  // What isn't saved may hold it back.
  list.onKeyDown({ key: "ArrowRight", preventDefault: nothing });
  tabs.layOut();
  expect(onChange).toHaveBeenCalledWith("b");
  expect(buttons[1].focus).not.toHaveBeenCalled();
  value = "b";
  tabs.layOut();
  expect(buttons[1].focus).toHaveBeenCalledOnce();
  // From elsewhere on the page, it stays where it is.
  vi.stubGlobal("document", { activeElement: null });
  value = "a";
  tabs.layOut();
  expect(buttons[0].focus).toHaveBeenCalledTimes(1);
});
