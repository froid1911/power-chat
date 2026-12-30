/** Where the keyboard goes on after an answer to a job, without a browser. */
import { beforeEach, expect, it, vi } from "vitest";
import type { BotJob } from "../lib/api.js";
import { newWhen } from "../lib/bot-jobs.js";
import { draw } from "../lib/test-draw.js";

const now = vi.hoisted(() => ({
  job: {} as object | undefined,
  decideBotJob: vi.fn<() => Promise<object>>(),
}));
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
const book = {
  put: (job: object) => (now.job = job),
  refresh: () => Promise.resolve(),
};
vi.mock("../lib/chat.js", async (real) => ({
  ...(await real<object>()),
  useChat: () => ({ api: { decideBotJob: now.decideBotJob } }),
  useJob: () => ({ book, job: now.job }),
}));
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
const { JobCard } = await import("./JobCard.js");
const { GhostButton, PrimaryButton } = await import("./ui.js");

const job = (state: BotJob["state"]) => ({
  ...{ id: "j1", title: "Numbers", task: "Sum up", state, mayChange: true },
  ...{ when: newWhen(), nextAt: "2027-01-01T10:00:00.000Z" },
  ...{ madeByName: "Tom", pausedWhy: null, running: false },
});
const focus = vi.fn();
const soon = () => new Promise((done) => setTimeout(done));

/** Says yes or no to it; the answer comes when the test says so. */
function open(button: unknown = PrimaryButton) {
  now.job = job("PROPOSED");
  let give!: (job: object) => void;
  let refuse!: (error: Error) => void;
  now.decideBotJob.mockReturnValueOnce(
    new Promise((resolve, reject) => ([give, refuse] = [resolve, reject])),
  );
  const view = draw(JobCard, { id: "j1", title: "Numbers" }, () => ({ focus }));
  const pressed = view.find(({ type }) => type === button)!;
  (pressed.props.onClick as () => void)();
  const becomes = (state?: BotJob["state"]) => {
    now.job = state && job(state);
    view.now();
  };
  return { view, give, refuse, becomes };
}
beforeEach(() => focus.mockClear());

it("goes on at the outcome once the answer is there", async () => {
  const { view, give } = open();
  give(job("ON"));
  await soon();
  view.now();
  expect(focus).toHaveBeenCalledOnce();
});

it("goes there once, also when the news comes before the answer", async () => {
  const { give, becomes } = open();
  becomes("ON");
  expect(focus).toHaveBeenCalledOnce();
  give(job("ON"));
  await soon();
  becomes("PAUSED");
  expect(focus).toHaveBeenCalledOnce();
});

it("goes there after a no, also when the job left the list before the answer", async () => {
  const { view, give, becomes } = open(GhostButton);
  becomes(undefined);
  expect(focus).not.toHaveBeenCalled();
  give(job("DONE"));
  await soon();
  view.now();
  expect(focus).toHaveBeenCalledOnce();
});

it("stays where it is after a refusal", async () => {
  const { refuse, becomes } = open();
  refuse(new Error("No."));
  await soon();
  becomes("ON");
  expect(focus).not.toHaveBeenCalled();
});
