import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createPushDevice,
  drivePathOf,
  muteLabel,
  type PushApi,
  type PushBrowser,
} from "./push.js";

const ME = "0xme";
const KEY = "key-1";
const target = { serverId: "s1", drivePath: "/d/chat", address: ME };

function setUp() {
  const stored = new Map<string, string>();
  const subscribed = new Map<string, string>();
  let n = 0;
  const browser = {
    support: vi.fn(() => "ready" as const),
    allows: vi.fn(() => true),
    subscribe: vi.fn((key: string) => {
      const endpoint = subscribed.get(key) ?? `https://push.example/${++n}`;
      subscribed.set(key, endpoint);
      return Promise.resolve({ endpoint, keys: { p256dh: "p", auth: "a" } });
    }),
    unsubscribe: vi.fn((key: string) => {
      const endpoint = subscribed.get(key) ?? null;
      subscribed.delete(key);
      return Promise.resolve(endpoint);
    }),
    current: vi.fn((key: string) => {
      const endpoint = subscribed.get(key);
      return Promise.resolve(endpoint ? { endpoint } : null);
    }),
  } satisfies PushBrowser;
  const api = {
    graphqlBase: "http://sb/graphql",
    pushSettings: vi.fn(() => Promise.resolve({ publicKey: KEY })),
    pushSubscribe: vi.fn(() => Promise.resolve(true)),
    pushUnsubscribe: vi.fn(() => Promise.resolve(true)),
  } satisfies PushApi;
  const storage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  };
  const open = () => createPushDevice({ browser, storage });
  return { browser, api, stored, subscribed, open, device: open() };
}
let s: ReturnType<typeof setUp>;
beforeEach(() => {
  s = setUp();
});

describe("turning notifications on for this device", () => {
  it("subscribes the browser and tells the server", async () => {
    await s.device.turnOn(s.api, { ...target, publicKey: KEY, hideText: true });
    expect(s.api.pushSubscribe).toHaveBeenCalledWith({
      serverId: "s1",
      endpoint: "https://push.example/1",
      p256dh: "p",
      auth: "a",
      drivePath: "/d/chat",
      hideText: true,
    });
    // Also after a reload.
    expect(s.open().get(s.api, "s1")).toMatchObject({ hideText: true });
    expect(s.open().get(s.api, "s2")).toBeNull();
  });

  it("asks the browser at once, while the click still counts", () => {
    void s.device.turnOn(s.api, { ...target, publicKey: KEY, hideText: false });
    expect(s.browser.subscribe).toHaveBeenCalled();
  });

  it("undoes the browser's part when the server refuses", async () => {
    s.api.pushSubscribe.mockRejectedValueOnce(new Error("Sign in"));
    await expect(
      s.device.turnOn(s.api, { ...target, publicKey: KEY, hideText: false }),
    ).rejects.toThrow("Sign in");
    expect(s.subscribed.size).toBe(0);
    expect(s.device.get(s.api, "s1")).toBeNull();
  });
});

it("knows this browser's address at a Switchboard, for any chat there", async () => {
  expect(await s.device.endpointAt(s.api)).toBeNull();
  await s.device.turnOn(s.api, { ...target, publicKey: KEY, hideText: false });
  expect(await s.device.endpointAt(s.api)).toBe("https://push.example/1");
  const other = { graphqlBase: "http://other/graphql" };
  expect(await s.device.endpointAt(other)).toBeNull();
});

it("gets a new address where the push service has ended the old one", async () => {
  await s.device.turnOn(s.api, { ...target, publicKey: KEY, hideText: true });
  // The browser doesn't know, and would hand out the same one for ever.
  s.api.pushSubscribe.mockResolvedValueOnce(false);
  await s.device.renew(s.api, target);
  expect(s.api.pushSubscribe).toHaveBeenLastCalledWith(
    expect.objectContaining({ endpoint: "https://push.example/2" }),
  );
  expect(s.device.here(s.api, "s1")).toBe("on");
  s.api.pushSubscribe.mockResolvedValue(false);
  await expect(s.device.renew(s.api, target)).rejects.toThrow("no longer");
});

