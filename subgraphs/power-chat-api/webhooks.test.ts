import type {
  IWebhookScope,
  WebhookReply,
} from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatServer } from "../../document-models/chat-server/index.js";
import { headerProblem } from "../../editors/power-chat/lib/webhooks.js";
import type { ServerState } from "./permissions.js";
import type { WebhookInput } from "./webhook-input.js";
import {
  setUpWebhooks,
  WEBHOOKS_NAMESPACE,
  type WebhooksDB,
} from "./webhook-store.js";
import { Arrivals, type NewMessage, WaitingLine } from "./webhook-intake.js";
import { Webhooks } from "./webhooks.js";

type Family = Parameters<IWebhookScope["register"]>[0];

const { actions, reducer, utils } = ChatServer;
const START = Date.parse("2026-12-26T10:00:00.000Z");
const joinedAt = "2026-12-22T10:00:00.000Z";
const SECRET = "a secret of theirs";

/** Ann and Ida are administrators, Bob is a member. */
const chat = [
  actions.addRole({
    id: "admin",
    name: "Admin",
    color: "#fff",
    permissions: ["ADMINISTRATOR"],
    hoist: true,
  }),
  ...["Ann", "Bob", "Ida"].map((name) =>
    actions.addMember({ id: name.toLowerCase(), name, joinedAt }),
  ),
  actions.assignRole({ memberId: "ann", roleId: "admin" }),
  actions.assignRole({ memberId: "ida", roleId: "admin" }),
  actions.addChannel({ id: "general", name: "general", kind: "TEXT" }),
  actions.addChannel({ id: "news", name: "news", kind: "ANNOUNCEMENT" }),
  actions.addChannel({ id: "talk", name: "talk", kind: "VOICE" }),
].reduce((doc, action) => {
  const next = reducer(doc, action);
  expect(next.operations.global.at(-1)?.error).toBeUndefined();
  return next;
}, utils.createDocument());

const INPUT: WebhookInput = {
  name: "Builds",
  color: "#60a5fa",
  picture: null,
  channelId: "general",
  signature: "NONE",
  signatureHeader: null,
  secret: null,
  mentions: false,
};
const PNG = Buffer.from("89504e470d0a1a0a00000000", "hex");
const picture = (bytes: Buffer, type = "png") =>
  `data:image/${type};base64,${bytes.toString("base64")}`;

const open: Webhooks[] = [];
afterEach(async () => {
  for (const hooks of open.splice(0)) await hooks.stop();
});

