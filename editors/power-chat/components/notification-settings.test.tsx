/** The switch that hides who wrote and what, without a browser. */
import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ChatApi, PushSettings } from "../lib/api.js";
import type { PushBrowser } from "../lib/push.js";

/** What the dialog keeps from one drawing to the next. */
const kept = vi.hoisted(() => ({ at: 0, slots: [] as unknown[] }));
vi.mock("react", async (real) => {
  const slot = (first: unknown) => {
    const at = kept.at++;
    if (!(at in kept.slots))
      kept.slots[at] = typeof first === "function" ? first() : first;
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
  };
});
const here = vi.hoisted(() => ({
  device: undefined as unknown as import("../lib/push.js").PushDevice,
}));
vi.mock("../lib/push-browser.js", () => ({
  get pushDevice() {
    return here.device;
  },
  pushAsk: { answered: () => undefined },
  pushKeeper: { changed: () => undefined },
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
const pushSubscribe = vi.fn((_: { hideText: boolean }) =>
  Promise.resolve(true),
);
const api = { graphqlBase: "http://sb/graphql", pushSubscribe } as never;

type Drawn = ReactElement<{
  children?: ReactNode;
  label?: string;
  checked?: boolean;
  onChange?: (on: boolean) => void;
  onRetry?: () => void;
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
const hiding = () =>
  draw().find(({ props }) => props.label === "Hide who wrote and what")!.props;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const stored = () => here.device.get(api, "s1")?.hideText;

beforeEach(async () => {
  const items = new Map<string, string>();
  kept.slots = [];
  subscribe.mockClear();
  pushSubscribe.mockClear();
  here.device = createPushDevice({
    browser: {
      support: () => "ready",
      allows: () => true,
      subscribe,
      current: () => Promise.resolve(subscription),
      unsubscribe: () => Promise.resolve(null),
    } satisfies PushBrowser,
    storage: {
      getItem: (key) => items.get(key) ?? null,
      setItem: (key, value) => void items.set(key, value),
    },
  });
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
  await here.device.turnOff(
    {
      ...(api as object),
      pushUnsubscribe: () => Promise.resolve(true),
    } as never,
    "s1",
  );
  hiding().onChange?.(true);
  expect(hiding().checked).toBe(true);
  expect(pushSubscribe).toHaveBeenCalledTimes(1);
});
