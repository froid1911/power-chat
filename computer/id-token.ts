/**
 * Proves who signed in, as OpenAI asks for: signature, issuer, for whom,
 * until when, and that it belongs to this sign-in. Taken over from
 * knowledge-vault-app (sidecar/src/chatgpt/id-token.ts), same owner, same
 * licence.
 */
import { createPublicKey, verify } from "node:crypto";
import { asList, asObject, asText, type Json, parsed } from "./json.js";

/** The rest of the sentence "ChatGPT's answer isn't right: ...". */
export class WrongIdToken extends Error {}

const CLOCKS_DIFFER_S = 60;

const partOf = (segment: string): Json =>
  asObject(parsed(Buffer.from(segment, "base64url").toString("utf8"))) || {};

export type Expected = { issuer: string; clientId: string; nonce: string };

export function checkIdToken(
  token: string,
  expected: Expected,
  /** What OpenAI publishes: `{ keys: [...] }`. */
  published: unknown,
): { subject: string; plan: string } {
  const [head = "", body = "", signature = "", ...more] = token.split(".");
  if (!signature || more.length > 0) throw new WrongIdToken("it isn't signed.");
  const { alg, kid } = partOf(head);
  if (alg !== "RS256") throw new WrongIdToken("it is signed in another way.");
  const key = asList((asObject(published) || {}).keys)
    .map(asObject)
    .find((one) => one !== null && one.kty === "RSA" && one.kid === kid);
  if (!key || !isSigned(`${head}.${body}`, signature, key)) {
    throw new WrongIdToken("OpenAI didn't sign it.");
  }
  const claims = partOf(body);
  if (claims.iss !== expected.issuer) {
    throw new WrongIdToken("it isn't from OpenAI.");
  }
  const audience = Array.isArray(claims.aud)
    ? asList(claims.aud)
    : [claims.aud];
  if (!audience.includes(expected.clientId)) {
    throw new WrongIdToken("it is for another program.");
  }
  const now = Date.now() / 1000;
  if (typeof claims.exp !== "number" || claims.exp + CLOCKS_DIFFER_S < now) {
    throw new WrongIdToken("it has ended. Is this computer's clock right?");
  }
  if (claims.nonce !== expected.nonce) {
    throw new WrongIdToken("it belongs to another sign-in.");
  }
  const subject = asText(claims.sub);
  if (!subject) throw new WrongIdToken("it names no account.");
  const account = asObject(claims["https://api.openai.com/auth"]) || {};
  return { subject, plan: asText(account.chatgpt_plan_type) };
}

function isSigned(text: string, signature: string, key: Json): boolean {
  try {
    return verify(
      "RSA-SHA256",
      Buffer.from(text),
      createPublicKey({ key, format: "jwk" }),
      Buffer.from(signature, "base64url"),
    );
  } catch {
    return false;
  }
}