async function setUp() {
  const store = createTestRelationalDb();
  const db = await store.createNamespace<WebhooksDB>(WEBHOOKS_NAMESPACE);
  await setUpWebhooks(db);
  const world = {
    now: START,
    chats: new Map<string, ServerState>([
      ["s1", chat.state.global],
      ["s2", chat.state.global],
    ]),
    keptOut: new Set<string>(),
    formerNames: ["Annabel"],
    canPost: true,
    posted: [] as NewMessage[],
    changed: [] as string[],
    warnings: [] as string[],
    post: (): Promise<void> => Promise.resolve(),
    /** What was asked of those who have something follow, in its order. */
    told: [] as string[],
    coming: (): Promise<void> => Promise.resolve(),
    changing: (): Promise<void> => Promise.resolve(),
  };
  const hooks = new Webhooks({
    db: () => Promise.resolve(db),
    now: () => world.now,
    chat: (id) => Promise.resolve(world.chats.get(id) ?? null),
    isGone: (id) => Promise.resolve(!world.chats.has(id)),
    isShutOut: (_id, userId) => Promise.resolve(world.keptOut.has(userId)),
    people: (_id, { members }) =>
      Promise.resolve(
        members.map(({ id, name }) => ({
          id,
          name,
          former: name === "Ann" ? world.formerNames : [],
        })),
      ),
    formerNames: () => Promise.resolve(world.formerNames),
    canPost: () => world.canPost,
    post: async (message) => {
      await world.post();
      world.posted.push(message);
      world.told.push("posted");
    },
    coming: async ({ id, mayBeThere }) => {
      world.told.push(`coming ${mayBeThere ? id.slice(0, 3) : "new"}`);
      await world.coming();
      return () => Promise.resolve(void world.told.push("stored"));
    },
    changing: async (id, what) => {
      const facts = await hooks.facts(id);
      world.told.push(`${what} ${facts?.channelId} ${tokens.get(id)}`);
      await world.changing();
    },
    changed: (id) => world.changed.push(id),
    lock: (_key, task) => task(),
    warn: (text) => world.warnings.push(text),
  });
  open.push(hooks);

  // Switchboard's side: its addresses, and what it does with a delivery.
  const tokens = new Map<string, string>();
  let made = 0;
  let family: Family | undefined;
  const scope = {
    register: (spec: Family) => {
      family = spec;
      return Promise.resolve({
        endpointFor: (key: string) => {
          const token = tokens.get(key) ?? `token-${++made}`;
          tokens.set(key, token);
          return Promise.resolve({
            url: `http://localhost:7563/webhooks/${token}`,
            token,
            createdAt: START,
          });
        },
        revoke: (key: string) => Promise.resolve(void tokens.delete(key)),
        list: () => Promise.resolve([]),
      });
    },
  } as unknown as IWebhookScope;
  await hooks.start(scope);

  const send = async (
    url: string,
    body: string | Buffer,
    {
      method = "POST",
      headers = {},
      query = {},
      isSigned = true,
    }: {
      method?: string;
      headers?: Record<string, string>;
      query?: Record<string, string>;
      isSigned?: boolean;
    } = {},
  ): Promise<WebhookReply> => {
    const token = url.split("/").at(-1);
    const key = [...tokens].find(([, one]) => one === token)?.[0];
    if (!key || !family) return { status: 404 };
    const policy = await family.policyFor?.(key);
    if (!policy) return { status: 404 };
    if (policy.verify && !isSigned) return { status: 401 };
    return family.onRequest({
      key,
      method,
      headers,
      queryParams: query,
      raw: Buffer.from(body),
      body: undefined,
    } as never);
  };
  const state = () => world.chats.get("s1") as ServerState;
  const make = (input: Partial<WebhookInput> = {}, by = "ann") =>
    hooks.save("s1", state(), by, null, { ...INPUT, ...input });
  /** Another who isn't an administrator any more, or is one again. */
  const change = (...list: Parameters<typeof reducer>[1][]) => {
    const doc = list.reduce(
      (d, action) => reducer(d, action),
      world.chats.get("s1") === chat.state.global
        ? chat
        : { ...chat, state: { ...chat.state, global: state() } },
    );
    world.chats.set("s1", doc.state.global);
  };
  return { db, world, hooks, send, make, state, change, tokens, scope };
}
type World = Awaited<ReturnType<typeof setUp>>;
const list = async ({ hooks }: World, id: string) =>
  (await hooks.deliveries("s1", id)).map(({ result, reason, kind, count }) => ({
    result,
    reason,
    kind,
    count,
  }));
const told = (reply: WebhookReply): unknown => JSON.parse(String(reply.body));
/** The code that a call fails with. */
const codeOf = async (task: () => Promise<unknown>) => {
  try {
    await task();
    return "none";
  } catch (error) {
    return (error as { extensions?: { code?: string } }).extensions?.code;
  }
};
const event = (id: string, title = "It broke") =>
  [
    JSON.stringify({
      action: "opened",
      issue: {
        number: 7,
        title,
        html_url: "https://github.com/o/r/issues/7",
      },
      repository: { full_name: "o/r" },
      sender: { login: "cat" },
    }),
    {
      headers: {
        "content-type": "application/json",
        "x-github-event": "issues",
        "x-github-delivery": id,
      },
    },
  ] as const;

