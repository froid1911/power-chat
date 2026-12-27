/** A service bot with a key, and the program that calls with it. For tests. */
import { expect, vi } from "vitest";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { ANN, CLEO, setUp, type World } from "../outgoing-stand-in.js";
import type { OrderBody } from "../outgoing-bodies.js";
import { Power } from "../stand-in-db.js";
import { serviceBotRoutes } from "./routes.js";

export type Reply = {
  status: number;
  headers: Headers;
  body: Record<string, unknown>;
};
export type Lent = { lease: string; lentUntil: string; body: OrderBody };

type Options = {
  key?: string | null;
  headers?: Record<string, string>;
  signal?: AbortSignal;
};

const team = { serverId: "team", userId: ANN };

/** Calls one of the routes as Switchboard would. */
export async function callOn(
  { current }: Pick<World, "current">,
  key: string | null,
  [method, path]: readonly [method: string, path: string],
  body?: object,
  { headers = {}, signal }: Options = {},
): Promise<Reply> {
  for (const route of serviceBotRoutes(() => current.api.outgoing.byKey)) {
    const names: string[] = [];
    const pattern = route.path.replace(/:(\w+)/g, (_, name: string) => {
      names.push(name);
      return "([^/]+)";
    });
    const found = new RegExp(`^${pattern}$`).exec(`bots/v1/${path}`);
    if (!found || route.method !== method.toLowerCase()) continue;
    const response = await route.handler(
      new Request(`https://chat.example/bots/v1/${path}`, {
        method,
        headers: { ...(key && { authorization: `Bearer ${key}` }), ...headers },
        ...(body && { body: JSON.stringify(body) }),
      }),
      {
        params: Object.fromEntries(
          names.map((name, i) => [name, found[i + 1]]),
        ),
        signal,
      },
    );
    const text = await response.text();
    return {
      ...{ status: response.status, headers: response.headers },
      body: text ? (JSON.parse(text) as Record<string, unknown>) : {},
    };
  }
  throw new Error(`no route ${method} ${path}`);
}

/** A chat with a bot that everybody may ask and whose program has a key. */
export async function withKey(
  settings: Record<string, unknown> = {},
  options: Parameters<typeof setUp>[0] = {},
) {
  const world = await setUp(options);
  const warned = vi.spyOn(console, "warn").mockReturnValue();
  const isPush = settings.via === "PUSH";
  const { id } = await world.make({
    ...(!isPush && { via: "PULL", address: null, secret: null }),
    ...{ who: "EVERYONE", scopes: ["messages:write"], ...settings },
  });
  const makeKey = async (webhookId = id, who = ANN) =>
    await world.ask<{ secret: string; key: { id: string } }>(
      "powerChatMakeOutgoingKey",
      who,
      { ...team, userId: who, webhookId },
    );
  const made = await makeKey();
  const call = (
    way: readonly [string, string],
    body?: object,
    { key = made.secret, ...more }: Options = {},
  ) => callOn(world, key, way, body, more);
  const take = async (wait = 0, more?: Options) => {
    const reply = await call(["POST", "events/take"], { wait }, more);
    expect(reply).toMatchObject({ status: 200 });
    return reply.body.events as Lent[];
  };
  const ack = (lent: readonly Lent[], more?: Options) =>
    call(
      ["POST", "events/ack"],
      {
        events: lent.map(({ lease, body }) => ({
          ...{ lease, delivery: body.delivery },
        })),
      },
      more,
    );
  const say = (body: object, headers?: Record<string, string>) =>
    call(
      ["POST", "messages"],
      { channelId: world.general, ...body },
      {
        headers,
      },
    );
  /** Changes the chat itself, which tells the bot's server nothing. */
  const inChat = (
    ...list: Array<Parameters<typeof ChatServer.reducer>[1]>
  ): void => {
    for (const action of list) {
      const next = ChatServer.reducer(world.world.chats.get("team")!, action);
      expect(next.operations.global.at(-1)?.error).toBeUndefined();
      world.world.chats.set("team", next);
    }
  };
  const order = (text = "fix it", more = {}) =>
    world.post(`@fleet ${text}`, { as: CLEO, ...more });
  const under = (messageId: string) =>
    world.messages().filter(({ replyToId }) => replyToId === messageId);
  const rows = async () =>
    (await world.db())
      .selectFrom("outgoing_deliveries")
      .selectAll()
      .orderBy("at")
      .execute();
  /** The power goes off as a test says, and after it the server starts. */
  const during = async (power: Power, task: () => Promise<unknown>) => {
    await world.restart(power);
    const result = await task().catch(() => undefined);
    await world.restart();
    return result;
  };
  /** Accepts an offer as its page does, with the mark that stands there. */
  const accept = async (who: string, seen?: string) => {
    const by = { serverId: "team", userId: who };
    const { webhooks } = await world.ask<{
      webhooks: Array<{ id: string; mark: string }>;
    }>("powerChatOutgoingWebhooks", who, by);
    const mark = seen ?? webhooks.find((one) => one.id === id)?.mark;
    return world.ask<Record<string, unknown>>(
      "powerChatAcceptOutgoingWebhook",
      who,
      { ...by, webhookId: id, mark },
    );
  };
  return {
    ...{ ...world, id, secret: made.secret, keyId: made.key.id, warned },
    ...{ makeKey, call, take, ack, say, inChat, order, under, rows, during },
    accept,
  };
}

export type WithKey = Awaited<ReturnType<typeof withKey>>;

/** Counts what a server asks its databases. */
export class Counted extends Power {
  asked: string[] = [];

  override on(store: Parameters<Power["on"]>[0]) {
    const inner = super.on(store);
    const createNamespace = async (namespace: string) =>
      (await inner.createNamespace(namespace)).withPlugin({
        transformQuery: ({ node }) => {
          this.asked.push(node.kind.replace("QueryNode", ""));
          return node;
        },
        transformResult: ({ result }) => Promise.resolve(result),
      });
    return { createNamespace } as unknown as ReturnType<Power["on"]>;
  }
}