describe("two chats on one device whose address has ended", () => {
  /** What the server has for each chat, which refuses the first address. */
  const twoChats = async () => {
    const on = { publicKey: KEY, hideText: false };
    await s.device.turnOn(s.api, { ...target, ...on });
    await s.device.turnOn(s.api, { ...target, ...on, serverId: "s2" });
    const saved: Record<string, string> = {};
    const answers: Array<() => void> = [];
    s.api.pushSubscribe.mockImplementation(
      ((it: { serverId: string; endpoint: string }) =>
        new Promise<boolean>((resolve) => {
          answers.push(() => {
            const isEnded = it.endpoint === "https://push.example/1";
            if (!isEnded) saved[it.serverId] = it.endpoint;
            resolve(!isEnded);
          });
        })) as never,
    );
    return { saved, answers };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("both get the new one, whichever is answered first", async () => {
    const { saved, answers } = await twoChats();
    const renewals = Promise.all([
      s.device.renew(s.api, target),
      s.device.renew(s.api, { ...target, serverId: "s2" }),
    ]);
    // The last who asked is answered first.
    for (let i = 0; i < 10; i++) {
      await settle();
      answers.pop()?.();
    }
    await renewals;
    expect(saved).toEqual({
      s1: "https://push.example/2",
      s2: "https://push.example/2",
    });
    expect([...s.subscribed.values()]).toEqual(["https://push.example/2"]);
  });

  it("keep one that another tab has got meanwhile", async () => {
    const { saved, answers } = await twoChats();
    const renewal = s.device.renew(s.api, target);
    await settle();
    s.subscribed.set(KEY, "https://push.example/other-tab");
    answers.pop()?.();
    await settle();
    answers.pop()?.();
    await renewal;
    expect(s.browser.unsubscribe).not.toHaveBeenCalled();
    expect(saved).toEqual({ s1: "https://push.example/other-tab" });
  });

  it("don't wait for ever for one whose browser never answers", async () => {
    vi.useFakeTimers();
    const on = { publicKey: KEY, hideText: false };
    await s.device.turnOn(s.api, { ...target, ...on });
    await s.device.turnOn(s.api, { ...target, ...on, serverId: "s2" });
    s.api.pushSubscribe.mockClear();
    s.browser.subscribe.mockReturnValueOnce(new Promise(() => {}));
    void s.device.renew(s.api, target);
    const second = s.device.renew(s.api, { ...target, serverId: "s2" });
    await vi.advanceTimersByTimeAsync(60_000);
    await second;
    expect(s.api.pushSubscribe).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});

describe("hiding who wrote and what", () => {
  const on = { ...target, publicKey: KEY };

  it("holds from the next time they are on, also after a reload", async () => {
    s.device.hide(s.api, "s1", ME, true);
    expect(s.device.here(s.api, "s1")).toBe("off");
    expect(s.open().hidesText(s.api, "s1")).toBe(true);
    expect(s.device.hidesText(s.api, "s2")).toBe(false);
    await s.device.turnOn(s.api, { ...on, hideText: true });
    await s.device.turnOff(s.api, "s1");
    expect(s.device.hidesText(s.api, "s1")).toBe(true);
    await s.device.keepOnly("0xother");
    expect(s.device.hidesText(s.api, "s1")).toBe(false);
  });

  it("holds once the browser allows them again", async () => {
    await s.device.turnOn(s.api, { ...on, hideText: false });
    s.browser.allows.mockReturnValue(false);
    s.device.hide(s.api, "s1", ME, true);
    s.browser.allows.mockReturnValue(true);
    expect(s.device.fromPage(s.api, "s1", ME)).toEqual({ hideText: true });
    await s.device.renew(s.api, target);
    expect(s.api.pushSubscribe).toHaveBeenLastCalledWith(
      expect.objectContaining({ hideText: true }),
    );
  });

  it("is still known after a sign-out, before they are on again", async () => {
    await s.device.turnOn(s.api, { ...on, hideText: true });
    await s.device.signedOut();
    expect(s.device.here(s.api, "s1")).toBe("off");
    expect(s.device.hidesText(s.api, "s1")).toBe(true);
  });

  it("counts, too, when chosen while the browser takes its time", async () => {
    let answer = () => {};
    s.browser.subscribe.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = () =>
          resolve({ endpoint: "https://push.example/1", keys: {} as never });
      }),
    );
    const turnedOn = s.device.turnOn(s.api, { ...on, hideText: false });
    s.device.hide(s.api, "s1", ME, true);
    answer();
    await turnedOn;
    expect(s.api.pushSubscribe).toHaveBeenLastCalledWith(
      expect.objectContaining({ hideText: true }),
    );
    expect(s.device.fromPage(s.api, "s1", ME)).toEqual({ hideText: true });
  });

  const lastTold = () =>
    expect(s.api.pushSubscribe).toHaveBeenLastCalledWith(
      expect.objectContaining({ hideText: true }),
    );

  /** Turning them on, and the choice to hide before the server answers. */
  const hideMeanwhile = async () => {
    let answer = () => {};
    s.api.pushSubscribe.mockReturnValueOnce(
      new Promise((resolve) => (answer = () => resolve(true))),
    );
    const turnedOn = s.device.turnOn(s.api, { ...on, hideText: false });
    await vi.waitFor(() => expect(s.api.pushSubscribe).toHaveBeenCalled());
    s.device.hide(s.api, "s1", ME, true);
    return { turnedOn, answer };
  };

  it("counts, too, when chosen while the server takes its time", async () => {
    const { turnedOn, answer } = await hideMeanwhile();
    answer();
    await turnedOn;
    lastTold();
    expect(s.device.fromPage(s.api, "s1", ME)).toEqual({ hideText: true });
  });

  it("is told with the next renewal where the server didn't hear it", async () => {
    const { turnedOn, answer } = await hideMeanwhile();
    s.api.pushSubscribe.mockRejectedValueOnce(new Error("offline"));
    answer();
    await expect(turnedOn).rejects.toThrow("offline");
    expect(s.device.here(s.api, "s1")).toBe("on");
    expect(s.device.hidesText(s.api, "s1")).toBe(true);
    s.api.pushSubscribe.mockClear();
    await s.device.renew(s.api, target);
    lastTold();
  });

  it.each([true, false])(
    "doesn't turn them on again while it is told (heard: %s)",
    async (isHeard) => {
      const { turnedOn, answer } = await hideMeanwhile();
      let end = () => {};
      s.api.pushSubscribe.mockReturnValueOnce(
        new Promise((resolve, reject) => {
          end = () => (isHeard ? resolve(true) : reject(new Error("offline")));
        }),
      );
      answer();
      await vi.waitFor(() =>
        expect(s.api.pushSubscribe).toHaveBeenCalledTimes(2),
      );
      const turnedOff = s.device.turnOff(s.api, "s1");
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(s.api.pushUnsubscribe).not.toHaveBeenCalled();
      end();
      await Promise.allSettled([turnedOn, turnedOff]);
      expect(s.device.here(s.api, "s1")).toBe("off");
      expect(s.api.pushUnsubscribe).toHaveBeenCalledTimes(1);
    },
  );

  it("isn't undone by a renewal that waits for the settings", async () => {
    await s.device.turnOn(s.api, { ...on, hideText: false });
    let answer = () => {};
    s.api.pushSettings.mockReturnValueOnce(
      new Promise((resolve) => (answer = () => resolve({ publicKey: KEY }))),
    );
    const renewal = s.device.renew(s.api, target);
    await vi.waitFor(() => expect(s.api.pushSettings).toHaveBeenCalled());
    await s.device.turnOn(s.api, { ...on, hideText: true });
    answer();
    await renewal;
    lastTold();
    expect(s.device.hidesText(s.api, "s1")).toBe(true);
  });

  it("isn't undone by a renewal that is telling the server", async () => {
    await s.device.turnOn(s.api, { ...on, hideText: false });
    let answer = () => {};
    s.api.pushSubscribe.mockReturnValueOnce(
      new Promise((resolve) => (answer = () => resolve(true))),
    );
    const renewal = s.device.renew(s.api, target);
    await vi.waitFor(() =>
      expect(s.api.pushSubscribe).toHaveBeenCalledTimes(2),
    );
    await s.device.turnOn(s.api, { ...on, hideText: true });
    s.api.pushSubscribe.mockClear();
    answer();
    await renewal;
    lastTold();
    expect(s.device.hidesText(s.api, "s1")).toBe(true);
  });

  it("brings nothing back that was turned off meanwhile", async () => {
    await s.device.turnOn(s.api, { ...on, hideText: false });
    let answer = () => {};
    s.api.pushSubscribe.mockReturnValueOnce(
      new Promise((resolve) => (answer = () => resolve(true))),
    );
    const renewal = s.device.renew(s.api, target);
    await vi.waitFor(() =>
      expect(s.api.pushSubscribe).toHaveBeenCalledTimes(2),
    );
    await s.device.turnOff(s.api, "s1");
    s.device.hide(s.api, "s1", ME, true);
    answer();
    await renewal;
    expect(s.api.pushSubscribe).toHaveBeenCalledTimes(2);
    expect(s.device.here(s.api, "s1")).toBe("off");
    expect(s.device.hidesText(s.api, "s1")).toBe(true);
  });
});

