import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PushApi } from "./push.js";
import { createPushKeeper } from "./push-keeper.js";

const HOUR = 60 * 60_000;
const api = { graphqlBase: "http://sb/graphql" } as PushApi;
const target = { serverId: "s1", address: "0xme", drivePath: null };
const setUp = () => {
  const device = {
    renew: vi.fn((): Promise<void> => Promise.resolve()),
    endpoint: vi.fn((): Promise<string | null> =>
      Promise.resolve("https://push.example/1"),
    ),
  };
  return { device, keeper: createPushKeeper(device) };
};
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("saves the address at the start and twice a day, once for all who ask", async () => {
  const { device, keeper } = setUp();
  const chat = keeper.watch(api, { ...target, drivePath: "/d/chat" });
  const badge = keeper.watch(api, target);
  await vi.advanceTimersByTimeAsync(0);
  expect(device.renew).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(12 * HOUR);
  expect(device.renew).toHaveBeenCalledTimes(2);
  expect(device.renew).toHaveBeenLastCalledWith(api, {
    ...target,
    drivePath: "/d/chat",
  });
  chat();
  await vi.advanceTimersByTimeAsync(12 * HOUR);
  expect(device.renew).toHaveBeenCalledTimes(3);
  badge();
  await vi.advanceTimersByTimeAsync(48 * HOUR);
  expect(device.renew).toHaveBeenCalledTimes(3);
});

it("saves it again once it is known where the drive is, and only then", async () => {
  const { device, keeper } = setUp();
  const inChat = { ...target, drivePath: "/d/chat" };
  const badge = keeper.watch(api, target);
  await vi.advanceTimersByTimeAsync(5000);
  // Without that, nothing was saved for someone who had them on before.
  const chat = keeper.watch(api, inChat);
  await vi.advanceTimersByTimeAsync(0);
  expect(device.renew).toHaveBeenCalledTimes(2);
  expect(device.renew).toHaveBeenLastCalledWith(api, inChat);
  chat();
  keeper.watch(api, inChat)();
  await vi.advanceTimersByTimeAsync(11 * HOUR);
  expect(device.renew).toHaveBeenCalledTimes(2);
  // One timer goes on, not one for each.
  await vi.advanceTimersByTimeAsync(HOUR);
  expect(device.renew).toHaveBeenCalledTimes(3);
  badge();
  await vi.advanceTimersByTimeAsync(48 * HOUR);
  expect(device.renew).toHaveBeenCalledTimes(3);
});

it("goes on with one timer when the path comes during the first try", async () => {
  const { device, keeper } = setUp();
  let answer = () => {};
  device.renew.mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  const badge = keeper.watch(api, target);
  const chat = keeper.watch(api, { ...target, drivePath: "/d/chat" });
  await vi.advanceTimersByTimeAsync(1000);
  answer();
  await vi.advanceTimersByTimeAsync(0);
  expect(device.renew).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(HOUR);
  badge();
  chat();
  // Nothing is left behind that nobody watches any more.
  await vi.advanceTimersByTimeAsync(48 * HOUR);
  expect(device.renew).toHaveBeenCalledTimes(2);
});

it("tries again soon when it fails, and then goes on as usual", async () => {
  const { device, keeper } = setUp();
  device.renew.mockRejectedValueOnce(new Error("offline"));
  device.renew.mockRejectedValueOnce(new Error("offline"));
  const stop = keeper.watch(api, target);
  await vi.advanceTimersByTimeAsync(15_000);
  expect(device.renew).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(device.renew).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(HOUR);
  expect(device.renew).toHaveBeenCalledTimes(3);
  stop();
});

it("says what is wrong when the browser has no address, and only then", async () => {
  const { device, keeper } = setUp();
  const heard = vi.fn();
  keeper.subscribe(heard);
  device.renew.mockRejectedValueOnce(new Error("offline"));
  const stop = keeper.watch(api, target);
  await vi.advanceTimersByTimeAsync(0);
  // The server still has the address: what is sent arrives.
  expect(keeper.problem(api, target)).toBeNull();
  device.endpoint.mockResolvedValue(null);
  device.renew.mockRejectedValueOnce(new Error("no push service"));
  await vi.advanceTimersByTimeAsync(15_000);
  expect(keeper.problem(api, target)).toBe("no push service");
  expect(heard).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(keeper.problem(api, target)).toBeNull();
  stop();
  expect(keeper.problem(api, target)).toBeNull();
});

