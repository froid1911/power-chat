/** What a window does with a message in the channel that it shows. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const call = vi.hoisted(() => ({ phase: "idle" }));
const play = vi.hoisted(() => vi.fn());
const sound = vi.hoisted(() => ({ on: true }));
/** The browser's locks: each held for a while. */
const held = vi.hoisted(() => new Map<string, number>());
vi.mock("./voice.js", () => ({ voice: { get: () => call } }));
vi.mock("./use-sound.js", async () => {
  const { createChimer } = await import("./sound.js");
  const hold = (turn: string, ms: number) => {
    if ((held.get(turn) ?? 0) > Date.now()) return Promise.resolve(false);
    held.set(turn, Date.now() + ms);
    return Promise.resolve(true);
  };
  return { canChime: () => sound.on, chimer: createChimer({ hold, play }) };
});
vi.mock("./push-browser.js", () => ({
  pushDevice: {
    fromPage: () => ({ hideText: false }),
    endpoint: () => Promise.resolve("https://push.example/phone"),
  },
}));
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useRef: (current: unknown) => ({ current }),
  useLayoutEffect: (run: () => void) => run(),
  useMemo: (make: () => unknown) => make(),
  useCallback: (it: unknown) => it,
}));

let handheld = true;
vi.stubGlobal(
  "window",
  Object.assign(new EventTarget(), {
    matchMedia: () => ({ matches: handheld }),
  }),
);
// Tapped once, a phone's page has the focus until another one gets it.
vi.stubGlobal(
  "document",
  Object.assign(new EventTarget(), { hidden: false, hasFocus: () => true }),
);
const { hushShown, useNews } = await import("./use-news.js");

beforeEach(() => {
  vi.useFakeTimers();
  play.mockClear();
  held.clear();
  handheld = true;
  sound.on = true;
});
afterEach(() => vi.useRealTimers());

let at = 0;
/** One comes in the open channel, two minutes after the last touch. */
const sounds = async (phase: string) => {
  call.phase = phase;
  const messageId = `m${++at}`;
  const tellNews = useNews({
    api: {} as never,
    address: null,
    driveId: null,
    active: false,
    open: () => undefined,
  });
  hushShown(messageId, false);
  tellNews(
    {
      place: "channel",
      serverId: "s",
      channelId: "c",
      messageId,
      name: "general",
      author: { id: "ann", name: "Ann", color: null },
      text: "lunch?",
      mention: true,
      count: 1,
    },
    true,
  );
  await vi.advanceTimersByTimeAsync(5_000);
  const { length } = play.mock.calls;
  play.mockClear();
  return length;
};

it("sounds in the open channel of a phone left alone in a call", async () => {
  expect(await sounds("connected")).toBe(1);
  expect(await sounds("reconnecting")).toBe(1);
});

it("stays as quiet as ever there without a call, and on a computer", async () => {
  for (const phase of ["idle", "connecting", "failed"]) {
    expect(await sounds(phase)).toBe(0);
  }
  handheld = false;
  expect(await sounds("connected")).toBe(0);
});

it("lets the push tell with the message sound off, once nobody is at the phone", async () => {
  call.phase = "connected";
  sound.on = false;
  // A message that a page asked for is not pushed to this phone any more.
  const mayTell = vi.fn(() => Promise.resolve(true));
  const tellNews = (active: boolean) =>
    useNews({
      api: { mayTell } as never,
      address: "0xme",
      driveId: null,
      active,
      open: () => undefined,
    });
  const elsewhere = {
    place: "channel" as const,
    serverId: "s",
    channelId: "other",
    messageId: "m",
    name: "other",
    author: { id: "ann", name: "Ann", color: null },
    text: "lunch?",
    mention: true,
    count: 1,
  };
  tellNews(false)(elsewhere, false);
  tellNews(false)(elsewhere, true);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(mayTell).not.toHaveBeenCalled();
  // They have the phone in hand and see the mark in the list, as ever.
  tellNews(true)(elsewhere, false);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(mayTell).toHaveBeenCalledTimes(1);
});
