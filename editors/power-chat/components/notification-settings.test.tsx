/** The switch that hides who wrote and what, without a browser. */
import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ChatApi, PushSettings } from "../lib/api.js";
import type { PushBrowser, PushDevice } from "../lib/push.js";
import type * as PushKeeper from "../lib/push-keeper.js";

/** What the dialog keeps from one drawing to the next. */
const kept = vi.hoisted(() => ({
  at: 0,
  slots: [] as unknown[],
  /** How often the dialog was told to draw itself again. */
  redraws: 0,
}));
vi.mock("react", async (real) => {
  const slot = (first: unknown) => {
    const at = kept.at++;
    if (!(at in kept.slots))
      kept.slots[at] =
        typeof first === "function" ? (first as () => unknown)() : first;
    return at;
  };
  return {
    ...(await real<object>()),
    useState: (first: unknown) => {
      const at = slot(first);
      return [kept.slots[at], (next: unknown) => (kept.slots[at] = next)];
    },
    useRef: (first: unknown) => kept.slots[slot({ current: first })],
    useEffect: () => undefined,
    useMemo: (make: () => unknown) => make(),
    useSyncExternalStore: (
      subscribe: (redraw: () => void) => unknown,
      get: () => unknown,
    ) => {
      subscribe(() => kept.redraws++);
      return get();
    },
  };
});
const here = vi.hoisted(() => ({
  device: undefined as unknown as PushDevice,
  keeper: undefined as unknown as ReturnType<
    typeof PushKeeper.createPushKeeper
  >,
}));
vi.mock("../lib/push-browser.js", () => ({
  get pushDevice() {
    return here.device;
  },
  pushAsk: {
    answered: () => undefined,
    choosing: () => () => true,
    isAnswered: () => false,
  },
  get pushKeeper() {
    return here.keeper;
  },
  pushSupport: () => "ready",
  usePushHere: (api: ChatApi, serverId: string) => ({
    here: here.device.here(api, serverId),
    problem: null,
  }),
}));
vi.mock("../lib/use-sound.js", () => ({}));
vi.stubGlobal("window", {
  location: { pathname: "/d/chat" },
  matchMedia: () => ({ matches: false }),
});

const { createPushDevice } = await import("../lib/push.js");
const { createPushKeeper } = await import("../lib/push-keeper.js");
const { pushAttempts } = await import("../lib/push-attempts.js");
const { NotificationAsk } = await import("./NotificationAsk.js");
const { NotificationSettings } = await import("./NotificationSettings.js");
const { PushProblem } = await import("./PushProblem.js");

const ME = "0xme";
const settings = {
  publicKey: "key-1",
  level: "MENTIONS",
  chosen: true,
  mutedUntil: null,
  mutedChannels: [],
} as PushSettings;
const subscription = {
  endpoint: "https://push.example/1",
  keys: { p256dh: "p", auth: "a" },
};
const subscribe = vi.fn(() => Promise.resolve(subscription));
const current = vi.fn((): Promise<{ endpoint: string } | null> =>
  Promise.resolve(subscription),
);
const allows = vi.fn(() => true);
const pushSubscribe = vi.fn((_: { hideText: boolean }) =>
  Promise.resolve(true),
);
const pushUnsubscribe = vi.fn(() => Promise.resolve(true));
const api = {
  graphqlBase: "http://sb/graphql",
  pushSubscribe,
  pushSettings: () => Promise.resolve(settings),
  pushLevel: () => Promise.resolve(settings),
  pushUnsubscribe,
} as never;

type Drawn = ReactElement<{
  children?: ReactNode;
  label?: string;
  checked?: boolean;
  disabled?: boolean;
  onChange?: (on: boolean) => void;
  failure?: { message: string } | null;
  role?: string;
  onRetry?: () => void;
  onClick?: () => void;
}>;
const partsOf = (of: ReactNode): Drawn[] =>
  Children.toArray(of)
    .filter((one) => isValidElement(one))
    .map((one) => one as Drawn)
    .flatMap((one) => [one, ...partsOf(one.props.children)]);
