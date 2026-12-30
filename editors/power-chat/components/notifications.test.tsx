/** What the bar and the bell's dialog keep of what someone chose. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatApi, PushLevel, PushSettings } from "../lib/api.js";
import { type PushApi, type PushBrowser } from "../lib/push.js";
import { draw, type Drawn, nameOf } from "../lib/test-draw.js";

const browser = vi.hoisted(() => ({
  support: () => "ready" as const,
  allows: vi.fn<() => boolean>(),
  subscribe: vi.fn<PushBrowser["subscribe"]>(),
  current: () => Promise.resolve(null),
  unsubscribe: () => Promise.resolve(null),
}));
const saveAgain = vi.hoisted(() => vi.fn());
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
vi.mock("../lib/push-browser.js", async () => {
  const { createPushDevice } = await import("../lib/push.js");
  const { createPushAsk } = await import("../lib/push-ask.js");
  const stored = new Map<string, string>();
  const storage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  };
  const pushDevice = createPushDevice({ browser, storage });
  return {
    ...{ pushDevice, pushAsk: createPushAsk(storage) },
    pushKeeper: {
      ...{ changed: () => undefined, saved: () => undefined },
      saveAgain,
    },
    pushSupport: browser.support,
    usePushHere: (api: PushApi, serverId: string) => ({
      ...{ here: pushDevice.here(api, serverId), problem: null },
    }),
  };
});
vi.stubGlobal("window", {
  location: { pathname: "/d/chat" },
  addEventListener: () => undefined,
  matchMedia: () => ({ matches: false }),
});
vi.stubGlobal("document", { activeElement: null });

const { NotificationAsk } = await import("./NotificationAsk.js");
const { NotificationSettings } = await import("./NotificationSettings.js");
const { pushAsk, pushDevice } = await import("../lib/push-browser.js");

const ME = "0xme";
const start: PushSettings = {
  ...{ publicKey: "key", level: "MENTIONS", chosen: false },
  ...{ mutedUntil: null, mutedChannels: [] },
};
const noPush = new Error("push service error");
let chats = 0;

/** Somebody in a chat of their own, and what the server knows of them. */
const setUp = () => {
  const serverId = `s${++chats}`;
  let settings = start;
  const api = {
    graphqlBase: "http://sb/graphql",
    pushSettings: vi.fn(() => Promise.resolve(settings)),
    pushSubscribe: vi.fn(() => Promise.resolve(true)),
    pushUnsubscribe: () => Promise.resolve(true),
    pushLevel: vi.fn((_: string, level: PushLevel) =>
      Promise.resolve((settings = { ...settings, level, chosen: true })),
    ),
  };
  const shared = { ...{ serverId, address: ME }, api: api as never as ChatApi };
  const turnOn = (hideText: boolean) =>
    pushDevice.turnOn(shared.api, {
      ...{ serverId, address: ME, publicKey: "key" },
      ...{ drivePath: "/d/chat", hideText },
    });
  const show = (component: unknown, more: object) => {
    const view = draw(component, {
      ...{ ...shared, ...more },
      onChange: (now: PushSettings) => void view.change({ settings: now }),
    });
    return {
      ...view,
      bar: () => view.find((each) => nameOf(each) === "Bar")?.props,
      button: (label: string) =>
        view.find(({ props }) => props.children === label)!.props as {
          onClick: () => void;
        },
      level: (label: string) => {
        const [input] = view
          .now()
          .filter(({ type }) => type === "label")
          .map(({ props }) => props.children as Drawn[])
          .find(([, name]) => name.props.children === label)!;
        return input.props as { onChange: () => void };
      },
      hides: () =>
        view.find(({ props }) => props.label === "Hide who wrote and what")!
          .props as {
          checked: boolean;
          disabled: boolean;
          onChange: (hide: boolean) => void;
        },
    };
  };
  return {
    ...{ api, turnOn },
    hidden: () => pushDevice.fromPage(shared.api, serverId, ME)?.hideText,
    ask: (more: object = {}) =>
      show(NotificationAsk, {
        ...{ alone: false, settings: start, otherwise: <i id="other" /> },
        ...more,
      }),
    dialog: (known: PushSettings | null = start) =>
      show(NotificationSettings, {
        ...{ channel: null, hasVoice: false, onClose: () => undefined },
        settings: known,
      }),
  };
};
const settled = () => new Promise((done) => setTimeout(done, 0));

beforeEach(() => {
  browser.allows.mockReset().mockReturnValue(true);
  browser.subscribe.mockReset().mockResolvedValue({ endpoint: "https://p/1" });
});

