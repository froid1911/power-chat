import { expect, it } from "vitest";
import {
  T3_DUPLICATE_KEY,
  T3_FILTER,
  t3Prompt,
} from "../../editors/power-chat/lib/connect-guide.js";
import { deliveryIdOf } from "./outgoing-bodies.js";
import { EXAMPLES, OLD_MESSAGE } from "./outgoing-examples.js";
import { ANN, setUp } from "./outgoing-stand-in.js";

/** Its fields and what kind of value each has, all the way down. */
function shapeOf(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(shapeOf);
  if (value === null || typeof value !== "object") {
    return value === null ? "null" : typeof value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([name, one]) => [name, shapeOf(one)]),
  );
}

async function sent() {
  const world = await setUp();
  const { to, make, post, answer, messages, ask } = world;
  const { id } = await make();
  await post("@fleet fix it");
  await answer(to.bodies()[0].answerUrl, "Which test?");
  await post("The login one", { replyToId: messages().at(-1)!.id });
  const call = { serverId: "team", userId: ANN, webhookId: id };
  await ask("powerChatTestOutgoingWebhook", ANN, call);
  const [first, message, test] = to.bodies();
  return { ...world, id, first, message, test };
}

it("are what the examples say, for the two that are sent", async () => {
  const { id, first, message, test, to } = await sent();
  expect(shapeOf(message)).toEqual(shapeOf(EXAMPLES.message));
  expect(shapeOf(test)).toEqual(shapeOf(EXAMPLES.test));
  expect(first).toMatchObject({
    ...{ version: 1, event: "message", reason: "mention" },
    bot: { id, name: "The fleet" },
  });
  expect(message).toMatchObject({ reason: "reply", bot: { id } });
  expect(test).toMatchObject({ event: "test", bot: { id }, answerUrl: null });
  expect(to.got.map(({ headers }) => headers["x-powerchat-delivery"])).toEqual(
    to.bodies().map(({ delivery }) => delivery),
  );
});

it("only gained fields since 1.18.6", async () => {
  const { message } = await sent();
  const old = Object.keys(OLD_MESSAGE) as Array<keyof typeof OLD_MESSAGE>;
  const kept = Object.fromEntries(old.map((name) => [name, message[name]]));
  expect(shapeOf(kept)).toEqual(shapeOf(OLD_MESSAGE));
});

it("are all that a t3code task asks for, and only an order starts one", async () => {
  const { message, to } = await sent();
  const asked = [...t3Prompt(true).matchAll(/\{\{body\.([\w.]+)\}\}/g)];
  expect(asked).toHaveLength(3);
  const at = (path: string) =>
    path
      .split(".")
      .reduce<unknown>(
        (value, name) => (value as Record<string, unknown>)[name],
        message,
      );
  // And what our longer guide for it takes.
  const guide = ["channel.name", "inReplyTo.text"];
  for (const path of [...asked.map(([, one]) => one), ...guide]) {
    expect([path, typeof at(path)]).toEqual([path, "string"]);
  }
  expect(T3_DUPLICATE_KEY).toBe("{{headers.x-powerchat-delivery}}");
  expect(to.got[1].headers).toHaveProperty("x-powerchat-delivery");
  expect(T3_FILTER).toMatchObject({ value: "message" });
  const orders = Object.entries(EXAMPLES).filter(
    ([, { event }]) => event === "message",
  );
  expect(orders.map(([name]) => name)).toEqual(["message"]);
  // A prompt that was made for orders finds nothing in the others.
  for (const other of [EXAMPLES.trigger, EXAMPLES.channel_message]) {
    expect(other).not.toHaveProperty("text");
    expect(other).not.toHaveProperty("answerUrl");
  }
});

it("have one id for one bot, event and subject", () => {
  const id = deliveryIdOf("bot", "message", "m1");
  expect(id).toMatch(/^[0-9a-f]{32}$/);
  expect(deliveryIdOf("bot", "message", "m1")).toBe(id);
  for (const other of [
    deliveryIdOf("bot2", "message", "m1"),
    deliveryIdOf("bot", "trigger", "m1"),
    deliveryIdOf("bot", "message", "m2"),
  ]) {
    expect(other).not.toBe(id);
  }
});
