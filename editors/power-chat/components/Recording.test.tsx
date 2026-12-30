/** What the recordings of a call do by themselves and at a click, without a page. */
import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MeetingLine, Recording } from "../lib/api.js";

/** The hooks of what is drawn, in their order: enough to draw it again. */
const hooks = vi.hoisted(() => ({ cells: [] as unknown[], at: 0 }));
type Effect = { deps: unknown[]; end: (() => void) | undefined };
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useState: (first: unknown) => {
    const { cells } = hooks;
    const at = hooks.at++;
    if (!(at in cells))
      cells[at] = typeof first === "function" ? (first as () => void)() : first;
    const set = (next: unknown) =>
      void (cells[at] =
        typeof next === "function"
          ? (next as (now: unknown) => unknown)(cells[at])
          : next);
    return [cells[at], set];
  },
  useRef: (current: unknown) => (hooks.cells[hooks.at++] ??= { current }),
  useCallback: (call: unknown) => call,
  useEffect: (run: () => Effect["end"], deps: unknown[]) => {
    const at = hooks.at++;
    const before = hooks.cells[at] as Effect | undefined;
    if (before && deps.every((dep, i) => dep === before.deps[i])) return;
    before?.end?.();
    hooks.cells[at] = { deps, end: run() };
  },
  useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
}));
const chat = vi.hoisted(() => ({
  api: { recordings: vi.fn(), meeting: vi.fn(), changeRecording: vi.fn() },
  serverId: "s1",
  me: { id: "p1" },
  features: { voice: true },
}));
vi.mock("../lib/chat.js", () => ({
  useChat: () => chat,
  useChatEvents: () => undefined,
}));
vi.mock("../lib/voice.js", () => ({ voice: {} }));
vi.mock("../lib/profiles.js", async (real) => ({
  ...(await real<object>()),
  useNames: () => (_id: string, name: string) => name,
}));

const { RecordingsDialog, Transcript } = await import("./Recording.js");
const { useRecordings } = await import("../lib/recordings.js");

const drawn = <T,>(draw: () => T): T => {
  hooks.at = 0;
  return draw();
};

