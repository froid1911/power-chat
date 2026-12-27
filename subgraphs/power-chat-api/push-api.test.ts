import type { Context } from "@powerhousedao/reactor-api";
import { describe, expect, it } from "vitest";
import { ActiveWindows } from "./active.js";
import { PowerChatApiSubgraph } from "./stand-in-api.js";
import { knownPushHost, muteUntil, parseSubscription } from "./push-input.js";

const P256DH = "B".repeat(87);
const AUTH = "a".repeat(22);
const input = (more: object = {}) => ({
  endpoint: "https://fcm.googleapis.com/fcm/send/abc",
  p256dh: P256DH,
  auth: AUTH,
  drivePath: "/connect/d/chat",
  ...more,
});

describe("who may subscribe", () => {
  const pushUser = (policy: string, user?: { address: string }) => {
    const host = Object.create(
      PowerChatApiSubgraph.prototype,
    ) as PowerChatApiSubgraph;
    Object.defineProperty(host, "authorizationService", {
      value: { config: { policy } },
    });
    return () => host.pushUser({ user } as unknown as Context);
  };

  it("is only a signed-in wallet, on every Switchboard", () => {
    const address = "0x" + "Ab".repeat(20);
    expect(pushUser("DOCUMENT_PERMISSIONS", { address })()).toBe(
      address.toLowerCase(),
    );
    expect(pushUser("DOCUMENT_PERMISSIONS")).toThrow(/sign in/i);
    // An open Switchboard believes claimed ids, so nothing private goes out.
    expect(pushUser("OPEN")).toThrow(/sign in/i);
  });
});

describe("where pushes may go", () => {
  it.each([
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://jmt17.google.com/fcm/send/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://web.push.apple.com/abc",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
  ])("accepts %s", (endpoint) => expect(knownPushHost(endpoint)).toBe(true));

  it.each([
    "http://fcm.googleapis.com/x",
    "https://fcm.googleapis.com:8443/x",
    "https://me@fcm.googleapis.com/x",
    "https://localhost/x",
    "https://169.254.169.254/latest",
    "https://fcm.googleapis.com.evil.com/x",
    "https://evilpush.apple.com/x",
    "https://evil.com/push.apple.com",
    "not an address",
  ])("refuses %s", (endpoint) => expect(knownPushHost(endpoint)).toBe(false));
});

describe("a subscription's fields", () => {
  it("pass when they are a browser's", () => {
    expect(parseSubscription(input())).toEqual(input());
  });
  it.each([
    { drivePath: "https://evil.com" },
    { drivePath: "//evil.com" },
    { drivePath: "/\\evil.com" },
    { drivePath: "/d/chat?x=1" },
    { drivePath: `/${"d".repeat(1100)}` },
    { p256dh: "short" },
    { auth: "" },
    { endpoint: `https://fcm.googleapis.com/${"x".repeat(1100)}` },
  ])("are refused: %o", (more) =>
    expect(() => parseSubscription(input(more))).toThrow(),
  );
});

describe("how long a mute lasts", () => {
  const now = Date.parse("2026-12-22T10:00:00.000Z");
  it("is a number of minutes, forever, or not at all", () => {
    expect(muteUntil(60, now)).toBe("2026-12-22T11:00:00.000Z");
    expect(muteUntil(-1, now)).toBe("forever");
    expect(muteUntil(0, now)).toBeNull();
    expect(muteUntil(1e9, now)).toBe("forever");
  });
});

describe("who is active", () => {
  it("is anyone with one window in use", () => {
    const windows = new ActiveWindows();
    windows.note("bob", "desk", true, 0);
    windows.note("bob", "phone", false, 0);
    expect(windows.isActive("bob", 1000)).toBe(true);
    expect(windows.isActive("ann", 1000)).toBe(false);
  });
  it("ends at once when the window says so, for that window only", () => {
    const windows = new ActiveWindows();
    windows.note("bob", "desk", true, 0);
    windows.note("bob", "phone", true, 0);
    windows.note("bob", "desk", false, 1000);
    expect(windows.isActive("bob", 1000)).toBe(true);
    windows.note("bob", "phone", false, 1000);
    expect(windows.isActive("bob", 1000)).toBe(false);
  });
  it("ends for a closed window, known by its id alone", () => {
    const windows = new ActiveWindows();
    windows.note("bob", "desk", true, 0);
    windows.note("ann", "hers", true, 0);
    windows.end("desk");
    windows.end("nobody's");
    expect(windows.isActive("bob", 1000)).toBe(false);
    expect(windows.isActive("ann", 1000)).toBe(true);
  });
  it("isn't kept of windows that nobody asks about", () => {
    const windows = new ActiveWindows();
    for (let i = 0; i < 1000; i++) windows.note(`guest-${i}`, `w${i}`, true, i);
    windows.note("bob", "desk", true, 60_000);
    expect(windows).toHaveProperty("users.size", 1);
    expect(windows.isActive("bob", 60_000)).toBe(true);
  });
  it("can last longer, for reports from a tab in the background", () => {
    const windows = new ActiveWindows(75_000);
    windows.note("bob", "desk", true, 0);
    expect(windows.isActive("bob", 75_000)).toBe(true);
    expect(windows.isActive("bob", 75_001)).toBe(false);
  });
  it("ends after 20 seconds of silence", () => {
    const windows = new ActiveWindows();
    windows.note("bob", "desk", true, 0);
    expect(windows.isActive("bob", 20_000)).toBe(true);
    expect(windows.isActive("bob", 20_001)).toBe(false);
  });
});