describe("settings of a webhook", () => {
  it("make one that writes under its own name", async () => {
    const world = await setUp();
    const hook = await world.make({ picture: picture(PNG) });
    expect(hook).toMatchObject({
      name: "Builds",
      url: "/webhooks/token-1",
      hasSecret: false,
      standing: "ON",
      madeBy: "ann",
      madeByName: "Ann",
      lastAt: null,
    });
    expect(world.world.changed).toEqual(["s1"]);
    expect(await world.hooks.faces("s1")).toEqual([
      {
        id: `webhook:${hook.id}`,
        name: "Builds",
        color: "#60a5fa",
        picture: picture(PNG),
      },
    ]);
  });

  it.each<[string, Partial<WebhookInput>]>([
    ["INVALID_NAME", { name: "  " }],
    ["INVALID_NAME", { name: "x".repeat(61) }],
    ["NAME_TAKEN", { name: "BOB" }],
    ["NAME_TAKEN", { name: "annabel" }],
    ["NAME_TAKEN", { name: "Everyone" }],
    ["INVALID_COLOR", { color: "url(https://evil.example)" }],
    ["INVALID_CHANNEL", { channelId: "talk" }],
    ["INVALID_CHANNEL", { channelId: "elsewhere" }],
    ["INVALID_PICTURE", { picture: "https://evil.example/a.png" }],
    ["INVALID_PICTURE", { picture: picture(Buffer.from("<svg/>"), "svg+xml") }],
    ["INVALID_PICTURE", { picture: picture(Buffer.from("<svg/>")) }],
    ["INVALID_PICTURE", { picture: picture(Buffer.alloc(49 * 1024)) }],
    ["SECRET_REQUIRED", { signature: "GITHUB" }],
    ["INVALID_SECRET", { signature: "GITHUB", secret: "short" }],
    [
      "INVALID_HEADER",
      { signature: "TOKEN", secret: SECRET, signatureHeader: "a b" },
    ],
    [
      "INVALID_HEADER",
      {
        signature: "TOKEN",
        secret: SECRET,
        signatureHeader: "x".repeat(65),
      },
    ],
  ])("refuse with %s: %j", async (code, input) => {
    const { make } = await setUp();
    expect(await codeOf(() => make(input))).toBe(code);
  });

  it("take every name of a header that the form takes", async () => {
    const { make } = await setUp();
    for (const signatureHeader of ["X_Token", "x.token", "X-Webhook-Token"]) {
      expect(headerProblem(signatureHeader)).toBeNull();
      expect(
        await make({ signature: "TOKEN", secret: SECRET, signatureHeader }),
      ).toMatchObject({ signatureHeader });
    }
  });

  it("keep the secret until another kind of signature needs its own", async () => {
    const { hooks, make, state, db } = await setUp();
    const { id } = await make({ signature: "TOKEN", secret: SECRET });
    const save = (input: Partial<WebhookInput>) =>
      hooks.save("s1", state(), "ann", id, { ...INPUT, ...input });
    expect(
      await save({
        signature: "TOKEN",
        signatureHeader: "X-Key",
        name: "Other",
      }),
    ).toMatchObject({ hasSecret: true, signatureHeader: "X-Key" });
    expect(await codeOf(() => save({ signature: "HMAC" }))).toBe(
      "SECRET_REQUIRED",
    );
    expect(await save({})).toMatchObject({ hasSecret: false });
    const row = await db.selectFrom("webhooks").select("secret").execute();
    expect(row).toEqual([{ secret: null }]);
  });

  it("allow 25 in a chat", async () => {
    const { make } = await setUp();
    for (let i = 0; i < 25; i++) await make({ name: `Hook ${i}` });
    expect(await codeOf(() => make())).toBe("TOO_MANY_WEBHOOKS");
  });

  it("know nothing of another chat's", async () => {
    const { hooks, make, state } = await setUp();
    const { id } = await make();
    for (const task of [
      () => hooks.save("s2", state(), "ann", id, INPUT),
      () => hooks.pause("s2", state(), "ann", id, true),
      () => hooks.renew("s2", state(), id),
      () => hooks.test("s2", id),
      () => hooks.deliveries("s2", id),
      () => hooks.remove("s2", id),
    ]) {
      expect(await codeOf(task)).toBe("WEBHOOK_NOT_FOUND");
    }
    expect(await hooks.list("s2", state())).toEqual([]);
    expect(await hooks.list("s1", state())).toHaveLength(1);
  });
});

