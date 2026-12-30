/** What the app offers someone to do about a bot's longer work. */
import { expect, it, vi } from "vitest";
import type { BotFace, BotTask } from "./api.js";
import { type Rights, useTaskDesk } from "./task-desk.js";
import { draw } from "./test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./test-draw.js")).hooks,
}));
const now = vi.hoisted(() => ({ face: undefined as object | undefined }));
vi.mock("./chat.js", () => ({
  useChat: () => ({ api: {}, rooms: {}, me: { id: "0xme" } }),
}));
vi.mock("./profiles.js", () => ({
  useBotFaces: () => new Map(now.face ? [["bot:1", now.face]] : []),
}));

/** Whether somebody may answer what the bot asks Tom. */
const mayAnswer = (
  face: Partial<BotFace> | undefined,
  isAdmin: boolean,
  { askerId = "0xtom", anyone = false } = {},
) => {
  now.face = face;
  const task = { botId: "bot:1", askerId, ask: { anyone } } as BotTask;
  const take = vi.fn((_: Rights) => null);
  const Desk = () =>
    take(
      useTaskDesk({
        ...{ openId: null, onOpen: () => {}, notify: () => {} },
        ...{ canStop: false, canPost: true, isAdmin },
      }).may(task),
    );
  draw(Desk, {});
  return take.mock.lastCall?.[0].answer;
};

it("offers an administrator to answer, as far as the server takes it", () => {
  expect(mayAnswer({ mayAsk: false, onComputer: false }, true)).toBe(true);
  expect(mayAnswer({ mayAsk: true, onComputer: true }, true)).toBe(true);
  expect(mayAnswer({ mayAsk: false, onComputer: true }, true)).toBe(false);
  // Not known yet, or not told by an older server.
  expect(mayAnswer(undefined, true)).toBe(true);
  expect(mayAnswer({ mayAsk: false }, true)).toBe(true);
});

it("offers it to whoever asked, and to all who may ask if the bot says so", () => {
  const theirs = { mayAsk: false, onComputer: true };
  expect(mayAnswer(theirs, false, { askerId: "0xme" })).toBe(true);
  expect(mayAnswer(theirs, false, { anyone: true })).toBe(false);
  expect(mayAnswer({ mayAsk: true }, false, { anyone: true })).toBe(true);
  expect(mayAnswer({ mayAsk: true }, false)).toBe(false);
});
