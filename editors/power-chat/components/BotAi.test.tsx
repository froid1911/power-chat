/** What a bot's AI asks for again when its computer goes off or comes back. */
import { expect, it, vi } from "vitest";
import type { Bot, BotComputer, Computer } from "../lib/api.js";
import { NEW_BOT } from "../lib/bots.js";
import { draw } from "../lib/test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
const world = vi.hoisted(() => ({ linked: [] as unknown[] }));
vi.mock("./BotComputer.js", async (real) => ({
  ...(await real<object>()),
  useComputerAi: () => ({
    ...{ way: null, waiting: null, linked: world.linked },
    close: () => undefined,
  }),
}));
const { BotAi } = await import("./BotAi.js");

const offer = { id: "chatgpt", ready: true, problem: null };
const computer = (isOn: boolean) =>
  ({ id: "c1", name: "laptop", isOn, offers: [offer] }) as unknown as Computer;
const bot = (now: Pick<BotComputer, "isOn" | "ready">): Bot =>
  ({
    ...NEW_BOT,
    ai: {
      provider: "CHATGPT",
      keySetAt: null,
      computer: {
        ...{ id: "c1", name: "laptop", ownerName: "Tom", isMine: true },
        ...{ offerId: "chatgpt", title: "ChatGPT", problem: null, ...now },
      },
    },
  }) as unknown as Bot;

it("asks for the bots once when its computer goes off, and once when it is back", () => {
  const reload = vi.fn();
  world.linked = [computer(true)];
  const drawn = draw(BotAi, {
    ...{ bot: bot({ isOn: true, ready: true }), reload, busy: false },
    ...{ me: { id: "0x1" }, api: {}, serverId: "s", state: { members: [] } },
    ...{ keepsKeys: true, linksComputers: true, settingUp: false },
  });
  expect(reload).not.toHaveBeenCalled();
  world.linked = [computer(false)];
  drawn.now();
  expect(reload).toHaveBeenCalledTimes(1);
  // The server says it like this, and then all agree.
  drawn.change({ bot: bot({ isOn: false, ready: false }) });
  world.linked = [computer(true)];
  drawn.now();
  expect(reload).toHaveBeenCalledTimes(2);
});