const draw = () => {
  kept.at = 0;
  return partsOf(
    NotificationSettings({
      api,
      serverId: "s1",
      address: ME,
      channel: null,
      settings,
      hasVoice: false,
      onChange: () => undefined,
      onClose: () => undefined,
    }),
  );
};
/** The bar in the chat, for someone who hasn't chosen what to hear of. */
const drawBar = () => {
  kept.at = 0;
  return partsOf(
    NotificationAsk({
      api,
      serverId: "s1",
      address: ME,
      alone: false,
      settings: { ...settings, chosen: false },
      onChange: () => undefined,
    }),
  );
};
const switchOf = (label: string) =>
  draw().find(({ props }) => props.label === label)!.props;
const hiding = () => switchOf("Hide who wrote and what");
const onDevice = () => switchOf("Notifications on this device");
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const stored = () => here.device.get(api, "s1")?.hideText;

beforeEach(async () => {
  const items = new Map<string, string>();
  kept.slots = [];
  subscribe.mockClear();
  pushSubscribe.mockClear();
  pushUnsubscribe.mockClear();
  current.mockReset().mockResolvedValue(subscription);
  allows.mockReset().mockReturnValue(true);
  here.device = createPushDevice({
    browser: {
      support: () => "ready",
      allows,
      subscribe: pushAttempts.watch(subscribe),
      current,
      unsubscribe: () => Promise.resolve(null),
    } satisfies PushBrowser,
    storage: {
      getItem: (key) => items.get(key) ?? null,
      setItem: (key, value) => void items.set(key, value),
    },
  });
  here.keeper = createPushKeeper(here.device);
  await here.device.turnOn(api, {
    serverId: "s1",
    drivePath: "/d/chat",
    address: ME,
    publicKey: "key-1",
    hideText: false,
  });
});

it("stays as it was where it couldn't be saved", async () => {
  pushSubscribe.mockRejectedValueOnce(new Error("Network request failed"));
  hiding().onChange?.(true);
  await settle();
  expect(stored()).toBe(false);
  expect(hiding().checked).toBe(false);
  hiding().onChange?.(true);
  await settle();
  expect(stored()).toBe(true);
  expect(hiding().checked).toBe(true);
  pushSubscribe.mockRejectedValueOnce(new Error("Network request failed"));
  hiding().onChange?.(false);
  await settle();
  expect(hiding().checked).toBe(true);
});

it("is on once trying again has saved it", async () => {
  subscribe.mockRejectedValueOnce(new Error("push service error"));
  hiding().onChange?.(true);
  await settle();
  expect(hiding().checked).toBe(false);
  draw()
    .find(({ type }) => type === PushProblem)
    ?.props.onRetry?.();
  await settle();
  expect(pushSubscribe.mock.lastCall?.[0].hideText).toBe(true);
  expect(hiding().checked).toBe(true);
});

it("keeps the choice for when they are turned on", async () => {
  await here.device.turnOff(api, "s1");
  hiding().onChange?.(true);
  expect(hiding().checked).toBe(true);
  expect(pushSubscribe).toHaveBeenCalledTimes(1);
});

it("has the server do as it shows, also where only the answer was lost", async () => {
  hiding().onChange?.(true);
  await settle();
  const stop = here.keeper.watch(api, {
    serverId: "s1",
    address: ME,
    drivePath: "/d/chat",
  });
  await settle();
  pushSubscribe.mockRejectedValueOnce(new Error("Network request failed"));
  hiding().onChange?.(false);
  await settle();
  expect(pushSubscribe.mock.calls.at(-2)?.[0].hideText).toBe(false);
  expect(pushSubscribe.mock.lastCall?.[0].hideText).toBe(true);
  expect(hiding().checked).toBe(true);
  stop();
});

it("is still on in a dialog opened again, where only an open page notifies", async () => {
  await here.device.turnOff(api, "s1");
  subscribe.mockRejectedValueOnce(new Error("push service error"));
  hiding().onChange?.(true);
  onDevice().onChange?.(true);
  await settle();
  expect(here.device.here(api, "s1")).toBe("open-only");
  kept.slots = [];
  expect(hiding().checked).toBe(true);
  draw()
    .find(({ props }) => props.children === "Try again")
    ?.props.onClick?.();
  await settle();
  expect(pushSubscribe.mock.lastCall?.[0].hideText).toBe(true);
  expect(stored()).toBe(true);
});

