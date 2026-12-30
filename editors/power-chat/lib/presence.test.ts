/** How often an opening page reports itself. React is a small stand-in here. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const react = vi.hoisted(() => {
  type Slot = { value?: unknown; deps?: unknown[]; end?: () => void };
  let slots: Slot[] = [];
  let at = 0;
  let due: Array<() => void> = [];
  let draw = (): void => undefined;
  let drawing: ReturnType<typeof setTimeout> | undefined;
  const slot = (first: () => unknown) => {
    const known = slots[at++];
    if (known) return known;
    const made: Slot = { value: first() };
    slots.push(made);
    return made;
  };
  const again = () => {
    // As React does: what the effects started goes on before the next draw.
    drawing ??= setTimeout(() => {
      drawing = undefined;
      draw();
    }, 0);
  };
  const useEffect = (run: () => (() => void) | void, deps?: unknown[]) => {
    const mine = slot(() => undefined);
    const same = deps && mine.deps?.every((d, i) => Object.is(d, deps[i]));
    if (same) return;
    mine.deps = deps;
    due.push(() => {
      mine.end?.();
      mine.end = run() ?? undefined;
    });
  };
  return {
    context: {} as Record<string, unknown>,
    again,
    show(hook: () => void) {
      draw = () => {
        at = 0;
        hook();
        const effects = due;
        due = [];
        for (const effect of effects) effect();
      };
      draw();
    },
    close() {
      clearTimeout(drawing);
      drawing = undefined;
      for (const { end } of slots) end?.();
      slots = [];
    },
    hooks: {
      useEffect,
      useLayoutEffect: useEffect,
      useRef: (current: unknown) => slot(() => ({ current })).value,
      useState: (first: unknown) => {
        const mine = slot(() =>
          typeof first === "function" ? (first as () => unknown)() : first,
        );
        const set = (next: unknown) => {
          const now =
            typeof next === "function"
              ? (next as (known: unknown) => unknown)(mine.value)
              : next;
          if (Object.is(now, mine.value)) return;
          mine.value = now;
          again();
        };
        return [mine.value, set];
      },
      useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
    },
  };
});
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...react.hooks,
  useContext: () => react.context,
}));

const page = Object.assign(new EventTarget(), {
  hidden: false,
  hasFocus: (): boolean => true,
});
const win = Object.assign(new EventTarget(), {
  matchMedia: () => ({ matches: false }),
});
vi.stubGlobal("document", page);
vi.stubGlobal("window", win);
const { usePresence } = await import("./chat.js");

const heartbeat = vi.fn((_beat: { active?: boolean; leaving?: boolean }) =>
  Promise.resolve([]),
);
const beats = () => heartbeat.mock.calls.map(([beat]) => beat.active);
const settle = () => vi.advanceTimersByTimeAsync(10);
const connect = (connected: boolean) => {
  react.context = { ...react.context, connected };
  react.again();
  return settle();
};
const open = () => {
  react.context = {
    api: { heartbeat },
    me: { id: "0x1", name: "Ann", color: "" },
    serverId: "s1",
    features: null,
    connected: false,
    hub: { on: () => () => undefined },
  };
  react.show(() => void usePresence());
};

beforeEach(() => {
  vi.useFakeTimers();
  heartbeat.mockClear();
  page.hasFocus = () => true;
});
afterEach(() => {
  react.close();
  vi.useRealTimers();
});

it("says once that it is in use as it opens, and again when connected", async () => {
  open();
  await vi.advanceTimersByTimeAsync(0);
  // At once: who is online and a quiet phone don't wait for the stream.
  expect(beats()).toEqual([true]);
  await connect(true);
  expect(beats()).toEqual([true, true]);
  // After a break, too.
  await connect(false);
  await connect(true);
  expect(beats()).toEqual([true, true, true, true]);
});

it("isn't in use when it opens behind others, until someone comes", async () => {
  page.hasFocus = () => false;
  open();
  await settle();
  expect(beats()).toEqual([false]);
  page.hasFocus = () => true;
  win.dispatchEvent(new Event("pointerdown"));
  await settle();
  expect(beats()).toEqual([false, true]);
});

it("takes it back at once when the focus went while it was drawn", async () => {
  const focus = [true];
  page.hasFocus = () => focus.pop() ?? false;
  open();
  await settle();
  expect(beats().at(-1)).toBe(false);
});
