/**
 * Talks to the browsers' push services, by the rules of each: Google, Mozilla,
 * Apple and Microsoft. What they refuse is said in the server's log, without
 * the address, which is a secret, and without the text.
 */
import { createHash } from "node:crypto";
import * as webpush from "web-push";
import type { PushAnswer, PushPayload } from "./push-send.js";

/** Push services want to know whom to contact about a sender. */
const SUBJECT = "https://www.powerhouse.inc";
/** A signed token says who sends. It lasts 12 hours, and is used for half. */
const SIGN_EVERY_MS = 6 * 60 * 60 * 1000;
/** Apple wants no new one more often than this, also where one is refused. */
const SIGN_AGAIN_MS = 60 * 60 * 1000;
/** The same refusal is said once in this time, with how often it came. */
const SAY_EVERY_MS = 60_000;
const TIMEOUT_MS = 10_000;

type Device = { endpoint: string; p256dh: string; auth: string };
type Keys = { publicKey: string; privateKey: string };
type Signed = { at: number; token: string };

/** Who runs the service behind an address, as people know it. */
export function serviceOf(endpoint: string): string {
  const { hostname } = new URL(endpoint);
  if (hostname.endsWith(".google.com") || hostname.endsWith(".googleapis.com"))
    return "Google";
  if (hostname.endsWith(".mozilla.com")) return "Mozilla";
  if (hostname.endsWith(".apple.com")) return "Apple";
  return "Microsoft";
}

/** Why it refused, in its own words, without anything that may be a secret. */
export function reasonIn(body: unknown): string {
  if (typeof body !== "string") return "";
  let text = body;
  try {
    const said = JSON.parse(body) as Record<string, unknown>;
    // Apple gives a reason, Mozilla an error and a message.
    text = [said.reason, said.error, said.message]
      .filter((part) => typeof part === "string")
      .join(": ");
  } catch {
    // Google and Microsoft write plain text or a page.
  }
  return text
    .replace(/<[^>]*>/g, " ")
    .replace(/https?:\S+|\S{40,}/g, "…")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

/** When to ask again: seconds, or a date. */
export function pauseIn(header: unknown, now: number): number | undefined {
  if (typeof header !== "string") return undefined;
  const ms = /^\d+$/.test(header)
    ? Number(header) * 1000
    : Date.parse(header) - now;
  return ms > 0 ? ms : undefined;
}

export class PushService {
  private readonly signed = new Map<string, Signed>();
  private readonly said = new Map<string, { at: number; more: number }>();

  constructor(
    private readonly deps: {
      keys(): Promise<Keys>;
      now(): number;
      log(text: string): void;
    },
  ) {}

  /** Sends to one device. Never throws: no answer is an answer too. */
  async send(
    device: Device,
    payload: PushPayload,
    ttlSeconds: number,
  ): Promise<PushAnswer> {
    const { answer, signed } = await this.request(device, payload, ttlSeconds);
    if (answer.status !== 401 && answer.status !== 403) return answer;
    // The token may be too old, such as after the server slept.
    if (!signed || this.deps.now() - signed.at < SIGN_AGAIN_MS) return answer;
    const { origin } = new URL(device.endpoint);
    // Another send that was refused with it may have signed anew already.
    if (this.signed.get(origin) === signed) this.signed.delete(origin);
    return (await this.request(device, payload, ttlSeconds)).answer;
  }

  private async request(
    device: Device,
    payload: PushPayload,
    ttlSeconds: number,
  ): Promise<{ answer: PushAnswer; signed?: Signed }> {
    const { deps } = this;
    const { origin, host } = new URL(device.endpoint);
    let answer: PushAnswer;
    let signed: Signed | undefined;
    try {
      signed = this.token(origin, await deps.keys());
      const { statusCode } = await webpush.sendNotification(
        {
          endpoint: device.endpoint,
          keys: { p256dh: device.p256dh, auth: device.auth },
        },
        JSON.stringify(payload),
        {
          headers: { Authorization: signed.token },
          TTL: ttlSeconds,
          urgency: "high",
          timeout: TIMEOUT_MS,
          // A phone that was off gets a channel's newest notification only.
          topic: createHash("sha256")
            .update(payload.tag)
            .digest("base64url")
            .slice(0, 32),
        },
      );
      return { answer: { status: statusCode }, signed };
    } catch (error) {
      const refusal = error as Partial<webpush.WebPushError>;
      answer = {
        status: refusal.statusCode ?? 0,
        reason: refusal.statusCode
          ? reasonIn(refusal.body)
          : String((error as NodeJS.ErrnoException).code ?? "no answer"),
        retryAfterMs: pauseIn(refusal.headers?.["retry-after"], deps.now()),
      };
    }
    const { status, reason } = answer;
    this.say(
      status
        ? `${host} refused a push: ${status}${reason ? `, ${reason}` : ""}`
        : `${host} didn't take a push: ${reason}`,
    );
    return { answer, signed };
  }

  private token(origin: string, { publicKey, privateKey }: Keys): Signed {
    const now = this.deps.now();
    const known = this.signed.get(origin);
    const isFresh = known && now >= known.at && now - known.at < SIGN_EVERY_MS;
    if (isFresh && known.token.endsWith(`k=${publicKey}`)) return known;
    const { Authorization: token } = webpush.getVapidHeaders(
      origin,
      SUBJECT,
      publicKey,
      privateKey,
      "aes128gcm",
    );
    const signed = { at: now, token };
    this.signed.set(origin, signed);
    return signed;
  }

  private say(text: string): void {
    const now = this.deps.now();
    const before = this.said.get(text);
    if (before && now - before.at < SAY_EVERY_MS) {
      before.more++;
      return;
    }
    this.said.set(text, { at: now, more: 0 });
    if (this.said.size > 100) {
      for (const oldest of this.said.keys()) {
        this.said.delete(oldest);
        break;
      }
    }
    const more = before?.more ? ` (${before.more} more since then)` : "";
    this.deps.log(`${text}${more}`);
  }
}
