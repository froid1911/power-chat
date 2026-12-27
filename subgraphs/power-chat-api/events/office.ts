/** The whole chat, with a webhook, a bot, and what that does with an alert. */
import type { AskOptions } from "../bot-ai/types.js";
import { said, SETTINGS, standIn } from "../bots/stand-in.js";
import { ANN, setUp } from "../outgoing-stand-in.js";
import { standInScope } from "./stand-in.js";

export const HOOK = {
  ...{ name: "Grafana", signature: "NONE", mentions: false },
  ...{ color: null, picture: null, signatureHeader: null, secret: null },
};

export async function office({ policy }: { policy?: string } = {}) {
  const { deps } = await standIn();
  const { scope, send } = standInScope();
  const asked: string[] = [];
  const mind = {
    think: (options: AskOptions) => {
      void options;
      return Promise.resolve(said("Look at the disk."));
    },
  };
  const world = await setUp({
    ...(policy ? { policy } : {}),
    hooks: scope,
    botAi: {
      ...deps.ai,
      askBot: (options) => {
        asked.push(JSON.stringify(options.turns.at(-1)));
        return mind.think(options);
      },
    },
  });
  const admin = { serverId: "team", userId: ANN };
  const { id: botId } = await world.ask<{ id: string }>(
    "powerChatSaveBot",
    ANN,
    { ...admin, ...SETTINGS },
  );
  const key = { provider: "OPENROUTER", key: "good-key" };
  await world.ask("powerChatSetBotKey", ANN, { ...admin, botId, ...key });
  await world.ask("powerChatSaveBot", ANN, {
    ...{ ...admin, ...SETTINGS, botId },
    model: "maker/model",
  });
  await world.ask("powerChatSetBotChannel", ANN, {
    ...{ ...admin, botId, channelId: world.general },
    ...{ listening: "MENTIONED", olderMessages: true },
  });
  const hook = await world.ask<{ id: string; url: string }>(
    "powerChatSaveWebhook",
    ANN,
    { ...admin, ...HOOK, channelId: world.general },
  );
  await world.post("The channel has a place for messages now");
  return { ...world, send, asked, mind, admin, botId, hook };
}
export type Office = Awaited<ReturnType<typeof office>>;
