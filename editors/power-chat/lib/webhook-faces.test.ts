import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WebhookFace } from "./api.js";
import { WebhookFaces } from "./webhook-faces.js";

const PNG = "data:image/png;base64,AAAA";
const face = (id: string, picture: string | null = null): WebhookFace => ({
  id: `webhook:${id}`,
  name: id,
  color: null,
  picture,
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("knows the pictures after one question, and tells who shows them", async () => {
  const read = vi.fn(async () => [face("a", PNG), face("b")]);
  const faces = new WebhookFaces(read);
  const changed = vi.fn();
  faces.watch("webhook:a", changed);
  expect(faces.of("webhook:a")).toBeUndefined();
  await faces.look("s1");
  expect(faces.of("webhook:a")).toBe(PNG);
  expect(faces.of("webhook:b")).toBeNull();
  expect(changed).toHaveBeenCalledTimes(1);
  // The same again redraws nothing.
  await faces.look("s1");
  expect(changed).toHaveBeenCalledTimes(1);
});

it("shows nothing that would be loaded from elsewhere", async () => {
  const faces = new WebhookFaces(async () => [
    face("a", "https://evil.example/pixel.png"),
    face("b", "data:image/svg+xml;base64,AAAA"),
  ]);
  await faces.look("s1");
  expect(faces.of("webhook:a")).toBeNull();
  expect(faces.of("webhook:b")).toBeNull();
});

it("asks again when an unknown webhook writes, and once only", async () => {
  const read = vi.fn(async () => [face("a")]);
  const faces = new WebhookFaces(read);
  await faces.look("s1");
  faces.heard("s1", "0xsomeone");
  faces.heard("s1", "webhook:a");
  await vi.runAllTimersAsync();
  expect(read).toHaveBeenCalledTimes(1);
  faces.heard("s1", "webhook:new");
  faces.heard("s1", "webhook:new");
  await vi.runAllTimersAsync();
  expect(read).toHaveBeenCalledTimes(2);
  // Still unknown: its next messages are no reason to ask again.
  faces.heard("s1", "webhook:new");
  await vi.runAllTimersAsync();
  expect(read).toHaveBeenCalledTimes(2);
});

it("keeps what it knows without an answer, and tries again later", async () => {
  const read = vi.fn(async (): Promise<WebhookFace[]> => [face("a", PNG)]);
  const faces = new WebhookFaces(read);
  await faces.look("s1");
  read.mockRejectedValueOnce(new Error("away"));
  faces.heard("s1", "webhook:new");
  await vi.runAllTimersAsync();
  expect(faces.of("webhook:a")).toBe(PNG);
  faces.heard("s1", "webhook:new");
  await vi.runAllTimersAsync();
  expect(read).toHaveBeenCalledTimes(3);
});

it("knows their names, and tells when one changed", async () => {
  let name = "Fleet";
  const faces = new WebhookFaces(async () => [{ ...face("a"), name }]);
  const changed = vi.fn();
  faces.subscribe(changed);
  await faces.look("s1");
  expect(faces.known().get("webhook:a")?.name).toBe("Fleet");
  const known = faces.known();
  await faces.look("s1");
  expect(faces.known()).toBe(known);
  name = "Ships";
  await faces.look("s1");
  expect(faces.known().get("webhook:a")?.name).toBe("Ships");
  expect(changed).toHaveBeenCalledTimes(2);
});

it("isn't set back by an older answer that comes last", async () => {
  const waiting: Array<{
    resolve: (faces: WebhookFace[]) => void;
    reject: (error: Error) => void;
  }> = [];
  const faces = new WebhookFaces(
    () => new Promise((resolve, reject) => waiting.push({ resolve, reject })),
  );
  const first = faces.look("s1");
  const second = faces.look("s1");
  waiting[1].resolve([{ ...face("a", PNG), name: "Ships" }]);
  await second;
  waiting[0].resolve([{ ...face("a"), name: "Fleet" }]);
  await first;
  expect(faces.known().get("webhook:a")?.name).toBe("Ships");
  expect(faces.of("webhook:a")).toBe(PNG);
  // One that is late still counts when the newer question failed.
  const third = faces.look("s1");
  const fourth = faces.look("s1");
  waiting[3].reject(new Error("away"));
  await fourth;
  waiting[2].resolve([{ ...face("a", PNG), name: "Boats" }]);
  await third;
  expect(faces.known().get("webhook:a")?.name).toBe("Boats");
});
