/** Where recorded meetings go: what the settings show, and how often they ask. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MeetingVault } from "../lib/api.js";
import { draw } from "../lib/test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
const setUpWorkflow = vi.hoisted(() => vi.fn(() => Promise.resolve("w1")));
vi.mock("../lib/set-up-workflow.js", () => ({
  setUpWorkflow,
  useWorkflowsDrive: () => "workflows",
}));
const { MeetingsSettings } = await import("./MeetingsSettings.js");

const page = { hidden: false };
beforeEach(() => {
  vi.useFakeTimers();
  page.hidden = false;
  vi.stubGlobal("document", page);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const choices = [
  { id: "v1", name: "Alpha" },
  { id: "v2", name: "Beta" },
];
async function open(more: Partial<MeetingVault> = {}) {
  let vault: MeetingVault = {
    ...{ driveId: null, driveName: null, setBy: null, allowed: true },
    ...{ runs: true, workflowId: null, ownWorkflowId: null, choices },
    ...more,
  };
  const api = {
    meetingVault: vi.fn(() => Promise.resolve(vault)),
    setMeetingVault: vi.fn(
      (_server: string, _me: string, to: { driveId: string } | null) => {
        const name = choices.find(({ id }) => id === to?.driveId)?.name;
        vault = {
          ...vault,
          ...{ driveId: to?.driveId ?? null, driveName: name ?? null },
          setBy: to && "0x1",
        };
        return Promise.resolve(vault);
      },
    ),
  };
  const view = draw(MeetingsSettings, {
    state: { members: [{ id: "0x2", name: "Bob" }] },
    me: { id: "0x1" },
    api,
    serverId: "s1",
    run: (work: () => Promise<void>) => work().then(() => true),
    busy: false,
    summarizedBy: null,
  });
  await vi.advanceTimersByTimeAsync(0);
  const select = () => view.find(({ type }) => type === "select")!.props;
  return {
    ...{ view, api, select },
    pick: async (value: string) => {
      (select().onChange as (e: object) => void)({ target: { value } });
      await vi.advanceTimersByTimeAsync(0);
    },
    toggle: async (on: boolean) => {
      const { props } = view.find(({ props }) => "checked" in props)!;
      (props.onChange as (on: boolean) => void)(on);
      await vi.advanceTimersByTimeAsync(0);
    },
  };
}

it("asks every few seconds, and seldom while nobody sees it", async () => {
  const { api, view } = await open();
  api.meetingVault.mockClear();
  await vi.advanceTimersByTimeAsync(50_000);
  expect(api.meetingVault).toHaveBeenCalledTimes(10);
  page.hidden = true;
  api.meetingVault.mockClear();
  await vi.advanceTimersByTimeAsync(50_000);
  expect(api.meetingVault).toHaveBeenCalledOnce();
  page.hidden = false;
  api.meetingVault.mockClear();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(api.meetingVault).toHaveBeenCalledOnce();
  view.end();
});

it("shows the vault in use, also one that somebody else manages", async () => {
  const theirs = { driveId: "v9", driveName: "Theirs", setBy: "0x2" };
  const { api, select, pick, view } = await open(theirs);
  expect(select().value).toBe("v9");
  // So the first of one's own is a change, too.
  await pick("v1");
  expect(api.setMeetingVault.mock.lastCall?.[2]).toMatchObject({
    driveId: "v1",
  });
  expect(select().value).toBe("v1");
  view.end();
});

it("goes to the vault picked while it was off, and to the same one again", async () => {
  const { select, pick, toggle, view } = await open();
  expect(select().value).toBe("v1");
  await pick("v2");
  expect(select().value).toBe("v2");
  await toggle(true);
  expect(select().value).toBe("v2");
  await toggle(false);
  expect(select().value).toBe("v2");
  view.end();
});

it("isn't put back by an answer from before the change", async () => {
  const { api, view, toggle } = await open();
  const isOn = () =>
    view.find(({ props }) => "checked" in props)!.props.checked;
  const before = await api.meetingVault();
  let answer!: (vault: MeetingVault) => void;
  api.meetingVault.mockReturnValueOnce(new Promise((give) => (answer = give)));
  await vi.advanceTimersByTimeAsync(5_000);
  await toggle(true);
  expect(isOn()).toBe(true);
  answer(before);
  await vi.advanceTimersByTimeAsync(0);
  expect(isOn()).toBe(true);
  // What is asked after it counts again.
  api.meetingVault.mockResolvedValueOnce(before);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(isOn()).toBe(false);
  view.end();
});
