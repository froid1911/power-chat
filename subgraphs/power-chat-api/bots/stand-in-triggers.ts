/** A chat with a bot and a webhook, for tests of what comes in from outside. */
import { standIn } from "./stand-in.js";
import type { TriggerInput, TriggersBy } from "./triggers.js";

export async function setUp() {
  const all = await standIn();
  const { bots, by, makeHook, make } = all;
  const botId = await make({}, [
    ["general-id", "MENTIONED", true],
    ["help-id", "MENTIONED", true],
  ]);
  makeHook();
  const as = (actor: string, proved = true): TriggersBy => ({
    ...by(actor),
    proved,
  });
  const INPUT: TriggerInput = {
    botId,
    webhookId: "hook1",
    title: "Alerts",
    task: "Say what broke, and what to do first.",
    dailyLimitUsd: 1,
  };
  const save = (more: Partial<TriggerInput> = {}, who = as("ann")) =>
    bots.triggers.save(who, { ...INPUT, ...more });
  const one = async (id?: string) => {
    const list = await bots.triggers.list(as("ann"), null);
    const found = id ? list.find((row) => row.id === id) : list[0];
    if (!found) throw new Error("it isn't there");
    return found;
  };
  const answers = () =>
    all.posts.filter(({ authorId }) => authorId === `bot:${botId}`);
  return { ...all, botId, as, INPUT, save, one, answers };
}