beforeEach(() => {
  vi.useFakeTimers();
  hooks.cells = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("asks for the list in a hidden tab only during the call, and at once when it is seen", async () => {
  const page = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal("document", page);
  const { recordings } = chat.api;
  recordings.mockResolvedValue({ canRecord: true, items: [] });
  const show = (inCall: boolean) => drawn(() => useRecordings("room", inCall));
  const turnTo = (hidden: boolean) => {
    page.hidden = hidden;
    page.dispatchEvent(new Event("visibilitychange"));
  };
  const asked = async (ms: number) => {
    recordings.mockClear();
    await vi.advanceTimersByTimeAsync(ms);
    return recordings.mock.calls.length;
  };
  show(false);
  expect(recordings).toHaveBeenCalledTimes(1);
  expect(await asked(90_000)).toBe(3);
  turnTo(true);
  expect(await asked(600_000)).toBe(0);
  turnTo(false);
  expect(recordings).toHaveBeenCalledTimes(1);
  show(true);
  turnTo(true);
  expect(await asked(90_000)).toBe(3);
});

type Drawn = ReactElement<{ children?: ReactNode; onClick?: () => void }>;
const partsOf = (of: ReactNode): Drawn[] =>
  Children.toArray(of)
    .filter((one) => isValidElement(one))
    .map((one) => one as Drawn)
    .flatMap((one) => [one, ...partsOf(one.props.children)]);

it("says each time whether the text was copied, also without a clipboard", async () => {
  const line = {
    ...{ id: "l1", speakerId: "p1", speakerName: "Ann" },
    ...{ startMs: 0, endMs: 1000, text: "Hello." },
  } as MeetingLine;
  chat.api.meeting.mockResolvedValue([line]);
  const people = [{ id: "p1", name: "Ann" }];
  const recording = { id: "r1", audioUntil: null, people } as Recording;
  const onError = vi.fn();
  const draw = () =>
    drawn(() => Transcript({ recording, members: [], onError }));
  const button = () => partsOf(draw()).find((part) => part.props.onClick)!;
  draw();
  await vi.advanceTimersByTimeAsync(0);
  expect(button().props.children).toBe("Copy text");

  const writeText = vi.fn(() => Promise.resolve());
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  button().props.onClick!();
  await vi.advanceTimersByTimeAsync(0);
  expect(writeText).toHaveBeenCalledExactlyOnceWith("[0:00] Ann: Hello.");
  expect(button().props.children).toBe("Copied");
  await vi.advanceTimersByTimeAsync(5000);
  expect(button().props.children).toBe("Copy text");

  vi.stubGlobal("navigator", {});
  button().props.onClick!();
  await vi.advanceTimersByTimeAsync(0);
  expect(button().props.children).toBe("The browser didn't allow it");
});

it("drops the words of whoever takes their agreement back while they show", async () => {
  const line = (id: string, speakerId: string, text: string) =>
    ({
      id,
      speakerId,
      speakerName: speakerId,
      startMs: 0,
      text,
    }) as MeetingLine;
  chat.api.meeting.mockResolvedValue([
    line("l1", "p1", "Hello."),
    line("l2", "p2", "My secret."),
  ]);
  const [ann, ben] = ["p1", "p2"].map((id) => ({ id, name: id }));
  const shown = (people: Recording["people"]) => {
    const recording = { id: "r1", audioUntil: null, people } as Recording;
    const draw = () => Transcript({ recording, members: [], onError: vi.fn() });
    return JSON.stringify(
      partsOf(drawn(draw)).map(({ props }) => props.children),
    );
  };
  shown([ann, ben]);
  await vi.advanceTimersByTimeAsync(0);
  expect(shown([ann, ben])).toContain("My secret.");
  expect(shown([ann])).not.toContain("My secret.");
  expect(shown([ann])).toContain("Hello.");

  const writeText = vi.fn(() => Promise.resolve());
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const recording = { id: "r1", audioUntil: null, people: [ann] } as Recording;
  const parts = partsOf(
    drawn(() => Transcript({ recording, members: [], onError: vi.fn() })),
  );
  parts.find(({ props }) => props.onClick)!.props.onClick!();
  expect(writeText).toHaveBeenCalledExactlyOnceWith("[0:00] p1: Hello.");
});

it("asks anew before it deletes a meeting, also after another one went away", () => {
  const meeting = (id: string) =>
    ({
      ...{ id, title: id, state: "RECORDING", people: [], mine: true },
      startedAt: "2026-12-30T10:00:00.000Z",
    }) as unknown as Recording;
  let items = [meeting("r1"), meeting("r2")];
  const nothing = () => undefined;
  const parts = () =>
    partsOf(
      drawn(() =>
        RecordingsDialog({
          ...{ items, members: [], isPrivate: false },
          ...{ onChange: nothing, onClose: nothing, onError: nothing },
        }),
      ),
    );
  const button = (text: string) =>
    parts().find(({ props }) => props.children === text);
  const openFirst = () =>
    parts().find(({ type }) => type === "button")!.props.onClick!();
  openFirst();
  button("Delete…")!.props.onClick!();
  expect(button("Delete sound and text")).toBeDefined();
  // Somebody else deleted it meanwhile.
  items = [meeting("r2")];
  openFirst();
  expect(button("Delete sound and text")).toBeUndefined();
  expect(button("Delete…")).toBeDefined();
});

it("says when there is nothing left to try again, and offers it no more", async () => {
  const item = {
    ...{ id: "r1", title: "Standup", state: "INCOMPLETE", mine: true },
    ...{ startedAt: "2026-12-22T10:00:00.000Z", people: [], vault: null },
    ...{ audioUntil: "2027-01-21T10:00:00.000Z" },
    problem: "A part couldn't be recorded.",
  } as unknown as Recording;
  const onChange = vi.fn();
  const parts = () =>
    partsOf(
      drawn(() =>
        RecordingsDialog({
          ...{ items: [item], members: [], isPrivate: false },
          ...{ onChange, onClose: vi.fn(), onError: vi.fn() },
        }),
      ),
    );
  const retry = () =>
    parts().find(({ props }) => props.children === "Try again");
  const said = () => JSON.stringify(parts().map(({ props }) => props.children));
  parts().find(({ type }) => type === "button")!.props.onClick!();

  chat.api.changeRecording.mockResolvedValueOnce(true);
  retry()!.props.onClick!();
  await vi.advanceTimersByTimeAsync(0);
  expect(retry()).toBeDefined();

  chat.api.changeRecording.mockResolvedValueOnce(false);
  retry()!.props.onClick!();
  await vi.advanceTimersByTimeAsync(0);
  expect(onChange).toHaveBeenCalledTimes(2);
  expect(retry()).toBeUndefined();
  expect(said()).toContain("There's nothing left to try again.");
});
