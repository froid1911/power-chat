import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { hasFocus, isInFront, useActive } from "./active.js";
import type { ChatMessage } from "./api.js";
import { draw } from "./test-draw.js";
import { newestShown, type OnScreen, useReadMarks } from "./use-read-marks.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./test-draw.js")).hooks,
}));

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const at = (minute: number) => `2026-12-30T10:0${minute}:00.000Z`;

function reader(given: { openId?: string | null; soonMs?: number } = {}) {
  const markRead = vi.fn<(id: string, upTo: string) => void>();
  /** How far down it showed with each mark. */
  const seen: (string | null)[] = [];
  const refresh = vi.fn(() => Promise.resolve());
  let marks!: ReturnType<typeof useReadMarks>;
  const screen = draw(
    (props: Parameters<typeof useReadMarks>[0]) => {
      marks = useReadMarks(props);
      return null;
    },
    {
      ...{ openId: "a", hasNews: false, active: true },
      markRead: (id: string, upTo: string, seenTo: string | null) => {
        markRead(id, upTo);
        seen.push(seenTo);
      },
      ...given,
    },
  );
  return {
    ...{ markRead, seen, refresh, change: screen.change, end: screen.end },
    shows: (upTo: string | null, more: Partial<OnScreen> = {}) =>
      marks.onShown({
        ...{ id: "a", upTo, seenTo: upTo, atEnd: true, refresh },
        ...more,
      }),
    loads: () => marks.onShown(null),
    read: (id: string, upTo: string, atOnce?: boolean) =>
      marks.read(id, upTo, atOnce),
  };
}

it("marks a channel up to what it shows, and not before it shows", () => {
  const { markRead, loads, shows, change } = reader();
  loads();
  vi.advanceTimersByTime(10_000);
  expect(markRead).not.toHaveBeenCalled();
  shows(at(1));
  expect(markRead.mock.calls).toEqual([["a", at(1)]]);
  // What comes once another is open stays unread.
  change({ openId: "b" });
  vi.advanceTimersByTime(10_000);
  expect(markRead).toHaveBeenCalledTimes(1);
});

it("leaves a channel unread that was left before it showed", () => {
  const { markRead, loads, change } = reader();
  loads();
  change({ openId: "b" });
  vi.advanceTimersByTime(10_000);
  expect(markRead).not.toHaveBeenCalled();
});

it("marks a burst once, and before another channel opens", () => {
  const { markRead, shows, read, change } = reader();
  shows(at(1));
  expect(read("a", at(2))).toBe(true);
  shows(at(2));
  expect(read("a", at(3))).toBe(true);
  shows(at(3));
  expect(markRead).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1_500);
  expect(markRead.mock.calls.slice(1)).toEqual([["a", at(3)]]);
  read("a", at(4));
  change({ openId: "b" });
  expect(markRead).toHaveBeenLastCalledWith("a", at(4));
  vi.advanceTimersByTime(10_000);
  expect(markRead).toHaveBeenCalledTimes(3);
});

it("marks a mention at once, however lively the channel is", () => {
  const { markRead, shows, read } = reader();
  shows(at(1));
  read("a", at(2));
  vi.advanceTimersByTime(1_000);
  expect(read("a", at(3), true)).toBe(true);
  shows(at(3));
  expect(markRead.mock.calls.slice(1)).toEqual([["a", at(3)]]);
  // The burst before it is marked with it, and what follows waits again.
  vi.advanceTimersByTime(1_000);
  read("a", at(4));
  expect(markRead).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(1_500);
  expect(markRead.mock.calls.slice(2)).toEqual([["a", at(4)]]);
});

it("takes no message as read that doesn't show to anyone", () => {
  const { shows, read, change, loads, markRead } = reader();
  expect(read("a", at(2))).toBe(false);
  shows(at(1), { atEnd: false });
  expect(read("a", at(2))).toBe(false);
  shows(at(1));
  expect(read("b", at(2))).toBe(false);
  change({ active: false });
  shows(at(2));
  expect(read("a", at(2))).toBe(false);
  expect(markRead.mock.calls).toEqual([["a", at(1)]]);
  // They are back.
  change({ active: true });
  expect(markRead).toHaveBeenLastCalledWith("a", at(2));
  loads();
  expect(read("a", at(3))).toBe(false);
});

