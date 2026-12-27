/**
 * The whole chat, with its power cut before and after every write from the
 * post to the answer. A bot and a service are both asked; each of them hears
 * it once, also when the index knows nothing of what was stored.
 */
import { describe, expect, it, vi } from "vitest";
import { said, standIn, SETTINGS } from "../bots/stand-in.js";
import { ANN, CLEO, setUp } from "../outgoing-stand-in.js";
import { atEveryWrite, Power } from "../stand-in-db.js";

/** A chat with a service and a bot that both listen, and what each says. */
async function office() {
  const { deps } = await standIn();
  const asked: string[] = [];
  const world = await setUp({
    botAi: {
      ...deps.ai,
      askBot: ({ turns }) => {
        asked.push(JSON.stringify(turns.at(-1)));
        return Promise.resolve(said("Hello!"));
      },
    },
  });
  vi.spyOn(console, "warn").mockReturnValue();
  await world.make({ who: "EVERYONE" });
  const admin = { serverId: "team", userId: ANN };
  const settings = { ...SETTINGS, questionsPerPerson: 200 };
  const { id: botId } = await world.ask<{ id: string }>(
    "powerChatSaveBot",
    ANN,
    { ...admin, ...settings },
  );
  const key = { provider: "OPENROUTER", key: "good-key" };
  await world.ask("powerChatSetBotKey", ANN, { ...admin, botId, ...key });
  const model = "maker/model";
  await world.ask("powerChatSaveBot", ANN, {
    ...{ ...admin, ...settings },
    ...{ botId, model },
  });
  await world.ask("powerChatSetBotChannel", ANN, {
    ...{ ...admin, botId, channelId: world.general },
    ...{ listening: "MENTIONED", olderMessages: true },
  });
  await world.post("The channel has a place for messages now");
  return { ...world, asked, botId };
}

describe("a message to a bot and a service", () => {
  it.each([
    ["the index knows of it", false],
    ["only its document knows of it", true],
  ])(
    "is heard once by both when the power goes and %s",
    async (_how, isCold) => {
      const world = await office();
      let helped = 0;
      const writes = await atEveryWrite(1, async (power, where) => {
        await world.later(61_000);
        const before = world.to.got.length;
        await world.restart(power);
        const id = `${isCold ? "cold" : "warm"}-${where.replaceAll(" ", "-")}`;
        const content = `@fleet @Fred ${where}!`;
        const post = () => world.post(content, { as: CLEO, id });
        const isSent = await post().then(
          () => true,
          () => false,
        );
        await world.restart(undefined, isCold);
        const isStored = world.messages().some((one) => one.id === id);
        if (!isSent && !isStored) {
          helped++;
          await post();
        }
        await world.later(61_000);
        await world.later(61_000);
        const check = () => {
          const all = world.messages();
          const under = all.filter((one) => one.replyToId === id);
          const deliveries = world.to.bodies().slice(before);
          expect({
            where,
            stored: all.filter((one) => one.id === id).length,
            answers: under.map((one) => [one.authorId, one.content]),
            deliveries: new Set(deliveries.map((one) => one.delivery)).size,
          }).toEqual({
            where,
            stored: 1,
            answers: [[`bot:${world.botId}`, "Hello!"]],
            deliveries: 1,
          });
        };
        check();
        // Its app didn't hear that it is there, and sends it all the same.
        await post();
        await world.later(61_000);
        check();
      });
      // The notes, the message, all that the service gets, and the answer.
      expect(writes).toBeGreaterThan(18);
      expect(helped).toBeGreaterThan(2);
    },
    300_000,
  );
});

/** Notes each query of a server, and in which namespace. */
class Counted extends Power {
  readonly asked: string[] = [];

  override on(store: Parameters<Power["on"]>[0]) {
    const inner = super.on(store);
    const createNamespace = async (namespace: string) =>
      (await inner.createNamespace(namespace)).withPlugin({
        transformQuery: ({ node }) => {
          this.asked.push(`${namespace} ${node.kind}`);
          return node;
        },
        transformResult: ({ result }) => Promise.resolve(result),
      });
    return { createNamespace } as unknown as ReturnType<Power["on"]>;
  }
}

describe("a message for nobody", () => {
  it.each(["Lunch?", "@Cleo lunch?", "a@fleet.example"])(
    "costs no query about bots, and one read of the chat: %s",
    async (content) => {
      const world = await office();
      const power = new Counted();
      await world.restart(power);
      await world.post("@Cleo good morning");
      const read = vi.spyOn(world.current.api, "loadServer");
      power.asked.length = 0;
      await world.post(content);
      const about = /spoken|bots|outgoing/;
      const isMention = content.startsWith("@");
      const asked = power.asked.filter((one) => about.test(one));
      // Who may be meant by a mention was asked for before, too.
      if (!isMention) expect(asked).toEqual([]);
      expect(asked.filter((one) => one.includes("spoken"))).toEqual([]);
      expect(asked.filter((one) => !one.includes("SelectQuery"))).toEqual([]);
      expect(read).toHaveBeenCalledTimes(1);
    },
  );
});

describe("a reply that is faster than what it answers", () => {
  it("goes on with the talk, after it", async () => {
    const world = await office();
    const { outgoing } = world.current.api;
    vi.spyOn(outgoing, "carryOut").mockResolvedValueOnce("LATER");
    const before = world.to.got.length;
    const first = await world.post("@fleet fix it");
    const { id } = await world.post("The red one", { replyToId: first.id });
    expect(world.to.got).toHaveLength(before);
    await world.later(6_000);
    await world.later(61_000);
    await world.later(61_000);
    const talk = { conversation: first.id };
    expect(world.to.bodies().slice(before)).toMatchObject([
      { ...talk, text: "fix it", reason: "mention" },
      { ...talk, text: "The red one", reason: "reply" },
    ]);
    expect(id).not.toBe(first.id);
  });
});
