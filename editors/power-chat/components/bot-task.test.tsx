/** A bot's longer work in the chat, drawn without a browser. */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { Bot, BotTask } from "../lib/api.js";
import type { Room } from "../lib/bot-rooms.js";
import { NEW_BOT } from "../lib/bots.js";
import { taskCardIn } from "../lib/message-text.js";
import { type TaskDesk, TaskDeskContext } from "../lib/task-desk.js";

const now: {
  task: BotTask | null | undefined;
  room: Room;
  features: object | null;
} = { task: undefined, room: { room: undefined, failed: false }, features: {} };
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useSyncExternalStore: (_watch: unknown, read: () => unknown) => read(),
}));
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => null,
  useRenownUrl: () => undefined,
}));
vi.mock("../lib/chat.js", async (real) => ({
  ...(await real<object>()),
  useChat: () => ({ features: now.features, tasks: {}, rooms: {} }),
  useBotTask: () => now.task,
  useBotRoom: () => now.room,
}));
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });

const { BotTaskCard } = await import("./BotTaskCard.js");
const { BotLimits } = await import("./BotLimits.js");
const { TaskAsks } = await import("./TaskAsks.js");

const ask = {
  id: "a1",
  question: "Count the deposit?",
  options: ["Count it", "Leave it out"],
  anyone: false,
  at: "2026-12-26T10:00:00.000Z",
};
const task = (more: Partial<BotTask> = {}): BotTask => ({
  id: "r1",
  botId: "bot:1",
  serverId: "s1",
  channelId: "general",
  messageId: "card",
  questionId: "q",
  jobId: null,
  askerId: "0x1",
  askerName: "Tom",
  title: "Prices compared",
  state: "WORKING",
  steps: [
    { text: "Read the offers", state: "DONE" },
    { text: "Compare the prices", state: "NOW" },
  ],
  doing: null,
  startedAt: "2026-12-26T10:00:00.000Z",
  workedSeconds: 372,
  updatedAt: new Date().toISOString(),
  endedAt: null,
  endedWhy: null,
  files: 0,
  costUsd: 0.11,
  resultId: null,
  ask: null,
  revision: 1,
  ...more,
});
const desk = (rights = { stop: true, answer: true, add: true }): TaskDesk => ({
  openId: null,
  open: () => undefined,
  isMine: () => true,
  may: () => rights,
  stop: async () => {},
  answering: null,
  answer: async () => true,
  add: async () => true,
});
const draw = (what: ReactNode) => renderToStaticMarkup(what);
const card = (ending = "", on: TaskDesk | null = desk()) =>
  draw(
    <TaskDeskContext value={on}>
      <BotTaskCard
        card={taskCardIn(`[Prices compared](<?task=r1>)${ending}`)!}
        words={<i>words</i>}
      />
    </TaskDeskContext>,
  );
beforeEach(() => {
  now.task = task();
  now.room = { room: undefined, failed: false };
  now.features = { botTasks: true };
});

it("says how far it is, with a way in and a way to stop", () => {
  const html = card();
  expect(html).toContain("Step 2 of 2: Compare the prices");
  expect(html).toContain("6 min · $0.11");
  expect(html).toContain('aria-label="Open Prices compared"');
  expect(html).toContain('aria-label="Stop Prices compared"');
  expect(
    card("", desk({ stop: false, answer: false, add: false })),
  ).not.toContain('aria-label="Stop');
});

it("asks with buttons, and only those who may answer have them", () => {
  now.task = task({ state: "ASKING", ask });
  expect(card()).toMatch(/Count the deposit\?.*>Count it<.*>Leave it out</);
  const watching = card("", desk({ stop: false, answer: false, add: false }));
  expect(watching).toContain("Count the deposit?");
  expect(watching).not.toContain("Leave it out");
});

it("is one line once it is over", () => {
  now.task = task({ state: "DONE", files: 2 });
  const html = card(" · done in 6 min");
  expect(html.replace(/<[^>]+>/g, "")).toBe(
    "Prices compared, done in 6 min · 2 files · Open",
  );
  expect(html).not.toContain("pc-task");
  now.task = task({ state: "FAILED" });
  expect(card(" · didn't work out")).toContain("var(--pc-danger)");
});

it("is the same line before its task is known", () => {
  now.task = undefined;
  expect(card(" · done in 6 min").replace(/<[^>]+>/g, "")).toBe(
    "Prices compared, done in 6 min",
  );
  // And one that goes on has its frame, as high as it will be.
  expect(card()).toContain("pc-task");
});

it("is its words where nothing is known of it", () => {
  now.task = null;
  expect(card()).toBe("<i>words</i>");
  now.task = undefined;
  now.features = { bots: true };
  expect(card()).toBe("<i>words</i>");
  now.features = { botTasks: true };
  expect(card("", null)).toBe("<i>words</i>");
});

it("has a line over the text box for whoever is asked", () => {
  const line = (tasks: BotTask[]) =>
    draw(<TaskAsks tasks={tasks} nameOf={() => "Ada"} onOpen={() => {}} />);
  expect(line([])).toBe("");
  expect(line([task({ state: "ASKING", ask })])).toContain(
    "Ada has a question about Prices compared",
  );
});

it("has limits for a task only where the server knows them", () => {
  const limits = (more: Partial<Bot>) =>
    draw(
      <BotLimits
        {...({
          save: async () => true,
          busy: false,
        } as unknown as Parameters<typeof BotLimits>[0])}
        bot={{ ...NEW_BOT, id: "1", ...more } as Bot}
      />,
    );
  expect(limits({ taskLimitUsd: 1, taskMinutes: 30 })).toMatch(
    /A task may cost at most.*A task may work at most/s,
  );
  expect(
    limits({ taskLimitUsd: undefined, taskMinutes: undefined }),
  ).not.toContain("A task may");
});