describe("a delivery", () => {
  it("becomes a message, and the list tells of it", async () => {
    const world = await setUp();
    const { id, url } = await world.make();
    expect(await world.send(url, "It works")).toMatchObject({
      status: 200,
      body: "ok",
    });
    const [message] = world.world.posted;
    expect(message).toMatchObject({
      channelId: "general",
      channelName: "general",
      authorId: `webhook:${id}`,
      authorName: "Builds",
      authorColor: "#60a5fa",
      content: "It works",
    });
    const [row] = await world.hooks.deliveries("s1", id);
    expect(row).toMatchObject({
      result: "TAKEN",
      reason: null,
      kind: "Text",
      bytes: 8,
      messageId: message.id,
    });
    expect((await world.hooks.list("s1", world.state()))[0]).toMatchObject({
      lastResult: "TAKEN",
      lastAt: new Date(START).toISOString(),
    });
  });

  it("is answered as its service expects", async () => {
    const { make, send, world } = await setUp();
    const { url } = await make();
    const headers = { "content-type": "application/json" };
    const discord = JSON.stringify({ content: "Hi", username: "Ann" });
    expect(await send(url, discord, { headers })).toEqual({ status: 204 });
    const waited = await send(url, discord, {
      headers,
      query: { wait: "true" },
    });
    expect(waited.status).toBe(200);
    expect(told(waited)).toMatchObject({
      id: world.posted[1].id,
      content: "Hi",
      author: { username: "Builds", bot: true },
    });
    const slack = JSON.stringify({ text: "Hi" });
    expect(await send(url, slack, { headers })).toEqual({
      status: 200,
      body: "ok",
    });
    // The name in the settings wins.
    expect(new Set(world.posted.map((m) => m.authorName))).toEqual(
      new Set(["Builds"]),
    );
  });

  it("notifies people only where that is allowed", async () => {
    const { make, send, world } = await setUp();
    const quiet = await make();
    const loud = await make({ name: "Alarms", mentions: true });
    const text = "@everyone @here @Bob @annabel and me@here.example";
    await send(quiet.url, text);
    await send(loud.url, text);
    expect(world.posted.map((m) => m.content)).toEqual([
      "@\u200beveryone @\u200bhere @\u200bBob @\u200bannabel and me@here.example",
      text,
    ]);
  });

  it("is refused with its reason: method, size, what nobody can read", async () => {
    const world = await setUp();
    const { id, url } = await world.make();
    const { send } = world;
    const get = await send(url, "", { method: "GET" });
    expect(get).toMatchObject({ status: 405, headers: { allow: "POST" } });
    expect((await send(url, Buffer.alloc(300 * 1024, "a"))).status).toBe(413);
    const headers = { "content-type": "application/json" };
    const broken = await send(url, '{"text": "Hel', { headers });
    expect(broken.status).toBe(400);
    expect(told(broken)).toEqual({ message: expect.any(String) as string });
    const rows = await world.hooks.deliveries("s1", id);
    expect(rows.map(({ result }) => result)).toEqual([
      "REFUSED",
      "REFUSED",
      "REFUSED",
    ]);
    expect(rows.every((row) => /^[A-Z].*[.)]$/.test(row.reason ?? ""))).toBe(
      true,
    );
    expect(world.world.posted).toEqual([]);
  });

  it("writes nothing while paused, without a channel, or without an administrator", async () => {
    const world = await setUp();
    const { hooks, make, send, state, change } = world;
    const { id, url } = await make({ channelId: "news" });
    const standing = async () => (await hooks.list("s1", state()))[0].standing;
    const status = async () => (await send(url, "Hi")).status;
    expect(await status()).toBe(200);

    await hooks.pause("s1", state(), "ann", id, true);
    expect([await standing(), await status()]).toEqual(["PAUSED", 403]);
    await hooks.pause("s1", state(), "ann", id, false);
    expect([await standing(), await status()]).toEqual(["ON", 200]);

    // Banned, though still on the list of members.
    world.world.keptOut.add("ann");
    expect([await standing(), await status()]).toEqual(["MAKER_GONE", 403]);
    world.world.keptOut.clear();
    change(actions.unassignRole({ memberId: "ann", roleId: "admin" }));
    expect([await standing(), await status()]).toEqual(["MAKER_GONE", 403]);
    // Another administrator changing its name doesn't take it over yet.
    await hooks.save("s1", state(), "ida", id, { ...INPUT, channelId: "news" });
    expect(await standing()).toBe("MAKER_GONE");
    await hooks.pause("s1", state(), "ida", id, false);
    expect((await hooks.list("s1", state()))[0]).toMatchObject({
      standing: "ON",
      madeBy: "ida",
    });
    expect(await status()).toBe(200);

    change(actions.removeChannel({ id: "news" }));
    expect([await standing(), await status()]).toEqual(["CHANNEL_GONE", 403]);
    expect(world.world.posted).toHaveLength(3);
    const reasons = (await list(world, id)).map((row) => row.reason);
    expect(new Set(reasons).size).toBe(5);
    // Only one of the two times the maker had lost the role.
    const lost = reasons.filter((why) => why?.includes("no longer an admin"));
    expect(lost).toHaveLength(1);
    expect(reasons).toContainEqual(expect.stringContaining("can't open"));
  });

  it("goes to the new address only, and to none of a deleted webhook", async () => {
    const { hooks, make, send, state, db } = await setUp();
    const { id, url } = await make();
    const renewed = await hooks.renew("s1", state(), id);
    expect(renewed.url).not.toBe(url);
    expect((await send(url, "Hi")).status).toBe(404);
    expect((await send(renewed.url, "Hi")).status).toBe(200);
    await hooks.remove("s1", id);
    expect((await send(renewed.url, "Hi")).status).toBe(404);
    expect(
      await db.selectFrom("webhook_deliveries").selectAll().execute(),
    ).toEqual([]);
  });

  it("ends with its chat, whose webhooks are taken away", async () => {
    const { world, make, send, db, tokens } = await setUp();
    const { url } = await make();
    await send(url, "Hi");
    world.chats.delete("s1");
    expect((await send(url, "Hi")).status).toBe(404);
    await vi.waitFor(async () => {
      expect(await db.selectFrom("webhooks").selectAll().execute()).toEqual([]);
    });
    expect(tokens.size).toBe(0);
  });

  it("can be tried out, with a message or the reason why not", async () => {
    const { hooks, make, state, world } = await setUp();
    const { id } = await make();
    expect(await hooks.test("s1", id)).toMatchObject({
      result: "TAKEN",
      kind: "Test",
    });
    expect(world.posted).toHaveLength(1);
    await hooks.pause("s1", state(), "ann", id, true);
    expect(await hooks.test("s1", id)).toMatchObject({
      result: "REFUSED",
      reason: "This webhook is paused.",
    });
  });
});

