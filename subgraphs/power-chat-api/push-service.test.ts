import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as webpush from "web-push";
import { pauseIn, PushService, reasonIn, serviceOf } from "./push-service.js";

vi.mock("web-push", async (load) => {
  const real = await load<typeof webpush>();
  return { ...real, sendNotification: vi.fn() };
});
const sending = vi.mocked(webpush.sendNotification);

const SECRET = "dEv1ce-t0ken-that-nobody-else-may-see-0123456789";
const payload = {
  title: "Ann in #general",
  body: "the secret plan",
  tag: "s1:c1",
  path: "/d/chat?channel=c1",
  icon: "drive-1",
  silent: false,
};
const refusal = (status: number, body = "", headers = {}) =>
  Object.assign(new Error("Received unexpected response code"), {
    statusCode: status,
    body,
    headers,
    endpoint: `https://fcm.googleapis.com/fcm/send/${SECRET}`,
  });

describe("sending", () => {
  let now = 0;
  let log: string[] = [];
  let keys = webpush.generateVAPIDKeys();
  let service: PushService;
  const device = (host = "fcm.googleapis.com") => ({
    endpoint: `https://${host}/fcm/send/${SECRET}`,
    p256dh: "p",
    auth: "a",
  });
  const tokens = () =>
    sending.mock.calls.map(([, , options]) => options.headers?.Authorization);
  const claims = (token = "") =>
    JSON.parse(
      Buffer.from(token.split(".")[1], "base64url").toString(),
    ) as Record<string, unknown>;

  beforeEach(() => {
    now = Date.now();
    log = [];
    keys = webpush.generateVAPIDKeys();
    sending.mockReset().mockResolvedValue({ statusCode: 201 });
    service = new PushService({
      keys: async () => keys,
      now: () => now,
      log: (text) => log.push(text),
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it("says who sends, as each push service wants it", async () => {
    expect(await service.send(device(), payload, 60)).toEqual({ status: 201 });
    const [, , options] = sending.mock.calls[0];
    expect(options).toMatchObject({ TTL: 60, urgency: "high" });
    expect(options.topic).toMatch(/^[\w-]{32}$/);
    const { aud, sub, exp } = claims(options.headers?.Authorization);
    expect(aud).toBe("https://fcm.googleapis.com");
    // Apple refuses a sender without a proper address, and a day is the most.
    expect(sub).toMatch(/^https:\/\/[^\s/]+\.[a-z]+$/);
    expect(Number(exp) - now / 1000).toBeGreaterThan(11 * 3600);
    expect(Number(exp) - now / 1000).toBeLessThan(24 * 3600);
  });

  it("signs once for many: Apple wants a new token at most hourly", async () => {
    await service.send(device(), payload, 60);
    now += 5 * 60 * 60_000;
    await service.send(device(), payload, 60);
    await service.send(device("web.push.apple.com"), payload, 60);
    const [first, second, apple] = tokens();
    expect(second).toBe(first);
    expect(claims(apple).aud).toBe("https://web.push.apple.com");
    // Long before it runs out, and when there are other keys.
    now += 2 * 60 * 60_000;
    await service.send(device(), payload, 60);
    expect(tokens()[3]).not.toBe(first);
    keys = webpush.generateVAPIDKeys();
    await service.send(device(), payload, 60);
    expect(tokens()[4]?.endsWith(`k=${keys.publicKey}`)).toBe(true);
  });

  it("signs anew and sends again where an old token is refused", async () => {
    const refused = refusal(403, "permission denied: invalid JWT provided\n");
    // A new one that is refused tells of something else, such as the clock.
    sending.mockRejectedValueOnce(refused);
    expect(await service.send(device(), payload, 60)).toEqual({
      status: 403,
      reason: "permission denied: invalid JWT provided",
      retryAfterMs: undefined,
    });
    now += 59 * 60_000;
    await service.send(device(), payload, 60);
    expect(new Set(tokens()).size).toBe(1);
    now += 60_000;
    sending.mockRejectedValueOnce(refused);
    expect(await service.send(device(), payload, 60)).toEqual({ status: 201 });
    expect(tokens()).toHaveLength(4);
    expect(tokens()[3]).not.toBe(tokens()[2]);
    // One set back, too: the token isn't valid yet.
    now -= 24 * 60 * 60_000;
    await service.send(device(), payload, 60);
    expect(tokens()[4]).not.toBe(tokens()[3]);
  });

  it("sends all again that were refused with the same old token", async () => {
    await service.send(device(), payload, 60);
    now += 60 * 60_000;
    const refused = refusal(403, "permission denied: invalid JWT provided");
    for (let i = 0; i < 3; i++) sending.mockRejectedValueOnce(refused);
    const three = [1, 2, 3].map(() => service.send(device(), payload, 60));
    expect(await Promise.all(three)).toEqual(
      three.map(() => ({ status: 201 })),
    );
    // Signed anew only once: Apple wants no more.
    const [old, ...rest] = tokens();
    expect(rest.slice(0, 3)).toEqual([old, old, old]);
    expect(new Set(rest.slice(3)).size).toBe(1);
    expect(rest[3]).not.toBe(old);
  });

  it("says in the log what was refused, but no address and no text", async () => {
    sending.mockRejectedValue(
      refusal(
        410,
        `push subscription https://x.y/${SECRET} or ${SECRET} has expired.\n`,
        { "retry-after": "30" },
      ),
    );
    const answer = await service.send(device(), payload, 60);
    expect(answer).toMatchObject({ status: 410, retryAfterMs: 30_000 });
    for (let i = 0; i < 5; i++) await service.send(device(), payload, 60);
    expect(log).toEqual([
      "fcm.googleapis.com refused a push: 410, push subscription … or … has expired.",
    ]);
    now += 60_000;
    await service.send(device(), payload, 60);
    expect(log[1]).toMatch(/\(5 more since then\)$/);
    expect(log.join()).not.toMatch(/dEv1ce|secret|Ann/);
  });

  it("takes no answer for an answer", async () => {
    sending.mockRejectedValue(
      Object.assign(new Error("connect"), { code: "ECONNREFUSED" }),
    );
    expect(await service.send(device(), payload, 60)).toMatchObject({
      status: 0,
    });
    expect(log).toEqual([
      "fcm.googleapis.com didn't take a push: ECONNREFUSED",
    ]);
  });
});

describe("what push services say", () => {
  it("is their reason, without markup", () => {
    expect(reasonIn('{"reason":"BadJwtToken"}')).toBe("BadJwtToken");
    expect(
      reasonIn(
        '{"code":410,"errno":106,"error":"Gone","message":"No such subscription","more_info":"http://x.y/z"}',
      ),
    ).toBe("Gone: No such subscription");
    expect(
      reasonIn("<HTML><TITLE>UnauthorizedRegistration</TITLE></HTML>"),
    ).toBe("UnauthorizedRegistration");
    expect(reasonIn(undefined)).toBe("");
  });
  it("is when to ask again: in seconds, or as a date", () => {
    const now = Date.parse("2026-12-25T10:00:00.000Z");
    expect(pauseIn("120", now)).toBe(120_000);
    expect(pauseIn("Fri, 25 Dec 2026 10:01:00 GMT", now)).toBe(60_000);
    expect(pauseIn("Fri, 25 Dec 2026 09:00:00 GMT", now)).toBeUndefined();
    expect(pauseIn("soon", now)).toBeUndefined();
    expect(pauseIn(undefined, now)).toBeUndefined();
  });
  it("comes from one of four", () => {
    const from = (host: string) => serviceOf(`https://${host}/x`);
    expect(from("fcm.googleapis.com")).toBe("Google");
    expect(from("jmt17.google.com")).toBe("Google");
    expect(from("updates.push.services.mozilla.com")).toBe("Mozilla");
    expect(from("web.push.apple.com")).toBe("Apple");
    expect(from("wns2-par02p.notify.windows.com")).toBe("Microsoft");
  });
});
