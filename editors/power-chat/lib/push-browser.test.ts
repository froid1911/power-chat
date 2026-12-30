/** That the browser's part of switching on is watched, and so explained. */
import { beforeEach, expect, it, vi } from "vitest";
import { draw } from "./test-draw.js";

const refused = new DOMException(
  "Registration failed - push service error",
  "AbortError",
);
const subscribe = vi.hoisted(() => vi.fn());
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./test-draw.js")).hooks,
}));
beforeEach(() => void subscribe.mockReset().mockRejectedValue(refused));
vi.mock("@powerhousedao/reactor-browser", () => ({
  pushSupport: () => "ready",
  subscribeToPush: subscribe,
  currentPushSubscription: () => Promise.resolve(null),
  unsubscribeFromPush: () => Promise.resolve(null),
}));

it("tests one from before the drive's path was kept, with the open one", async () => {
  const entry = { publicKey: "k", address: "0x1", hideText: false };
  const kept = JSON.stringify({ "http://x/graphql|s": entry });
  vi.stubGlobal("localStorage", { getItem: () => kept, setItem: () => {} });
  vi.stubGlobal("Notification", { permission: "granted" });
  vi.stubGlobal("window", { location: { pathname: "/d/chat/doc" } });
  subscribe.mockResolvedValue({ endpoint: "https://push.example/1" });
  const { testPushHere } = await import("./push-browser.js");
  const pushSubscribe = vi.fn(() => Promise.resolve(true));
  const api = {
    graphqlBase: "http://x/graphql",
    pushSettings: () => Promise.resolve({ publicKey: "k" }),
    pushSubscribe,
  } as unknown as Parameters<typeof testPushHere>[0];
  await testPushHere(api, { serverId: "s", address: "0x1" }, () => {});
  expect(pushSubscribe).toHaveBeenCalledWith(
    expect.objectContaining({ drivePath: "/d/chat" }),
  );
  vi.unstubAllGlobals();
});

it("keeps why the browser gave no address", async () => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  const { pushDevice } = await import("./push-browser.js");
  const { pushAttempts } = await import("./push-attempts.js");
  const { pushFailureBehind } = await import("./push-problem.js");
  const api = { graphqlBase: "http://x/graphql" } as Parameters<
    typeof pushDevice.turnOn
  >[0];
  const error = await pushDevice
    .turnOn(api, {
      serverId: "s",
      drivePath: "/d/chat",
      address: "0x1",
      publicKey: "k",
      hideText: false,
    })
    .then(
      () => null,
      (e: Error) => e.message,
    );
  expect(error).toBe(refused.message);
  expect(pushFailureBehind(error, pushAttempts.get())?.name).toBe("AbortError");
  vi.unstubAllGlobals();
});

it("tells the server again once the browser allows them again", async () => {
  const key = "http://x/graphql|s";
  const entry = { publicKey: "k", address: "0x1", hideText: false };
  const kept = new Map([["power-chat:push", JSON.stringify({ [key]: entry })]]);
  vi.stubGlobal("localStorage", {
    getItem: (at: string) => kept.get(at) ?? null,
    setItem: (at: string, value: string) => void kept.set(at, value),
  });
  const permission = { permission: "denied" };
  vi.stubGlobal("Notification", permission);
  subscribe.mockResolvedValue({ endpoint: "https://push.example/1" });
  const { pushDevice, usePushRenewal } = await import("./push-browser.js");
  const pushSubscribe = vi.fn(() => Promise.resolve(true));
  const api = {
    graphqlBase: "http://x/graphql",
    pushSettings: () => Promise.resolve({ publicKey: "k" }),
    pushSubscribe,
  } as unknown as Parameters<typeof usePushRenewal>[0] & object;
  const view = draw(() => {
    usePushRenewal(api, "s", "0x1", null, "/d/chat");
    return null;
  }, {});
  const settled = () => new Promise((done) => setTimeout(done, 0));
  await settled();
  pushDevice.hide(api, "s", "0x1", true);
  expect(pushSubscribe).not.toHaveBeenCalled();
  permission.permission = "granted";
  view.now();
  await settled();
  expect(pushSubscribe).toHaveBeenCalledTimes(1);
  expect(pushSubscribe).toHaveBeenCalledWith(
    expect.objectContaining({ hideText: true }),
  );
  view.end();
  vi.unstubAllGlobals();
});