describe("turning them off", () => {
  it("keeps the browser subscribed while another server uses it", async () => {
    const on = { publicKey: KEY, hideText: false };
    await s.device.turnOn(s.api, { ...target, ...on });
    await s.device.turnOn(s.api, { ...target, ...on, serverId: "s2" });
    await s.device.turnOff(s.api, "s1");
    expect(s.api.pushUnsubscribe).toHaveBeenCalledWith(
      "https://push.example/1",
      "s1",
    );
    expect(s.subscribed.size).toBe(1);
    await s.device.turnOff(s.api, "s2");
    expect(s.subscribed.size).toBe(0);
  });

  it("works while the server can't be reached", async () => {
    await s.device.turnOn(s.api, {
      ...target,
      publicKey: KEY,
      hideText: false,
    });
    s.api.pushUnsubscribe.mockRejectedValueOnce(new Error("offline"));
    await s.device.turnOff(s.api, "s1");
    expect(s.subscribed.size).toBe(0);
    expect(s.device.get(s.api, "s1")).toBeNull();
  });
});

describe("turning one of two chats off", () => {
  const on = { publicKey: KEY, hideText: false };
  /** What the server sends to, by chat. */
  let rows: Record<string, string>;
  beforeEach(async () => {
    rows = {};
    s.api.pushSubscribe.mockImplementation(((it: {
      serverId: string;
      endpoint: string;
    }) => {
      rows[it.serverId] = it.endpoint;
      return Promise.resolve(true);
    }) as never);
    s.api.pushUnsubscribe.mockImplementation(((_: string, id: string) => {
      delete rows[id];
      return Promise.resolve(true);
    }) as never);
    await s.device.turnOn(s.api, { ...target, ...on });
    await s.device.turnOn(s.api, { ...target, ...on, serverId: "s2" });
  });
  /** A renewal of the first chat that the server is slow to answer. */
  const slowRenewal = async () => {
    let end = (_isLost: boolean) => {};
    s.api.pushSubscribe.mockImplementationOnce(
      (() =>
        new Promise<boolean>((resolve, reject) => {
          end = (isLost) => {
            rows.s1 = "https://push.example/1";
            if (isLost) reject(new Error("offline"));
            else resolve(true);
          };
        })) as never,
    );
    const before = s.api.pushSubscribe.mock.calls.length;
    const renewal = s.device.renew(s.api, target);
    await vi.waitFor(() =>
      expect(s.api.pushSubscribe).toHaveBeenCalledTimes(before + 1),
    );
    return { renewal, end: (isLost = false) => end(isLost) };
  };

  it("holds at the server too when a renewal was under way", async () => {
    const { renewal, end } = await slowRenewal();
    await s.device.turnOff(s.api, "s1");
    end();
    await renewal;
    expect(Object.keys(rows)).toEqual(["s2"]);
    expect(s.device.here(s.api, "s1")).toBe("off");
    expect(s.device.here(s.api, "s2")).toBe("on");
  });

  it("holds when that renewal ends while the server is told", async () => {
    const { renewal, end } = await slowRenewal();
    let told = () => {};
    s.api.pushUnsubscribe.mockImplementationOnce((() => {
      delete rows.s1;
      return new Promise<boolean>((resolve) => (told = () => resolve(true)));
    }) as never);
    const off = s.device.turnOff(s.api, "s1");
    await vi.waitFor(() => expect(Object.keys(rows)).toEqual(["s2"]));
    end();
    await new Promise((resolve) => setTimeout(resolve, 0));
    told();
    await Promise.all([off, renewal]);
    expect(Object.keys(rows)).toEqual(["s2"]);
  });

  it("holds when that renewal fails", async () => {
    const { renewal, end } = await slowRenewal();
    await s.device.turnOff(s.api, "s1");
    end(true);
    await expect(renewal).rejects.toThrow("offline");
    expect(s.device.here(s.api, "s1")).toBe("off");
    expect(s.device.fromPage(s.api, "s1", ME)).toBeNull();
    expect(Object.keys(rows)).toEqual(["s2"]);
  });

  it("leaves them on when they were turned on again meanwhile", async () => {
    const { renewal, end } = await slowRenewal();
    await s.device.turnOff(s.api, "s1");
    let answer = () => {};
    s.api.pushSubscribe.mockImplementationOnce(
      (() =>
        new Promise<boolean>((resolve) => {
          answer = () => {
            rows.s1 = "https://push.example/1";
            resolve(true);
          };
        })) as never,
    );
    const again = s.device.turnOn(s.api, { ...target, ...on });
    await new Promise((resolve) => setTimeout(resolve, 0));
    end();
    await new Promise((resolve) => setTimeout(resolve, 0));
    answer();
    await Promise.all([renewal, again]);
    expect(Object.keys(rows).sort()).toEqual(["s1", "s2"]);
    expect(s.device.here(s.api, "s1")).toBe("on");
  });

  it("doesn't keep someone waiting who turns them on again meanwhile", async () => {
    s.api.pushUnsubscribe.mockRejectedValueOnce(new Error("offline"));
    await s.device.turnOff(s.api, "s1");
    let hear = () => {};
    s.api.pushUnsubscribe.mockImplementationOnce(
      (() =>
        new Promise<boolean>((resolve) => {
          hear = () => {
            delete rows.s1;
            resolve(true);
          };
        })) as never,
    );
    s.api.pushUnsubscribe.mockClear();
    const later = s.device.renew(s.api, target);
    await vi.waitFor(() => expect(s.api.pushUnsubscribe).toHaveBeenCalled());
    await s.device.turnOn(s.api, { ...target, ...on });
    expect(s.device.here(s.api, "s1")).toBe("on");
    // The server gets the old word only now.
    hear();
    await later;
    expect(Object.keys(rows).sort()).toEqual(["s1", "s2"]);
  });

  it("is told to the server later where it couldn't be reached", async () => {
    s.api.pushUnsubscribe.mockRejectedValueOnce(new Error("offline"));
    await s.device.turnOff(s.api, "s1");
    expect(Object.keys(rows)).toEqual(["s1", "s2"]);
    s.api.pushUnsubscribe.mockRejectedValueOnce(new Error("offline"));
    const later = s.open();
    // Whoever keeps them hears that it has to be tried again.
    await expect(later.renew(s.api, target)).rejects.toThrow("offline");
    await later.renew(s.api, { ...target, address: "0xother" });
    expect(Object.keys(rows)).toEqual(["s1", "s2"]);
    await later.renew(s.api, target);
    expect(Object.keys(rows)).toEqual(["s2"]);
    s.api.pushUnsubscribe.mockClear();
    await later.renew(s.api, target);
    expect(s.api.pushUnsubscribe).not.toHaveBeenCalled();
  });

  it("is forgotten once they are on again", async () => {
    s.api.pushUnsubscribe.mockRejectedValueOnce(new Error("offline"));
    await s.device.turnOff(s.api, "s1");
    await s.device.turnOn(s.api, { ...target, ...on });
    s.api.pushUnsubscribe.mockClear();
    await s.device.renew(s.api, target);
    expect(s.api.pushUnsubscribe).not.toHaveBeenCalled();
    expect(Object.keys(rows).sort()).toEqual(["s1", "s2"]);
  });
});