describe("a delivery that comes again", () => {
  it("writes nothing when it was taken", async () => {
    const world = await setUp();
    const { id, url } = await world.make();
    expect((await world.send(url, ...event("d-1"))).status).toBe(200);
    expect((await world.send(url, ...event("d-1"))).status).toBe(200);
    expect((await world.send(url, ...event("d-2"))).status).toBe(200);
    expect(world.world.posted).toHaveLength(2);
    expect(
      (await list(world, id)).filter((r) => r.result === "IGNORED"),
    ).toHaveLength(1);
  });

  it("writes one message when both come at once", async () => {
    const { world, make, send } = await setUp();
    const { url } = await make();
    const replies = await Promise.all(
      [1, 2, 3].map(() => send(url, ...event("d-1"))),
    );
    expect(replies.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(world.posted).toHaveLength(1);
  });

  it("may come again when it failed, as the same message", async () => {
    const world = await setUp();
    const { id, url } = await world.make();
    world.world.post = () =>
      Promise.reject(new Error("the documents are busy"));
    const failed = await world.send(url, ...event("d-1"));
    expect(failed).toMatchObject({
      status: 503,
      headers: { "retry-after": "10" },
      unprocessed: true,
    });
    world.world.post = () => Promise.resolve();
    expect((await world.send(url, ...event("d-1"))).status).toBe(200);
    expect(world.world.posted[0].mayBeThere).toBe(true);
    expect((await list(world, id)).map((r) => r.result).sort()).toEqual([
      "FAILED",
      "TAKEN",
    ]);
  });
});

describe("a flood", () => {
  it("gets twenty places in the line, and the rest is told to come back", async () => {
    const world = await setUp();
    const { id, url } = await world.make();
    let inside = 0;
    let most = 0;
    world.world.post = async () => {
      most = Math.max(most, ++inside);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inside--;
    };
    const replies = await Promise.all(
      Array.from({ length: 200 }, (_, i) => world.send(url, `Message ${i}`)),
    );
    const refused = replies.filter((r) => r.status === 429);
    expect(refused).toHaveLength(180);
    expect(refused[0].headers).toEqual({ "retry-after": "10" });
    expect(told(refused[0])).toMatchObject({ retry_after: 10, global: false });
    expect(most).toBe(1);
    expect(world.world.posted).toHaveLength(20);
    // One row for all that were turned away.
    const rows = await list(world, id);
    expect(rows).toHaveLength(21);
    expect(rows.find((r) => r.result === "REFUSED")?.count).toBe(180);
  });

  it("is held to sixty messages a minute for each webhook", async () => {
    const world = await setUp();
    const { url } = await world.make();
    const other = await world.make({ name: "Other" });
    const statuses: number[] = [];
    for (let i = 0; i < 61; i++) {
      statuses.push((await world.send(url, `${i}`)).status);
    }
    expect(statuses.filter((s) => s === 200)).toHaveLength(60);
    expect(statuses.at(-1)).toBe(429);
    expect((await world.send(other.url, "Hi")).status).toBe(200);
    world.world.now += 61_000;
    expect((await world.send(url, "Hi")).status).toBe(200);
  });

  it("of different refusals leaves only some rows", async () => {
    const world = await setUp();
    const { id, url } = await world.make();
    const headers = {
      "content-type": "application/json",
      "x-github-event": "ping",
    };
    for (let i = 0; i < 60; i++) {
      await world.send(url, "{}", {
        headers: { ...headers, "x-github-event": `odd_${i}` },
      });
    }
    const rows = await list(world, id);
    expect(rows.length).toBeLessThanOrEqual(21);
    expect(rows.reduce((sum, r) => sum + r.count, 0)).toBe(60);
  });

  it("starts another row after a minute", async () => {
    const world = await setUp();
    const { id, url } = await world.make();
    await world.send(url, "", { method: "GET" });
    await world.send(url, "", { method: "GET" });
    world.world.now += 61_000;
    await world.send(url, "", { method: "GET" });
    expect((await list(world, id)).map((r) => r.count)).toEqual([1, 2]);
  });
});

describe("what doesn't get here", () => {
  it("is refused for its signature, and the list says so", async () => {
    const world = await setUp();
    const { id, url } = await world.make({
      signature: "GITHUB",
      secret: SECRET,
    });
    for (let i = 0; i < 3; i++)
      await world.send(url, "Hi", { isSigned: false });
    expect((await world.send(url, "Hi")).status).toBe(200);
    // Some may still be on their way.
    expect(await list(world, id)).toHaveLength(1);
    world.world.now += 11_000;
    const refused = (await list(world, id)).find((r) => r.result === "REFUSED");
    expect(refused).toMatchObject({ count: 3, kind: null });
    expect(refused?.reason).toMatch(/signature is missing or wrong/);
    expect(await list(world, id)).toHaveLength(2);
  });

  it.each([
    ["GITHUB", { scheme: "hmac-prefixed", secret: SECRET }],
    ["STRIPE", { scheme: "hmac-timestamped", secret: SECRET }],
    ["TOKEN", { scheme: "token", secret: SECRET, header: "X-Key" }],
    ["HMAC", { scheme: "hmac", secret: SECRET, header: "X-Key" }],
  ] as const)("is checked by Switchboard: %s", async (signature, verify) => {
    const { hooks, make } = await setUp();
    const { id } = await make({
      signature,
      secret: SECRET,
      signatureHeader: "X-Key",
    });
    expect((await hooks.policyFor(id))?.verify).toEqual(verify);
  });

  it("leaves nothing behind when its address is made up", async () => {
    const { hooks, make } = await setUp();
    const { id } = await make();
    for (let i = 0; i < 20; i++) {
      expect(await hooks.policyFor(`made-up-${i}`)).toBeUndefined();
    }
    await hooks.policyFor(id);
    const { known } = hooks as unknown as { known: Map<string, unknown> };
    expect([...known.keys()]).toEqual([id]);
  });

  it("is told to come back while the archive isn't ready", async () => {
    const world = await setUp();
    const { id, url } = await world.make();
    world.world.canPost = false;
    expect(await world.send(url, "Hi")).toMatchObject({
      status: 503,
      headers: { "retry-after": "10" },
    });
    expect((await list(world, id))[0].result).toBe("FAILED");
  });

  it("never throws, nor says in the log what came or where", async () => {
    const world = await setUp();
    const { url } = await world.make({ signature: "TOKEN", secret: SECRET });
    world.world.post = () => Promise.reject(new Error("no room"));
    expect((await world.send(url, "the text of a stranger")).status).toBe(503);
    const log = world.world.warnings.join("\n");
    expect(log).toMatch(/no room/);
    for (const hidden of ["stranger", "token-", SECRET]) {
      expect(log).not.toContain(hidden);
    }
  });
});

describe("switching off", () => {
  it("leaves what was noted in the list, and takes nothing more", async () => {
    const world = await setUp();
    const { hooks, make, send, state, scope } = world;
    const { id, url } = await make();
    await send(url, "", { method: "GET" });
    await hooks.stop();
    expect(hooks.isOn).toBe(false);
    expect((await send(url, "Hi")).status).toBe(503);
    expect(await codeOf(() => hooks.list("s1", state()))).toBe("WEBHOOKS_OFF");
    // Members still see who wrote what is there.
    expect(await hooks.faces("s1")).toHaveLength(1);
    await hooks.start(scope);
    expect((await hooks.list("s1", state()))[0].url).toBe(url);
    expect(await list(world, id)).toHaveLength(1);
    expect((await send(url, "Hi")).status).toBe(200);
  });
});

describe("the waiting line", () => {
  it("goes on after one that fails", async () => {
    const line = new WaitingLine(2);
    const failed = line.join(() => Promise.reject(new Error("no")));
    const done = line.join(() => Promise.resolve("yes"));
    expect(line.isFull).toBe(true);
    await expect(failed).rejects.toThrow("no");
    expect(await done).toBe("yes");
    expect(line.isFull).toBe(false);
  });
});

describe("arrivals", () => {
  it("tell once of those that didn't come", () => {
    const arrivals = new Arrivals();
    arrivals.expect("a", 0);
    arrivals.expect("a", 1);
    arrivals.expect("b", 2);
    arrivals.came("a");
    expect(arrivals.missing(5_000)).toEqual([]);
    expect(arrivals.missing(20_000)).toEqual([
      { id: "a", count: 1 },
      { id: "b", count: 1 },
    ]);
    expect(arrivals.missing(40_000)).toEqual([]);
  });
});

describe("what is to follow from a message", () => {
  it("is noted before the message is stored", async () => {
    const world = await setUp();
    const { url } = await world.make();
    await world.send(url, "It broke");
    expect(world.world.told).toEqual(["coming new", "posted", "stored"]);
    world.world.told.length = 0;
    await world.send(url, ...event("d-1"));
    // One with an id of its own may have been stored before.
    expect(world.world.told).toEqual(["coming wh-", "posted", "stored"]);
  });

  it("refuses the message where it can't be noted", async () => {
    const { world, send, make } = await setUp();
    const { url } = await make();
    world.coming = () => Promise.reject(new Error("no database"));
    expect(await send(url, "It broke")).toMatchObject({ status: 503 });
    expect(world.posted).toEqual([]);
  });

  it("isn't asked for by a test", async () => {
    const { world, hooks, make } = await setUp();
    const { id } = await make();
    expect(await hooks.test("s1", id)).toMatchObject({ result: "TAKEN" });
    expect(world.posted).toHaveLength(1);
    expect(world.told).toEqual(["posted"]);
  });
});

describe("a webhook that becomes another one", () => {
  const SIGNED = { signature: "GITHUB" as const, secret: SECRET };

  it("tells of it before it changes", async () => {
    const { world, hooks, state, make, tokens } = await setUp();
    const { id } = await make(SIGNED);
    const save = (more: Partial<WebhookInput>) =>
      hooks.save("s1", state(), "ann", id, { ...INPUT, ...SIGNED, ...more });
    await save({ name: "Other", color: null, mentions: true, secret: null });
    await hooks.pause("s1", state(), "ann", id, true);
    await hooks.pause("s1", state(), "ann", id, false);
    expect(world.told).toEqual([]);
    const first = tokens.get(id);
    await hooks.renew("s1", state(), id);
    const next = tokens.get(id);
    expect(next).not.toBe(first);
    await save({ channelId: "news" });
    await save({ channelId: "news", secret: "another secret" });
    await save({ channelId: "news", signature: "NONE", secret: null });
    await hooks.pause("s1", state(), "ida", id, false);
    expect(world.told).toEqual([
      `ADDRESS general ${first}`,
      `CHANNEL general ${next}`,
      `SIGNATURE news ${next}`,
      `SIGNATURE news ${next}`,
      `OWNER news ${next}`,
    ]);
  });

  it("stays as it was where nobody could be told", async () => {
    const { world, hooks, state, make, tokens } = await setUp();
    const { id } = await make();
    const before = await hooks.facts(id);
    world.changing = () => Promise.reject(new Error("no database"));
    const token = tokens.get(id);
    await expect(hooks.renew("s1", state(), id)).rejects.toThrow();
    await expect(
      hooks.save("s1", state(), "ann", id, { ...INPUT, channelId: "news" }),
    ).rejects.toThrow();
    await expect(
      hooks.pause("s1", state(), "ida", id, false),
    ).rejects.toThrow();
    expect(tokens.get(id)).toBe(token);
    expect(await hooks.facts(id)).toEqual(before);
  });

  it("has another seal for each part, and none of them says what it is", async () => {
    const { hooks, state, make } = await setUp();
    const { id } = await make(SIGNED);
    const seals = async () => (await hooks.facts(id))?.seals ?? {};
    const before = await seals();
    expect(JSON.stringify(before)).not.toMatch(/secret|token|general|ann/);
    const after = async (change: Promise<unknown>) => {
      const old = await seals();
      await change;
      const now = await seals();
      return Object.keys(now).filter(
        (part) =>
          now[part as keyof typeof now] !== old[part as keyof typeof old],
      );
    };
    const save = (more: Partial<WebhookInput>) =>
      hooks.save("s1", state(), "ann", id, { ...INPUT, ...SIGNED, ...more });
    expect(await after(save({ name: "Other" }))).toEqual([]);
    expect(await after(save({ secret: "another secret" }))).toEqual([
      "SIGNATURE",
    ]);
    expect(await after(save({ channelId: "news", secret: null }))).toEqual([
      "CHANNEL",
    ]);
    expect(await after(hooks.renew("s1", state(), id))).toEqual(["ADDRESS"]);
    expect(await after(hooks.pause("s1", state(), "ida", id, false))).toEqual([
      "OWNER",
    ]);
  });

  it("is known until the very end, and is nothing once it is deleted", async () => {
    const { hooks, make } = await setUp();
    const { id } = await make();
    const other = await make();
    await hooks.remove("s1", other.id);
    await hooks.stop();
    expect(hooks.isOn).toBe(false);
    expect(await hooks.facts(id)).toMatchObject({ standing: "ON" });
    expect(await hooks.facts(other.id)).toBeNull();
  });
});
