import { describe, expect, it } from "vitest";
import type { WebhookDelivery } from "./api.js";
import type { ServerState } from "./server.js";
import {
  authorIdOf,
  channelChoices,
  curlLine,
  headerProblem,
  isPicture,
  isWebhook,
  randomSecret,
  secretProblem,
  testText,
} from "./webhooks.js";

const URL = "https://sb.example/hook/1/secret";

it("tells a webhook's messages from people's", () => {
  expect(isWebhook(authorIdOf("1"))).toBe(true);
  expect(isWebhook("0x1234")).toBe(false);
  expect(isWebhook("guest-webhook:1")).toBe(false);
});

it("takes pictures that are in the answer itself, and no SVG", () => {
  expect(isPicture("data:image/webp;base64,AA")).toBe(true);
  expect(isPicture("data:image/svg+xml;base64,AA")).toBe(false);
  expect(isPicture("https://example.com/a.png")).toBe(false);
  expect(isPicture(null)).toBe(false);
});

describe("secrets and headers", () => {
  it("makes a secret that is long enough, and another one each time", () => {
    const secret = randomSecret();
    expect(secret).toMatch(/^[\da-f]{64}$/);
    expect(randomSecret()).not.toBe(secret);
    expect(secretProblem(secret)).toBeNull();
  });
  it("says what is wrong with one", () => {
    expect(secretProblem("1234567")).toContain("at least 8");
    expect(secretProblem("x".repeat(257))).toContain("at most 256");
    expect(headerProblem("X-Signature-256")).toBeNull();
    expect(headerProblem("")).toBeNull();
    expect(headerProblem("X Signature:")).not.toBeNull();
  });
});

describe("the line for a terminal", () => {
  it("has the address, and the header for the token but not the token", () => {
    expect(curlLine({ signature: "NONE", signatureHeader: null }, URL)).toBe(
      `curl -H 'Content-Type: application/json' -d '{"content":"Hello from curl"}' '${URL}'`,
    );
    expect(
      curlLine({ signature: "TOKEN", signatureHeader: "X-Webhook-Token" }, URL),
    ).toContain("-H 'X-Webhook-Token: TOKEN'");
    // With none set, the server reads the token from this one.
    expect(
      curlLine({ signature: "TOKEN", signatureHeader: null }, URL),
    ).toContain("-H 'X-Webhook-Token: TOKEN'");
  });
  it("isn't there where the message has to be signed", () => {
    for (const signature of ["GITHUB", "STRIPE", "HMAC"] as const) {
      expect(curlLine({ signature, signatureHeader: null }, URL)).toBeNull();
    }
  });
  it("ends no quote early", () => {
    const line = curlLine({ signature: "NONE", signatureHeader: null }, "a'b");
    expect(line).toMatch(/'a'\\''b'$/);
  });
});

it("says in a sentence how a test went", () => {
  const delivery: WebhookDelivery = {
    id: "d1",
    at: "2026-12-26T10:00:00.000Z",
    result: "TAKEN",
    reason: null,
    kind: "Test",
    bytes: 0,
    count: 1,
    messageId: "m1",
  };
  expect(testText(delivery, "#general")).toBe(
    "It works: the test is in #general.",
  );
  expect(
    testText({ ...delivery, result: "REFUSED", reason: "It is paused." }, ""),
  ).toBe("Refused. It is paused.");
});

it("offers text and announcement channels, private ones too, never voice", () => {
  const channel = (id: string, kind: string, categoryId: string | null) => ({
    id,
    name: id,
    kind,
    categoryId,
    private: id === "plans",
  });
  const state = {
    categories: [
      { id: "c1", name: "Team" },
      { id: "c2", name: "Talk" },
    ],
    channels: [
      channel("general", "TEXT", "c1"),
      channel("plans", "TEXT", "c1"),
      channel("lounge", "VOICE", "c2"),
      channel("news", "ANNOUNCEMENT", null),
    ],
  } as unknown as ServerState;
  expect(
    channelChoices(state).map((g) => [g.name, g.channels.map((c) => c.id)]),
  ).toEqual([
    ["", ["news"]],
    ["Team", ["general", "plans"]],
  ]);
});