describe("the bar that asks", () => {
  it("leaves its place to another only where it has nothing to ask", async () => {
    const me = setUp();
    const { bar, button, now, end } = me.ask();
    const other = () => now().some(({ props }) => props.id === "other");
    expect([!!bar(), other()]).toEqual([true, false]);
    button("All messages").onClick();
    await settled();
    (bar()!.onClose as () => void)();
    // Not in the same visit either.
    expect([!!bar(), other()]).toEqual([false, false]);
    end();
    // Whoever answered another time has nothing left to be asked.
    const again = setUp();
    pushAsk.answered(ME, `s${chats}`, "turn-on");
    for (const alone of [true, false]) {
      const { bar, find } = again.ask({ alone });
      expect(bar()).toBeUndefined();
      expect(find(({ props }) => props.id === "other")).toBeDefined();
    }
  });

  it("asks first, also of somebody who is alone in the chat so far", () => {
    const { bar, find, change } = setUp().ask({ alone: true });
    const other = () => find(({ props }) => props.id === "other");
    expect([bar(), other()]).toEqual([undefined, undefined]);
    change({ alone: false });
    expect([!!bar(), other()]).toEqual([true, undefined]);
  });

  it("shows no other while it doesn't know yet whether to ask", () => {
    const { bar, find } = setUp().ask({ settings: null });
    expect(bar()).toBeUndefined();
    expect(find(({ props }) => props.id === "other")).toBeUndefined();
  });

  it("says that they are on only as long as they are", async () => {
    const me = setUp();
    const { bar, button, change } = me.ask();
    button("All messages").onClick();
    await settled();
    expect(bar()?.title).toBe("Notifications are on here");
    expect(bar()?.text).toContain("all messages");
    const quiet = { ...start, chosen: true, level: "NOTHING" };
    change({ settings: quiet });
    expect(bar()).toBeUndefined();
    change({ settings: { ...quiet, level: "MENTIONS" } });
    expect(bar()?.text).toContain("mentions and replies");
    browser.allows.mockReturnValue(false);
    expect(bar()).toBeUndefined();
  });

  it("keeps the choice where only an open page can notify", async () => {
    const me = setUp();
    browser.subscribe.mockRejectedValue(noPush);
    const { bar, button } = me.ask();
    button("All messages").onClick();
    await settled();
    expect(me.api.pushLevel).toHaveBeenCalledWith(expect.anything(), "ALL");
    expect(bar()?.title).not.toBe("Notifications are on here");
    expect(bar()?.text).toBeTruthy();
  });

  it("keeps none where the browser wasn't allowed to", async () => {
    const me = setUp();
    browser.subscribe.mockRejectedValue(new Error("not given"));
    browser.allows.mockReturnValue(false);
    const { bar, button } = me.ask();
    button("All messages").onClick();
    await settled();
    expect(me.api.pushLevel).not.toHaveBeenCalled();
    expect(bar()).toBeDefined();
  });

  it("stays as it is while it saves", async () => {
    const me = setUp();
    const { bar, button, now } = me.ask();
    me.api.pushLevel.mockReturnValue(new Promise(() => undefined));
    button("All messages").onClick();
    await settled();
    now();
    expect(bar()?.title).toBe("Get notified when someone writes?");
  });

  it("is through with an error once they are on all the same", async () => {
    const me = setUp();
    browser.subscribe.mockRejectedValueOnce(noPush);
    const { bar, button } = me.ask();
    button("All messages").onClick();
    await settled();
    expect(bar()).toBeDefined();
    await me.turnOn(false);
    expect(bar()).toBeUndefined();
  });

  it("keeps an error about the level until one is chosen", async () => {
    const me = setUp();
    const { bar, button, change } = me.ask();
    me.api.pushLevel.mockRejectedValueOnce(new Error("No connection"));
    button("All messages").onClick();
    await settled();
    expect(bar()?.text).toBe("No connection");
    change({ settings: { ...start, chosen: true } });
    expect(bar()).toBeUndefined();
  });

  /** A press on "All messages", and then the browser's late refusal. */
  const askSlowly = async () => {
    const me = setUp();
    let refuse = (_: Error) => {};
    browser.subscribe.mockReturnValueOnce(
      new Promise((_, reject) => (refuse = reject)),
    );
    const view = me.ask();
    view.button("All messages").onClick();
    await settled();
    const fail = async () => {
      refuse(noPush);
      await settled();
    };
    return { me, view, fail };
  };

  it("gives way to a choice under the bell while the browser is silent", async () => {
    const { me, view, fail } = await askSlowly();
    expect(view.bar()).toBeDefined();
    me.dialog().level("Nothing").onChange();
    await settled();
    view.change({ settings: await me.api.pushSettings() });
    expect(view.bar()).toBeUndefined();
    await fail();
    expect(me.api.pushLevel.mock.calls.map(([, level]) => level)).toEqual([
      "NOTHING",
    ]);
    expect(view.bar()).toBeUndefined();
  });

  it("gives way to it, too, once another channel is open", async () => {
    const { me, view, fail } = await askSlowly();
    view.end();
    me.dialog().level("Nothing").onChange();
    await settled();
    await fail();
    expect(me.api.pushLevel.mock.calls.map(([, level]) => level)).toEqual([
      "NOTHING",
    ]);
  });

  it("goes by the last answer, also one given in another channel", async () => {
    const { me, view, fail } = await askSlowly();
    view.end();
    browser.subscribe.mockRejectedValue(noPush);
    me.ask().button("Only mentions and replies").onClick();
    await settled();
    await fail();
    expect(me.api.pushLevel.mock.calls.map(([, level]) => level)).toEqual([
      "MENTIONS",
    ]);
  });

  it("hides who wrote and what where the bell's dialog was told to", async () => {
    const me = setUp();
    me.dialog().hides().onChange(true);
    me.ask().button("All messages").onClick();
    await settled();
    expect(me.hidden()).toBe(true);
  });

  it("has the server told again where it didn't hear what to hide", async () => {
    const me = setUp();
    let answer = (_: boolean) => {};
    me.api.pushSubscribe
      .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
      .mockRejectedValueOnce(new Error("No connection"));
    const { bar, button } = me.ask();
    button("All messages").onClick();
    await settled();
    me.dialog().hides().onChange(true);
    saveAgain.mockClear();
    answer(true);
    await settled();
    expect(bar()?.text).toBe("No connection");
    expect(me.hidden()).toBe(true);
    expect(saveAgain).toHaveBeenCalledTimes(1);
  });

  it("goes on hiding who wrote and what", async () => {
    const me = setUp();
    browser.subscribe.mockRejectedValue(noPush);
    await me.turnOn(true).catch(() => undefined);
    const { button } = me.ask();
    button("All messages").onClick();
    await settled();
    expect(me.hidden()).toBe(true);
  });
});