it("asks for what is counted but doesn't show, without end to neither", () => {
  const { shows, change, refresh, markRead } = reader();
  shows(at(1));
  change({ hasNews: true });
  expect(refresh).not.toHaveBeenCalled();
  vi.advanceTimersByTime(5_000);
  expect(refresh).toHaveBeenCalledTimes(1);
  shows(at(2));
  vi.advanceTimersByTime(1_500);
  expect(markRead).toHaveBeenLastCalledWith("a", at(2));
  vi.advanceTimersByTime(60_000);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("asks again while what is missing couldn't be loaded, and not after they left", async () => {
  const { shows, change, refresh } = reader({ soonMs: 0 });
  refresh.mockRejectedValueOnce(new Error("offline"));
  shows(at(1));
  // The number stays the whole time: the server counts one that isn't here.
  change({ hasNews: true });
  await vi.advanceTimersByTimeAsync(5_000);
  expect(refresh).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(refresh).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(refresh).toHaveBeenCalledTimes(2);

  change({ hasNews: false });
  let fail = (_: Error): void => undefined;
  refresh.mockReturnValueOnce(new Promise((_, no) => (fail = no)));
  change({ hasNews: true });
  await vi.advanceTimersByTimeAsync(5_000);
  expect(refresh).toHaveBeenCalledTimes(3);
  change({ openId: null });
  fail(new Error("offline"));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(refresh).toHaveBeenCalledTimes(3);
});

it("marks it again where the first mark got lost", () => {
  for (const soonMs of [1_500, 0]) {
    const { shows, change, markRead } = reader({ soonMs });
    shows(at(1));
    vi.advanceTimersByTime(30_000);
    change({ hasNews: true });
    expect(markRead.mock.calls).toEqual([
      ["a", at(1)],
      ["a", at(1)],
    ]);
  }
});

it("leaves five seconds between two marks for the same count", () => {
  const { shows, change, markRead } = reader();
  shows(at(1));
  vi.advanceTimersByTime(1_000);
  change({ hasNews: true });
  // They look away and back.
  change({ active: false });
  change({ active: true });
  vi.advanceTimersByTime(3_999);
  expect(markRead).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1);
  expect(markRead).toHaveBeenCalledTimes(2);
});

it("marks nothing while nobody uses the window", () => {
  const { shows, change, markRead } = reader({ soonMs: 0 });
  change({ active: false, hasNews: true });
  shows(at(1));
  vi.advanceTimersByTime(60_000);
  expect(markRead).not.toHaveBeenCalled();
  // Back: the view says again what it shows, and that is one mark.
  change({ active: true });
  shows(at(1));
  expect(markRead.mock.calls).toEqual([["a", at(1)]]);
});

it("marks nothing where nothing is open", () => {
  const { shows, read, markRead, refresh } = reader({ openId: null });
  shows(at(1));
  read("a", at(2));
  vi.advanceTimersByTime(60_000);
  expect(markRead).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
});

it("sends a lost mark again once they are back from further up", () => {
  const { shows, change, markRead } = reader();
  shows(at(5));
  shows(at(1), { atEnd: false });
  change({ hasNews: true });
  vi.advanceTimersByTime(20_000);
  expect(markRead).toHaveBeenCalledTimes(1);
  shows(at(5));
  vi.advanceTimersByTime(5_000);
  expect(markRead.mock.calls).toEqual([
    ["a", at(5)],
    ["a", at(5)],
  ]);
});

it("never goes back behind what was marked already", () => {
  const { shows, read, change, markRead } = reader({ soonMs: 0 });
  shows(at(5));
  // Written earlier, and told of late: the list has counted it.
  expect(read("a", at(4))).toBe(true);
  shows(at(1), { atEnd: false });
  vi.advanceTimersByTime(10_000);
  change({ active: false });
  change({ active: true });
  expect(markRead.mock.calls.map(([, upTo]) => upTo)).toEqual([
    at(5),
    at(5),
    at(5),
  ]);
});

it("marks up to the latest of a burst, in whatever order it is told of them", () => {
  const { shows, read, markRead } = reader();
  shows(at(1));
  expect(read("a", at(5))).toBe(true);
  vi.advanceTimersByTime(1_000);
  expect(read("a", at(4))).toBe(true);
  vi.advanceTimersByTime(1_500);
  expect(markRead.mock.calls).toEqual([
    ["a", at(1)],
    ["a", at(5)],
  ]);
});

it("lets what is further down wait while someone reads further up", () => {
  const { shows, change, refresh, markRead } = reader();
  shows(at(1), { atEnd: false });
  change({ hasNews: true });
  vi.advanceTimersByTime(60_000);
  expect(markRead).toHaveBeenCalledTimes(1);
  expect(refresh).not.toHaveBeenCalled();
});

it("says with each mark how far down it shows, or that there is more", () => {
  const { shows, read, seen, markRead } = reader({ soonMs: 0 });
  shows(at(1), { atEnd: false });
  shows(at(2), { seenTo: at(3) });
  // What one writes marks nothing.
  shows(at(2), { seenTo: at(4) });
  read("a", at(5));
  expect(markRead.mock.calls.map(([, upTo]) => upTo)).toEqual([
    at(1),
    at(2),
    at(5),
  ]);
  expect(seen).toEqual([null, at(3), at(5)]);
});

it("marks at once where the count is on show", () => {
  const { shows, read, markRead } = reader({ soonMs: 0 });
  shows(at(1));
  read("a", at(2));
  shows(at(2));
  expect(markRead.mock.calls.map(([, upTo]) => upTo)).toEqual([at(1), at(2)]);
});

it("goes by the newest message of others, and never by this browser's time", () => {
  const said = (minute: number, authorId: string, more = {}) =>
    ({ createdAt: at(minute), authorId, ...more }) as ChatMessage;
  const all = [
    said(3, "ben"),
    said(2, "ben"),
    said(4, "me"),
    said(8, "me", { pending: true }),
    said(9, "me", { failed: true }),
  ];
  expect(newestShown(all, "me")).toBe(at(3));
  expect(newestShown(all.slice(2), "me")).toBe(at(4));
  expect(newestShown(all.slice(3), "me")).toBeNull();
  expect(newestShown(all, null)).toBe(at(4));
});

it("leaves the chat unread behind Connect's dialog for a file from the computer", () => {
  const ph: { modal?: { type: string } } = {};
  const page = Object.assign(new EventTarget(), {
    ph,
    matchMedia: () => ({ matches: false }),
  });
  vi.stubGlobal("window", page);
  vi.stubGlobal(
    "document",
    Object.assign(new EventTarget(), { hidden: false, hasFocus: () => true }),
  );
  const show = (type?: string) => {
    ph.modal = type ? { type } : undefined;
    page.dispatchEvent(new Event("ph:modalUpdated"));
  };
  // The app was started with the file: the dialog is there before the chat.
  show("openFileDocuments");
  const markRead = vi.fn();
  const refresh = () => Promise.resolve();
  let marks!: ReturnType<typeof useReadMarks>;
  const screen = draw(() => {
    const active = useActive();
    marks = useReadMarks({ openId: "a", hasNews: true, active, markRead });
    return null;
  }, {});
  const upTo = at(1);
  marks.onShown({ id: "a", upTo, seenTo: upTo, atEnd: true, refresh });
  page.dispatchEvent(new Event("pointerdown"));
  vi.advanceTimersByTime(30_000);
  expect(marks.read("a", at(2))).toBe(false);
  expect(markRead).not.toHaveBeenCalled();
  // News is told of as in a window that nobody looks at.
  expect([isInFront(), hasFocus()]).toEqual([false, false]);

  // An import goes on to another drive: the chat still shows for a moment.
  show();
  vi.advanceTimersByTime(900);
  expect(markRead).not.toHaveBeenCalled();
  // Cancelled, the chat is what they look at.
  vi.advanceTimersByTime(200);
  expect(markRead).toHaveBeenCalledWith("a", at(1), at(1));
  // What they open themselves changes nothing.
  show("addDrive");
  expect([isInFront(), hasFocus()]).toEqual([true, true]);
  expect(marks.read("a", at(3))).toBe(true);
  screen.end();
});
