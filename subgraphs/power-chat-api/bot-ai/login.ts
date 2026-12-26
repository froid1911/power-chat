/**
 * Logging in with OpenRouter gets a bot a key of its own, on the account of
 * whoever logs in. The code that comes back with them is worth nothing
 * without the verifier, which never leaves the server.
 */
import { createHash, randomBytes } from "node:crypto";
import { asObject, asText, OPENROUTER } from "./providers.js";
import type { LoginEnd, LoginOptions, LoginStart } from "./types.js";

/** The only ends of a key OpenRouter's page can be opened with. */
const ENDS: Array<[days: number, name: string]> = [
  [365, "1-year"],
  [180, "180-days"],
  [90, "90-days"],
  [30, "30-days"],
  [7, "7-days"],
  [1, "1-day"],
];

const DEAD =
  "The login has run out or was used already. Log in with OpenRouter once more.";

/**
 * `returnTo`: https, or http on localhost, any port. Empty: OpenRouter shows
 * the code instead, for the person to copy. Limit and days are proposals that
 * can be changed there: `checkKey` says what it came to.
 */
export function beginLogin({
  returnTo,
  label,
  limitUsd,
  days,
}: LoginOptions): LoginStart {
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(24).toString("base64url");
  const url = new URL("https://openrouter.ai/auth");
  const ask = url.searchParams;
  if (returnTo) ask.set("callback_url", returnTo);
  ask.set(
    "code_challenge",
    createHash("sha256").update(verifier).digest("base64url"),
  );
  ask.set("code_challenge_method", "S256");
  ask.set("state", state);
  ask.set("key_label", label.trim().slice(0, 100));
  if (limitUsd !== undefined && limitUsd >= 0.01) {
    ask.set("limit", String(Math.floor(limitUsd * 100 + 1e-6) / 100));
  }
  if (days !== undefined) {
    // Rather a little shorter than asked for than longer.
    const [, name] = ENDS.find(([most]) => most <= days) ?? ENDS[5];
    ask.set("expiration", name);
  }
  return { url: url.href, state, verifier };
}

export async function finishLogin(
  { code, verifier }: { code: string; verifier: string },
  request: typeof fetch = fetch,
): Promise<LoginEnd> {
  let response: Response;
  let body: unknown;
  try {
    response = await request(`${OPENROUTER}/auth/keys`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        code: code.trim(),
        code_verifier: verifier,
        code_challenge_method: "S256",
      }),
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
    body = await response.json().catch(() => null);
  } catch {
    return {
      ok: false,
      message: "OpenRouter can't be reached right now. Try again later.",
    };
  }
  const key = asText(asObject(body)?.key);
  if (response.ok && key) return { ok: true, key };
  return {
    ok: false,
    message:
      response.status >= 500 || response.status === 429
        ? "OpenRouter is too busy right now. Try again in a few minutes."
        : DEAD,
  };
}