it("saves it once more when the browser allows them again", async () => {
  const { device, keeper } = setUp();
  const stop = keeper.watch(api, target);
  keeper.seen(api, target, "on");
  await vi.advanceTimersByTimeAsync(HOUR);
  expect(device.renew).toHaveBeenCalledTimes(1);
  keeper.seen(api, target, "not-allowed");
  // The chat and its badge both see it.
  keeper.seen(api, target, "on");
  keeper.seen(api, target, "on");
  await vi.advanceTimersByTimeAsync(HOUR);
  expect(device.renew).toHaveBeenCalledTimes(2);
  stop();
});

it("goes on when the browser's push service never answers", async () => {
  const { device, keeper } = setUp();
  device.endpoint.mockResolvedValue(null);
  let answer = () => {};
  device.renew.mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  device.renew.mockReturnValueOnce(new Promise(() => {}));
  const stop = keeper.watch(api, target);
  // A slow one is waited for.
  await vi.advanceTimersByTimeAsync(100_000);
  expect(device.renew).toHaveBeenCalledTimes(1);
  expect(keeper.problem(api, target)).toBeNull();
  await vi.advanceTimersByTimeAsync(40_000);
  expect(device.renew).toHaveBeenCalledTimes(2);
  expect(keeper.problem(api, target)).toMatch(/hasn't answered/);
  // The first is answered after all.
  device.endpoint.mockResolvedValue("https://push.example/1");
  answer();
  await vi.advanceTimersByTimeAsync(0);
  expect(keeper.problem(api, target)).toBeNull();
  await vi.advanceTimersByTimeAsync(HOUR);
  expect(device.renew).toHaveBeenCalledTimes(3);
  stop();
});

it("takes a chat's problem back once that chat is saved, and saves the others", async () => {
  const { device, keeper } = setUp();
  const other = { ...target, serverId: "s2" };
  device.endpoint.mockResolvedValue(null);
  device.renew.mockRejectedValue(new Error("no push service"));
  const stops = [keeper.watch(api, target), keeper.watch(api, other)];
  await vi.advanceTimersByTimeAsync(HOUR);
  keeper.changed();
  await vi.advanceTimersByTimeAsync(0);
  expect(keeper.problem(api, target)).toBe("no push service");
  // A click in the first chat gets the browser an address, for all of them.
  device.endpoint.mockResolvedValue("https://push.example/1");
  device.renew.mockClear().mockRejectedValue(new Error("server is away"));
  keeper.saved(api, target);
  expect(keeper.problem(api, target)).toBeNull();
  expect(keeper.problem(api, other)).toBe("no push service");
  await vi.advanceTimersByTimeAsync(0);
  expect(device.renew).toHaveBeenCalledTimes(1);
  expect(device.renew).toHaveBeenLastCalledWith(api, other);
  // The address is there, but the other chat's server doesn't know it.
  expect(keeper.problem(api, other)).toBe("server is away");
  device.renew.mockResolvedValue(undefined);
  await vi.advanceTimersByTimeAsync(15_000);
  expect(keeper.problem(api, other)).toBeNull();
  for (const stop of stops) stop();
});

it("tries at once what failed when the connection is back", async () => {
  const { device, keeper } = setUp();
  const stops = [
    keeper.watch(api, target),
    keeper.watch(api, { ...target, serverId: "s2" }),
  ];
  await vi.advanceTimersByTimeAsync(0);
  keeper.wake();
  expect(device.renew).toHaveBeenCalledTimes(2);
  device.renew.mockRejectedValue(new Error("offline"));
  keeper.saveAgain(api, target);
  await vi.advanceTimersByTimeAsync(HOUR);
  device.renew.mockClear().mockResolvedValue(undefined);
  keeper.wake();
  keeper.wake();
  await vi.advanceTimersByTimeAsync(0);
  expect(device.renew).toHaveBeenCalledTimes(1);
  for (const stop of stops) stop();
});