it("hides the text at the server though a renewal ends just before the click", async () => {
  const on = { ...target, publicKey: KEY };
  await s.device.turnOn(s.api, { ...on, hideText: false });
  let isHidden = false;
  const answers: Array<() => void> = [];
  const later = (it: { hideText: boolean }) =>
    new Promise<boolean>((resolve) => {
      answers.push(() => resolve(true));
      // The server takes the click first and the renewal second.
      if (it.hideText) isHidden = true;
    });
  s.api.pushSubscribe.mockClear();
  s.api.pushSubscribe.mockImplementationOnce(later as never);
  s.api.pushSubscribe.mockImplementationOnce(later as never);
  s.api.pushSubscribe.mockImplementation(((it: { hideText: boolean }) => {
    isHidden = it.hideText;
    return Promise.resolve(true);
  }) as never);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const renewal = s.device.renew(s.api, target);
  await settle();
  const click = s.device.turnOn(s.api, { ...on, hideText: true });
  await settle();
  isHidden = false;
  answers[0]();
  await settle();
  answers[1]();
  await Promise.all([renewal, click]);
  expect(s.device.hidesText(s.api, "s1")).toBe(true);
  expect(isHidden).toBe(true);
});

describe("opening the app again", () => {
  it("does nothing, and asks nothing, where they are off", async () => {
    await s.device.renew(s.api, target);
    expect(s.browser.subscribe).not.toHaveBeenCalled();
    expect(s.api.pushSubscribe).not.toHaveBeenCalled();
  });

  it("saves the subscription again, also a new one the browser made", async () => {
    await s.device.turnOn(s.api, { ...target, publicKey: KEY, hideText: true });
    s.subscribed.clear();
    await s.open().renew(s.api, target);
    expect(s.api.pushSubscribe).toHaveBeenLastCalledWith(
      expect.objectContaining({
        endpoint: "https://push.example/2",
        hideText: true,
      }),
    );
  });

  it("subscribes anew when the server signs with another key", async () => {
    await s.device.turnOn(s.api, {
      ...target,
      publicKey: KEY,
      hideText: true,
    });
    s.api.pushSettings.mockResolvedValue({ publicKey: "key-2" });
    await s.device.renew(s.api, target);
    expect([...s.subscribed.keys()]).toEqual(["key-2"]);
    expect(s.device.get(s.api, "s1")).toMatchObject({
      publicKey: "key-2",
      hideText: true,
    });
  });

  it("doesn't ask for permission that was taken away", async () => {
    await s.device.turnOn(s.api, {
      ...target,
      publicKey: KEY,
      hideText: false,
    });
    s.api.pushSubscribe.mockClear();
    s.browser.support.mockReturnValue("denied" as never);
    await s.device.renew(s.api, target);
    // Reset in the browser: it would ask out of nowhere, without a click.
    s.browser.support.mockReturnValue("ready");
    s.browser.allows.mockReturnValue(false);
    await s.device.renew(s.api, target);
    expect(s.browser.subscribe).toHaveBeenCalledTimes(1);
    expect(s.api.pushSubscribe).not.toHaveBeenCalled();
    expect(s.device.here(s.api, "s1")).toBe("not-allowed");
    s.browser.allows.mockReturnValue(true);
    expect(s.device.here(s.api, "s1")).toBe("on");
    expect(s.device.here(s.api, "s2")).toBe("off");
  });

  it("saves what was turned on before the app kept the drive's path", async () => {
    const entry = { publicKey: KEY, address: ME, hideText: true };
    s.stored.set(
      "power-chat:push",
      JSON.stringify({ "http://sb/graphql|s1": entry }),
    );
    await s.device.renew(s.api, { ...target, drivePath: null });
    expect(s.api.pushSubscribe).not.toHaveBeenCalled();
    await s.device.renew(s.api, target);
    expect(s.api.pushSubscribe).toHaveBeenCalledTimes(1);
    expect(s.device.get(s.api, "s1")).toEqual({
      ...entry,
      drivePath: "/d/chat",
    });
  });

  it("works where the drive isn't open, as on Connect's home page", async () => {
    await s.device.renew(s.api, { ...target, drivePath: null });
    expect(s.api.pushSubscribe).not.toHaveBeenCalled();
    await s.device.turnOn(s.api, { ...target, publicKey: KEY, hideText: true });
    await s.open().renew(s.api, { ...target, drivePath: null });
    expect(s.api.pushSubscribe).toHaveBeenLastCalledWith(
      expect.objectContaining({ drivePath: "/d/chat" }),
    );
  });
});