it.each([null, "push service error"])(
  "stays on when what to hear of is chosen in the chat (%s)",
  async (failure) => {
    await here.device.turnOff(api, "s1");
    subscribe.mockRejectedValueOnce(new Error("push service error"));
    hiding().onChange?.(true);
    onDevice().onChange?.(true);
    await settle();
    kept.slots = [];
    if (failure) subscribe.mockRejectedValueOnce(new Error(failure));
    drawBar();
    drawBar()
      .find(({ props }) => props.children === "All messages")
      ?.props.onClick?.();
    await settle();
    expect(subscribe).toHaveBeenCalledTimes(3);
    expect(here.device.fromPage(api, "s1", ME)).toEqual({ hideText: true });
    if (!failure) expect(stored()).toBe(true);
  },
);

it("keeps what is chosen while the browser allows none", async () => {
  allows.mockReturnValue(false);
  hiding().onChange?.(true);
  expect(hiding().checked).toBe(true);
  expect(stored()).toBe(true);
  // The browser's question was closed, and is answered the second time.
  subscribe.mockRejectedValueOnce(
    new Error("Permission to show notifications wasn't given."),
  );
  onDevice().onChange?.(true);
  await settle();
  expect(hiding().checked).toBe(true);
  allows.mockReturnValue(true);
  allows.mockReturnValueOnce(false);
  onDevice().onChange?.(true);
  await settle();
  expect(pushSubscribe).toHaveBeenCalledTimes(2);
  expect(pushSubscribe.mock.lastCall?.[0].hideText).toBe(true);
  expect(stored()).toBe(true);
});

it("says what went wrong, and can be tried again, when a renewal works", async () => {
  const stop = here.keeper.watch(api, {
    serverId: "s1",
    address: ME,
    drivePath: "/d/chat",
  });
  await settle();
  const message = "Registration failed - push service error";
  subscribe.mockRejectedValueOnce(new Error(message));
  hiding().onChange?.(true);
  await settle();
  expect(pushSubscribe.mock.lastCall?.[0].hideText).toBe(false);
  const parts = draw();
  const problem = parts.find(({ type }) => type === PushProblem)!.props;
  expect(problem.failure?.message).toBe(message);
  expect(parts.some(({ props }) => props.role === "alert")).toBe(false);
  problem.onRetry?.();
  await settle();
  expect(stored()).toBe(true);
  stop();
});

it("draws again when a renewal ends, though it fails with the same words", async () => {
  const renew = pushAttempts.watch(() =>
    Promise.reject(new Error("Registration failed - push service error")),
  );
  await renew().catch(() => undefined);
  draw();
  const again = renew().catch(() => undefined);
  const before = kept.redraws;
  await again;
  expect(kept.redraws).toBeGreaterThan(before);
});

it("has the server hear of it soon when they were turned off offline", async () => {
  const stop = here.keeper.watch(api, {
    serverId: "s1",
    address: ME,
    drivePath: "/d/chat",
  });
  await settle();
  pushUnsubscribe.mockRejectedValueOnce(new Error("Network request failed"));
  onDevice().onChange?.(false);
  await settle();
  expect(onDevice().checked).toBe(false);
  expect(pushUnsubscribe).toHaveBeenCalledTimes(2);
  stop();
});

it("can be turned on again while the server has yet to answer that they are off", async () => {
  let answer = () => {};
  pushUnsubscribe.mockImplementationOnce(
    () => new Promise((resolve) => (answer = () => resolve(true))),
  );
  onDevice().onChange?.(false);
  await settle();
  expect(pushUnsubscribe).toHaveBeenCalledTimes(1);
  expect(onDevice()).toMatchObject({ checked: false, disabled: false });
  onDevice().onChange?.(true);
  await settle();
  expect(onDevice()).toMatchObject({ checked: true, disabled: false });
  // The server may have done the older one last: it is told once more.
  const before = pushSubscribe.mock.calls.length;
  answer();
  await settle();
  expect(pushSubscribe.mock.calls.length).toBeGreaterThan(before);
  expect(onDevice().checked).toBe(true);
});

it("takes the warning back once turning them on has saved them", async () => {
  const target = { serverId: "s1", address: ME, drivePath: "/d/chat" };
  current.mockResolvedValue(null);
  subscribe.mockRejectedValueOnce(new Error("push service error"));
  const stop = here.keeper.watch(api, target);
  await settle();
  expect(here.keeper.problem(api, target)).toBe("push service error");
  hiding().onChange?.(true);
  await settle();
  expect(here.keeper.problem(api, target)).toBeNull();
  stop();
});
