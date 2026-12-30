import { describe, expect, it } from "vitest";
import { troubleOf } from "./failures.js";
import type { BotProvider, FailReason } from "./types.js";

const KEY = "sk-or-v1-made-up-for-tests-0123456789";

/** As the services answered in December 2026, or as their pages say. */
const CASES: Array<[FailReason, BotProvider, number, object, string]> = [
  [
    "KEY_REFUSED",
    "OPENROUTER",
    401,
    { error: { message: "User not found.", code: 401 } },
    "a deleted key",
  ],
  [
    "KEY_REFUSED",
    "OPENAI",
    401,
    {
      error: {
        message: `Incorrect API key provided: ${KEY}`,
        code: "invalid_api_key",
      },
    },
    "with the key in it",
  ],
  [
    "KEY_REFUSED",
    "ANTHROPIC",
    401,
    {
      type: "error",
      error: { type: "authentication_error", message: "invalid x-api-key" },
    },
    "",
  ],
  [
    "KEY_REFUSED",
    "GOOGLE",
    400,
    [
      {
        error: {
          code: 400,
          message: "Please pass a valid API key",
          status: "INVALID_ARGUMENT",
        },
      },
    ],
    "in a list, and a 400",
  ],
  [
    "KEY_REFUSED",
    "XAI",
    400,
    {
      code: "invalid-argument",
      error:
        "Incorrect API key provided. You can obtain an API key from https://console.x.ai.",
    },
    "a text, and a 400",
  ],
  [
    "KEY_REFUSED",
    "GOOGLE",
    403,
    { error: { status: "PERMISSION_DENIED", message: "no" } },
    "",
  ],
  [
    "KEY_LIMIT",
    "OPENROUTER",
    403,
    {
      error: {
        code: 403,
        message: "Budget",
        metadata: {
          limit_source: "openrouter_key_limit",
          resets_at: "2027-01-01T00:00:00.000Z",
        },
      },
    },
    "a used-up limit isn't a refused key",
  ],
  [
    "KEY_LIMIT",
    "OPENROUTER",
    403,
    { error: { code: 403, message: "Key limit exceeded (total limit)" } },
    "without a source",
  ],
  [
    "KEY_LIMIT",
    "OPENROUTER",
    402,
    {
      error: {
        code: 402,
        message: "x",
        metadata: { limit_source: "openrouter_key_limit" },
      },
    },
    "as a 402",
  ],
  [
    "KEY_LIMIT",
    "OPENROUTER",
    403,
    {
      error: {
        code: 403,
        message: "Org",
        metadata: { limit_source: "openrouter_guardrail_budget" },
      },
    },
    "a limit of the account",
  ],
  [
    "NO_CREDIT",
    "OPENROUTER",
    402,
    { error: { code: 402, message: "Insufficient credits" } },
    "",
  ],
  [
    "NO_CREDIT",
    "OPENAI",
    429,
    {
      error: {
        message: "You exceeded your current quota",
        type: "insufficient_quota",
        code: "insufficient_quota",
      },
    },
    "as a 429",
  ],
  [
    "BUSY",
    "GOOGLE",
    429,
    {
      error: {
        code: 429,
        status: "RESOURCE_EXHAUSTED",
        message:
          "You exceeded your current quota, please check your plan and billing details. Please retry in 20s.",
      },
    },
    "a short limit, in the words of an empty account",
  ],
  [
    "KEY_LIMIT",
    "GOOGLE",
    429,
    [
      {
        error: {
          code: 429,
          status: "RESOURCE_EXHAUSTED",
          message:
            "You exceeded your current quota, please check your plan and billing details. Please retry in 20s.",
          details: [
            {
              "@type": "type.googleapis.com/google.rpc.QuotaFailure",
              violations: [
                {
                  quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier",
                  quotaValue: "50",
                },
              ],
            },
            {
              "@type": "type.googleapis.com/google.rpc.RetryInfo",
              retryDelay: "20s",
            },
          ],
        },
      },
    ],
    "the same words, once the day is used up",
  ],
  [
    "NO_CREDIT",
    "GOOGLE",
    429,
    {
      error: {
        code: 429,
        status: "RESOURCE_EXHAUSTED",
        message:
          "Your prepayment credits are depleted. Manage your project and billing.",
      },
    },
    "nothing left, as a 429",
  ],
  [
    "NO_CREDIT",
    "OPENAI",
    429,
    {
      error: {
        message:
          "Your account is not active, please check your billing details.",
        type: "billing_not_active",
        code: "billing_not_active",
      },
    },
    "an account that isn't paid for",
  ],
  [
    "NO_CREDIT",
    "ANTHROPIC",
    400,
    {
      error: {
        message: "Your credit balance is too low to access the Anthropic API.",
      },
    },
    "as a 400",
  ],
  [
    "NO_CREDIT",
    "XAI",
    403,
    { code: "x", error: "Your team doesn't have any credits yet." },
    "as a 403",
  ],
  [
    "BUSY",
    "OPENROUTER",
    402,
    {
      error: {
        code: 402,
        message: "x",
        metadata: { limit_source: "openrouter_in_flight_budget" },
      },
    },
    "too much at once",
  ],
  [
    "BUSY",
    "OPENROUTER",
    429,
    { error: { code: 429, message: "Rate limit exceeded" } },
    "",
  ],
  [
    "BUSY",
    "ANTHROPIC",
    529,
    { error: { type: "overloaded_error", message: "Overloaded" } },
    "",
  ],
  [
    "BUSY",
    "OPENROUTER",
    200,
    { error: { code: 502, message: "Provider disconnected" } },
    "inside an answer",
  ],
  [
    "MODEL_GONE",
    "OPENROUTER",
    400,
    {
      error: {
        message: "anthropic/claude-nothing-9 is not a valid model ID",
        code: 400,
      },
    },
    "",
  ],
  [
    "MODEL_GONE",
    "OPENAI",
    404,
    {
      error: {
        message:
          "The model `x` does not exist or you do not have access to it.",
        code: "model_not_found",
      },
    },
    "",
  ],
  [
    "NOT_PRIVATE",
    "OPENROUTER",
    404,
    {
      error: {
        message:
          "No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy",
        code: 404,
        metadata: { failed_routing_step: "Filter by Data Policy" },
      },
    },
    "",
  ],
  [
    "OTHER",
    "OPENROUTER",
    404,
    {
      error: {
        message: "No endpoints found that support image input",
        code: 404,
        metadata: { failed_routing_step: "Filter by Image Support" },
      },
    },
    "no pictures",
  ],
  [
    "OTHER",
    "OPENROUTER",
    404,
    {
      error: {
        message: "No endpoints found that support tool use.",
        code: 404,
      },
    },
    "no tools",
  ],
  [
    "TOO_LONG",
    "OPENROUTER",
    400,
    {
      error: {
        message: "This endpoint's maximum context length is 1050000 tokens.",
        code: 400,
      },
    },
    "",
  ],
  [
    "TOO_LONG",
    "OPENAI",
    400,
    { error: { code: "context_length_exceeded", message: "x" } },
    "",
  ],
  [
    "BLOCKED",
    "OPENROUTER",
    403,
    {
      error: {
        code: 403,
        message: "x",
        metadata: { reasons: ["violence"], flagged_input: "…" },
      },
    },
    "moderation",
  ],
  [
    "BLOCKED",
    "OPENROUTER",
    200,
    { error: { code: 403, message: "x", metadata: { error_type: "refusal" } } },
    "inside an answer",
  ],
  ["TIMEOUT", "OPENROUTER", 408, { error: { code: 408, message: "x" } }, ""],
  [
    "OTHER",
    "OPENAI",
    400,
    {
      error: {
        message: "Invalid value for 'input'",
        type: "invalid_request_error",
      },
    },
    "",
  ],
];

