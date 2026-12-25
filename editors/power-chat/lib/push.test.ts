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
  return { browser, api, subscribed, open, device: open() };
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
    expect(s.browser.subscribe).toHaveBeenCalledTimes(1);
    expect(s.api.pushSubscribe).not.toHaveBeenCalled();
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
    await s.device.keepOnly(null);
    expect(s.subscribed.size).toBe(0);
    expect(s.device.get(s.api, "s1")).toBeNull();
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

it("says how long a mute lasts", () => {
  const now = new Date(2026, 11, 22, 10, 0);
  expect(muteLabel("forever", true, now)).toBe(
    "Muted until you turn it back on",
  );
  const tonight = new Date(2026, 11, 22, 18, 5).toISOString();
  expect(muteLabel(tonight, true, now)).toBe("Muted until 18:05");
  expect(muteLabel(tonight, false, now)).toMatch(/^Muted until 6:05\sPM$/);
});