describe("signing out", () => {
  it("ends every subscription of that wallet, without needing its token", async () => {
    await s.device.turnOn(s.api, {
      ...target,
      publicKey: KEY,
      hideText: false,
    });
    await s.device.keepOnly(ME);
    expect(s.subscribed.size).toBe(1);
    await s.device.signedOut();
    expect(s.subscribed.size).toBe(0);
    expect(s.device.get(s.api, "s1")).toBeNull();
    expect(s.device.here(s.api, "s1")).toBe("off");
    expect(await s.device.endpointAt(s.api)).toBeNull();
  });

  it("is over once they are back, as when the sign-in ran out after a week", async () => {
    await s.device.turnOn(s.api, { ...target, publicKey: KEY, hideText: true });
    await s.device.signedOut();
    await s.device.signedOut();
    const later = s.open();
    expect(later.isUsed()).toBe(true);
    await later.keepOnly(ME);
    await later.renew(s.api, { ...target, drivePath: null });
    expect(later.get(s.api, "s1")).toEqual({
      publicKey: KEY,
      address: ME,
      hideText: true,
      drivePath: "/d/chat",
    });
    expect(s.api.pushSubscribe).toHaveBeenLastCalledWith(
      expect.objectContaining({ endpoint: "https://push.example/2" }),
    );
  });

  it("is for good when someone else signs in, or goes on as a guest", async () => {
    for (const next of ["0xother", null]) {
      await s.device.turnOn(s.api, {
        ...target,
        publicKey: KEY,
        hideText: false,
      });
      await s.device.signedOut();
      await s.device.keepOnly(next);
      expect(s.device.isUsed()).toBe(false);
      await s.device.renew(s.api, target);
      expect(s.device.get(s.api, "s1")).toBeNull();
      expect(s.subscribed.size).toBe(0);
    }
  });

  it("beats a renewal that was under way", async () => {
    await s.device.turnOn(s.api, { ...target, publicKey: KEY, hideText: true });
    let answer = (_ok: boolean) => {};
    s.api.pushSubscribe.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const renewal = s.device.renew(s.api, target);
    await vi.waitFor(() =>
      expect(s.api.pushSubscribe).toHaveBeenCalledTimes(2),
    );
    await s.device.signedOut();
    answer(true);
    await renewal;
    expect(s.device.get(s.api, "s1")).toBeNull();
    expect(s.subscribed.size).toBe(0);
  });

  it("leaves the server with what was chosen during a renewal", async () => {
    const on = { ...target, publicKey: KEY };
    await s.device.turnOn(s.api, { ...on, hideText: false });
    let answer = (_ok: boolean) => {};
    s.api.pushSubscribe.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const renewal = s.device.renew(s.api, target);
    await vi.waitFor(() =>
      expect(s.api.pushSubscribe).toHaveBeenCalledTimes(2),
    );
    await s.device.turnOn(s.api, { ...on, hideText: true });
    answer(true);
    await renewal;
    expect(s.api.pushSubscribe).toHaveBeenCalledTimes(4);
    expect(s.api.pushSubscribe).toHaveBeenLastCalledWith(
      expect.objectContaining({ hideText: true }),
    );
    expect(s.device.get(s.api, "s1")?.hideText).toBe(true);
  });

  it("goes on with what was chosen before they were back", async () => {
    const on = { ...target, publicKey: KEY };
    await s.device.turnOn(s.api, { ...on, hideText: true });
    await s.device.signedOut();
    expect(s.device.hidesText(s.api, "s1")).toBe(true);
    s.device.hide(s.api, "s1", ME, false);
    let answer = (_ok: boolean) => {};
    s.api.pushSubscribe.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const renewal = s.device.renew(s.api, target);
    await vi.waitFor(() =>
      expect(s.api.pushSubscribe).toHaveBeenCalledTimes(2),
    );
    s.device.hide(s.api, "s1", ME, true);
    answer(true);
    await renewal;
    expect(s.api.pushSubscribe).toHaveBeenLastCalledWith(
      expect.objectContaining({ hideText: true }),
    );
    expect(s.device.get(s.api, "s1")?.hideText).toBe(true);
  });

  it("ends them when another wallet signs in", async () => {
    await s.device.turnOn(s.api, {
      ...target,
      publicKey: KEY,
      hideText: false,
    });
    await s.open().keepOnly("0xother");
    expect(s.subscribed.size).toBe(0);
  });
});

