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
const body = {};
const page = Object.assign(new EventTarget(), { body, activeElement: body });
vi.stubGlobal("document", page);

const { ChannelJobs } = await import("./JobsButton.js");

afterEach(() => vi.clearAllMocks());

/** The open list of so many jobs, in a page where one thing has the focus. */
function listOf(count: number) {
  chat.jobs = Array.from({ length: count }, (_, i) => ({
    ...{ id: `j${i}`, channelId: "general", state: "ON", mayChange: true },
    ...{ title: "Numbers", botId: "bot:1", madeBy: "0x1", madeByName: "Tom" },
  }));
  const messages = {};
  const dialog = { focus: () => (page.activeElement = dialog) };
  const open = (all: ReturnType<typeof draw>, name: string, at = 0) => {
    const { type, props } = all.now().filter((each) => nameOf(each) === name)[
      at
    ];
    return draw(type, props, () => dialog);
  };
  const top = draw(ChannelJobs, {
    ...{ channelId: "general", notify: () => undefined },
    ...{ onJump: () => undefined },
    onLastGone: () => (page.activeElement = messages),
  });
  const button = open(top, "JobsButton");
  const press = button.find(({ type }) => type === "button") as Drawn;
  (press.props.onClick as () => void)();
  const list = open(button, "JobList");
  /** The server has no such job any more, and the app knows. */
  const drop = (id: string) => {
    chat.jobs = chat.jobs.filter((job) => (job as { id: string }).id !== id);
    if (!chat.jobs.length && page.activeElement === dialog)
      page.activeElement = body;
    top.now();
  };
  chat.drop.mockImplementation(drop);
  return {
    ...{ dialog, messages, drop },
    /** Says yes to the question whether to delete it. */
    confirm: (at: number) => {
      const entry = open(list, "Entry", at);
      const { props } = entry.find((each) => nameOf(each) === "Confirm")!;
      // The button that was pressed is gone.
      page.activeElement = body;
      (props.onConfirm as () => void)();
    },
  };
}
const dropped = (id: string) =>
  vi.waitFor(() => expect(chat.drop).toHaveBeenCalledWith(id));

it("goes on in the list while there are others", async () => {
  const { confirm, dialog } = listOf(2);
  confirm(0);
  await dropped("j0");
  expect(page.activeElement).toBe(dialog);
});

it("goes on in the chat after the last one, whose list is gone, too", async () => {
  const { confirm, messages } = listOf(1);
  confirm(0);
  await dropped("j0");
  expect(page.activeElement).toBe(messages);
});

it("goes on in the chat after two that were deleted at once", async () => {
  const { confirm, messages } = listOf(2);
  confirm(0);
  confirm(1);
  await dropped("j0");
  await dropped("j1");
  expect(page.activeElement).toBe(messages);
});

it("goes on in the chat where the list is gone before the answer", async () => {
  const { confirm, drop, messages } = listOf(1);
  let answer = () => {};
  chat.deleteBotJob.mockReturnValueOnce(
    new Promise<void>((done) => (answer = done)),
  );
  confirm(0);
  drop("j0");
  expect(page.activeElement).toBe(messages);
  answer();
});

it("leaves whoever writes meanwhile where they are", () => {
  const { drop } = listOf(1);
  const composer = {};
  page.activeElement = composer;
  drop("j0");
  expect(page.activeElement).toBe(composer);
});
