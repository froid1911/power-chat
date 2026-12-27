/** That the browser's part of switching on is watched, and so explained. */
import { beforeEach, expect, it, vi } from "vitest";

const refused = new DOMException(
  "Registration failed - push service error",
  "AbortError",
);
const subscribe = vi.hoisted(() => vi.fn());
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
