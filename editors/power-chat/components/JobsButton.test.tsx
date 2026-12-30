/** Where the keyboard goes on once a job was deleted from a channel's list. */
import { afterEach, expect, it, vi } from "vitest";
import { draw, type Drawn, nameOf } from "../lib/test-draw.js";

const chat = vi.hoisted(() => ({
  jobs: [] as unknown[],
  drop: vi.fn(),
  deleteBotJob: vi.fn(),
}));
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
vi.mock("../lib/chat.js", () => ({
  useChat: () => ({ api: chat }),
  useJobs: () => ({ book: chat, jobs: chat.jobs }),
  useTasksIn: () => [],
}));
vi.mock("../lib/back.js", () => ({ useBack: () => undefined }));
vi.mock("../lib/narrow.js", () => ({ useNarrow: () => false }));
vi.mock("../lib/clock.js", async (real) => ({
  ...(await real<object>()),
  useClock24h: () => true,
}));
vi.mock("../lib/profiles.js", () => ({
  useBotFaces: () => new Map(),
  useNames: () => (_id: string, name: string) => name,
}));
vi.stubGlobal("document", new EventTarget());

const { ChannelJobs } = await import("./JobsButton.js");

afterEach(() => vi.clearAllMocks());

/** Deletes the first of so many jobs, and says what got the focus. */
async function deleteOneOf(count: number) {
  chat.jobs = Array.from({ length: count }, (_, i) => ({
    ...{ id: `j${i}`, channelId: "general", state: "ON", mayChange: true },
    ...{ title: "Numbers", botId: "bot:1", madeBy: "0x1", madeByName: "Tom" },
  }));
  const onLastGone = vi.fn();
  const focus = vi.fn();
  const open = (all: ReturnType<typeof draw>, name: string) => {
    const { type, props } = all.find((each) => nameOf(each) === name)!;
    return draw(type, props, () => ({ focus }));
  };
  const top = draw(ChannelJobs, {
    ...{ channelId: "general", notify: () => undefined },
    ...{ onJump: () => undefined, onLastGone },
  });
  const button = open(top, "JobsButton");
  const press = button.find(({ type }) => type === "button") as Drawn;
  (press.props.onClick as () => void)();
  const list = open(button, "JobList");
  focus.mockClear();
  const entry = open(list, "Entry");
  const confirm = entry.find((each) => nameOf(each) === "Confirm")!;
  (confirm.props.onConfirm as () => void)();
  await vi.waitFor(() => expect(chat.drop).toHaveBeenCalledWith("j0"));
  return { list: focus.mock.calls.length, chat: onLastGone.mock.calls.length };
}

it("goes on in the list while there are others", async () => {
  expect(await deleteOneOf(2)).toEqual({ list: 1, chat: 0 });
});

it("goes on in the chat after the last one, whose list is gone, too", async () => {
  expect(await deleteOneOf(1)).toEqual({ list: 0, chat: 1 });
});