describe("the page a notification opens", () => {
  it("is the drive, without the document open in it", () => {
    expect(drivePathOf("/d/chat")).toBe("/d/chat");
    expect(drivePathOf("/connect/d/chat/some-doc")).toBe("/connect/d/chat");
    expect(drivePathOf("/settings")).toBeNull();
  });
});

describe("an open page", () => {
  const on = () =>
    s.device.turnOn(s.api, { ...target, publicKey: KEY, hideText: true });

  it("may notify where they are on and allowed, of conversations too", async () => {
    expect(s.device.fromPage(s.api, "s1", ME)).toBeNull();
    await on();
    expect(s.device.fromPage(s.api, "s1", ME)).toEqual({ hideText: true });
    expect(s.device.fromPage(s.api, null, ME)).toEqual({ hideText: true });
    expect(s.device.fromPage(s.api, "s2", ME)).toBeNull();
    expect(s.device.fromPage(s.api, "s1", "0xother")).toBeNull();
    s.browser.allows.mockReturnValue(false);
    expect(s.device.fromPage(s.api, "s1", ME)).toBeNull();
  });

  it("may where the browser has no push service, until they turn it off", async () => {
    s.browser.subscribe.mockRejectedValueOnce(new Error("push service error"));
    await expect(on()).rejects.toThrow(/push service/);
    expect(s.device.here(s.api, "s1")).toBe("open-only");
    expect(s.open().fromPage(s.api, "s1", ME)).toEqual({ hideText: true });
    await s.device.turnOff(s.api, "s1");
    expect(s.device.here(s.api, "s1")).toBe("off");
    expect(s.device.fromPage(s.api, "s1", ME)).toBeNull();
  });

  it("needs that no more once push works, nor for someone else", async () => {
    s.browser.subscribe.mockRejectedValueOnce(new Error("push service error"));
    await expect(on()).rejects.toThrow();
    await on();
    expect(s.device.here(s.api, "s1")).toBe("on");
    await s.device.turnOff(s.api, "s1");
    expect(s.device.fromPage(s.api, "s1", ME)).toBeNull();
    s.browser.subscribe.mockRejectedValueOnce(new Error("push service error"));
    await expect(on()).rejects.toThrow();
    await s.device.keepOnly("0xother");
    expect(s.device.here(s.api, "s1")).toBe("off");
  });

  it("goes by what was chosen while the browser allowed none", async () => {
    s.browser.subscribe.mockRejectedValueOnce(new Error("push service error"));
    const on = { ...target, publicKey: KEY, hideText: false };
    await expect(s.device.turnOn(s.api, on)).rejects.toThrow();
    s.browser.allows.mockReturnValue(false);
    s.device.hide(s.api, "s1", ME, true);
    s.device.hide(s.api, "s2", ME, true);
    s.browser.allows.mockReturnValue(true);
    expect(s.device.fromPage(s.api, "s1", ME)).toEqual({ hideText: true });
    expect(s.device.here(s.api, "s2")).toBe("off");
  });

  it("may not after they refused", async () => {
    s.browser.subscribe.mockRejectedValueOnce(new Error("not given"));
    s.browser.allows.mockReturnValue(false);
    await expect(on()).rejects.toThrow();
    s.browser.allows.mockReturnValue(true);
    expect(s.device.here(s.api, "s1")).toBe("off");
  });

  it("goes by the same name in every tab", () => {
    const name = s.device.name();
    expect(name).toMatch(/^browser:/);
    expect(s.open().name()).toBe(name);
  });
});

it("says how long a mute lasts", () => {
  const now = new Date(2026, 11, 22, 10, 0);
  expect(muteLabel("forever", true, now)).toBe(
    "Muted until you turn it back on",
  );
  const tonight = new Date(2026, 11, 22, 18, 5).toISOString();
  expect(muteLabel(tonight, true, now)).toBe("Muted until 18:05");
  expect(muteLabel(tonight, false, now)).toMatch(/^Muted until 6:05\sPM$/);
});