describe("the switch that hides who wrote and what", () => {
  it("is on where only an open page notifies and hides it", async () => {
    const me = setUp();
    browser.subscribe.mockRejectedValue(noPush);
    await me.turnOn(true).catch(() => undefined);
    const { hides, button } = me.dialog();
    expect(hides().checked).toBe(true);
    button("Try again").onClick();
    await settled();
    expect(me.hidden()).toBe(true);
    expect(hides().checked).toBe(true);
  });

  it("waits until the settings are there, without which nothing is saved", async () => {
    const me = setUp();
    await me.turnOn(false);
    const { hides } = me.dialog(null);
    expect(hides().disabled).toBe(true);
    await settled();
    expect(hides().disabled).toBe(false);
    hides().onChange(true);
    await settled();
    expect(me.hidden()).toBe(true);
    expect(hides().checked).toBe(true);
  });

  it("holds what was chosen while the browser blocked them", async () => {
    const me = setUp();
    await me.turnOn(false);
    browser.allows.mockReturnValue(false);
    const { hides } = me.dialog();
    hides().onChange(true);
    browser.allows.mockReturnValue(true);
    expect(hides().checked).toBe(true);
    expect(me.hidden()).toBe(true);
  });

  it("goes back when that couldn't be saved", async () => {
    const me = setUp();
    await me.turnOn(false);
    const { hides } = me.dialog();
    me.api.pushSubscribe.mockRejectedValue(new Error("No connection"));
    hides().onChange(true);
    await settled();
    expect(me.hidden()).toBe(false);
    expect(hides().checked).toBe(false);
  });

  it("says beside it why that couldn't be saved, not below all the rest", async () => {
    const me = setUp();
    await me.turnOn(false);
    const { hides, level, now } = me.dialog();
    /** What stands between the switch and the sounds, and at the end. */
    const said = () => {
      const all = now();
      const sounds = all.findIndex((each) => nameOf(each) === "SoundSection");
      const alerts = (some: Drawn[]) =>
        some
          .filter(({ props }) => props.role === "alert")
          .map(({ props }) => props.children);
      return [alerts(all.slice(0, sounds)), alerts(all.slice(sounds))];
    };
    me.api.pushSubscribe.mockRejectedValue(new Error("No connection"));
    hides().onChange(true);
    await settled();
    expect(said()).toEqual([["No connection"], []]);
    // About something further down, it stands there.
    me.api.pushLevel.mockRejectedValueOnce(new Error("No level"));
    level("Nothing").onChange();
    await settled();
    expect(said()).toEqual([[], ["No level"]]);
    me.api.pushSubscribe.mockResolvedValue(true);
    hides().onChange(true);
    await settled();
    expect(said()).toEqual([[], []]);
  });

  it("keeps what was chosen before they are on", async () => {
    const me = setUp();
    const { hides, find } = me.dialog();
    hides().onChange(true);
    browser.subscribe.mockRejectedValueOnce(new Error("not given"));
    browser.allows.mockReturnValue(false);
    const turnOn = () =>
      (
        find(
          ({ props }: Drawn) => props.label === "Notifications on this device",
        )!.props as { onChange: (on: boolean) => void }
      ).onChange(true);
    turnOn();
    await settled();
    expect(hides().checked).toBe(true);
    browser.allows.mockReturnValue(true);
    turnOn();
    await settled();
    expect(me.hidden()).toBe(true);
  });
});
