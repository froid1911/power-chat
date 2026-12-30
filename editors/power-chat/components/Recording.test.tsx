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
}));
const chat = vi.hoisted(() => ({
  api: { recordings: vi.fn(), meeting: vi.fn() },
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

const { Transcript } = await import("./Recording.js");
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
  const recording = { id: "r1", audioUntil: null } as Recording;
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
