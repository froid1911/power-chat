/** What a window does with a message in the channel that it shows. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const call = vi.hoisted(() => ({ phase: "idle" }));
const play = vi.hoisted(() => vi.fn());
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
  return { canChime: () => true, chimer: createChimer({ hold, play }) };
});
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