describe("why it didn't work", () => {
  it.each(CASES)("%s: %s %i", (reason, provider, status, body) => {
    const failure = troubleOf(provider, status, body);
    expect(failure.reason).toBe(reason);
    expect(failure.message).toMatch(/^x?[A-Z].*\.$/);
    expect(JSON.stringify(failure)).not.toContain(KEY);
    // For people: no numbers of errors, no names from the service.
    expect(failure.message).not.toMatch(/\d{3}|_|http/);
  });

  it("says when a limit begins afresh", () => {
    const body = {
      error: {
        code: 403,
        metadata: {
          limit_source: "openrouter_key_limit",
          resets_at: "2027-01-01T00:00:00.000Z",
        },
      },
    };
    expect(troubleOf("OPENROUTER", 403, body).retryAt).toBe(
      "2027-01-01T00:00:00.000Z",
    );
  });

  it("waits as long as Google says, in its details or in its words", () => {
    const waits = (error: object, headers?: Headers) =>
      troubleOf("GOOGLE", 429, [{ error }], headers).waitMs;
    const message = "You exceeded your quota. Please retry in 20.5s.";
    expect(waits({ message })).toBe(20_500);
    expect(waits({ message: "Please retry in 845.3ms." })).toBe(846);
    expect(waits({ message, details: [{ retryDelay: "21s" }] })).toBe(21_000);
    expect(waits({ message }, new Headers({ "retry-after": "5" }))).toBe(5000);
    expect(waits({ message: "Slow down." })).toBeNull();
  });

  it("only what may pass is tried again", () => {
    const again = (status: number) =>
      troubleOf("OPENROUTER", status, { error: { code: status } }).again;
    expect([429, 500, 502, 503, 408].map(again)).not.toContain(false);
    expect([400, 401, 402, 403, 404].map(again)).not.toContain(true);
  });
});
