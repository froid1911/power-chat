/** A bot's AI on somebody's own computer, drawn without a browser. */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Bot, BotComputer, ChatApi, Computer } from "../lib/api.js";
import { NEW_BOT } from "../lib/bots.js";
import type { ServerState } from "../lib/server.js";
import type { ComputerAi } from "./BotComputer.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
}));
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => null,
  useRenownUrl: () => undefined,
}));
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });

const { BotAi } = await import("./BotAi.js");
const { BotChannels } = await import("./BotChannels.js");
const { BotLimits } = await import("./BotLimits.js");
const { BotPage } = await import("./BotPage.js");
const { ComputerCard, ComputerWay, ThroughComputer, WantsToJoin } =
  await import("./BotComputer.js");

const draw = (what: ReactNode) =>
  renderToStaticMarkup(what).replaceAll("&#x27;", "'");
const nothing = () => undefined;

const lent: BotComputer = {
  id: "c1",
  name: "laptop",
  ownerName: "Tom",
  isOn: true,
  isMine: true,
  offerId: "chatgpt",
  title: "ChatGPT Plus",
  ready: true,
  problem: null,
};
const bot = (
  computer: Partial<BotComputer> | null,
  more: Partial<Bot> = {},
  provider: "CHATGPT" | "LOCAL" = "CHATGPT",
): Bot => ({
  ...NEW_BOT,
  id: "1",
  memberId: "bot:1",
  name: "Ada",
  owner: "0x1",
  ownerName: "Tom",
  standing: "ON",
  createdAt: "2026-12-20T10:00:00.000Z",
  lastAt: null,
  ai: computer && {
    provider,
    keyHint: "",
    keySetByName: null,
    keySetAt: null,
    keyExpiresAt: null,
    keyLimitUsd: null,
    keyPage: null,
    computer: { ...lent, ...computer },
  },
  model: "m",
  modelName: "Model",
  channels: [
    { channelId: "general", listening: "MENTIONED", since: null, quiet: false },
  ],
  spentMonthUsd: 0,
  spentTodayUsd: 0,
  questionsToday: 0,
  taskLimitUsd: 1,
  taskMinutes: 30,
  ...more,
});
const laptop: Computer = {
  id: "c1",
  name: "laptop",
  system: "linux",
  version: "1",
  linkedAt: "2026-12-20T10:00:00.000Z",
  lastSeenAt: "2026-12-20T14:05:00.000Z",
  isOn: true,
  isWaiting: false,
  offers: [
    {
      id: "chatgpt",
      kind: "CHATGPT",
      title: "ChatGPT Plus",
      ready: true,
      problem: null,
      models: 6,
    },
  ],
  bots: ["Ada", "Max", "Bo"],
};
const page = {
  state: {
    members: [],
    roles: [],
    categories: [],
    channels: [
      { id: "general", name: "general", kind: "TEXT", private: false },
    ],
  } as unknown as ServerState,
  me: { id: "0x1", name: "Tom", color: "", signedIn: true },
  api: {} as ChatApi,
  serverId: "s1",
  driveId: null,
  run: async () => true,
  manage: async () => {},
  busy: false,
  change: async () => true,
  save: async () => true,
  keepsKeys: true,
  linksComputers: true,
  reload: nothing,
};
const ai = (more: Partial<ComputerAi> = {}): ComputerAi => ({
  base: "https://sb.example/api/@froid1911/power-chat",
  isOwner: true,
  way: null,
  left: "9 more minutes",
  waiting: null,
  linked: [laptop],
  close: nothing,
  pick: nothing,
  choose: nothing,
  link: nothing,
  begin: nothing,
  answer: nothing,
  use: async () => true,
  unlink: nothing,
  ...more,
});

describe("connecting an AI", () => {
  const shown = (more: object = {}, it = bot(null)) =>
    draw(<BotAi {...page} bot={it} settingUp={false} {...more} />);
  it("shows both groups, and nothing that comes later", () => {
    const html = shown();
    expect(html).toMatch(
      /Always there.*Sign in with OpenRouter.*Paste a key.*Through your computer.*Continue with ChatGPT.*A model on my computer/,
    );
    expect(html).not.toMatch(/Claude Code|Codex/);
  });
  it("offers a computer also where no key can be kept", () => {
    const html = shown({ keepsKeys: false });
    expect(html).toContain("PH_WORKFLOWS_SECRETS_MASTER_KEY");
    expect(html).toContain("Continue with ChatGPT");
    expect(html).not.toContain("Paste a key");
  });
  it("offers none on an older server", () => {
    const html = shown({ linksComputers: false });
    expect(html).toContain("Paste a key");
    expect(html).not.toMatch(/computer|Always there/);
  });
  it("offers none to who doesn't run the bot", () => {
    const html = shown({}, bot(null, { owner: "0x2", ownerName: "Mia" }));
    expect(html).toContain("Only Mia, who runs this bot");
    expect(html).not.toContain("Continue with ChatGPT");
  });
});

describe("linking", () => {
  const way = (more: Partial<ComputerAi>) =>
    draw(<ComputerWay bot={bot(null)} busy={false} ai={ai(more)} />);
  const code = { code: "K7QF-29XM", endsAt: 0 };
  it("shows the line, what happens, and how long it works", () => {
    const html = way({ way: { kind: "CHATGPT", code } });
    expect(html).toContain("K7QF-29XM");
    expect(html).toContain("Say yes.");
    expect(html).toContain("press Allow");
    expect(html).toContain("Node 22 or newer");
    expect(html).toContain("The code works for 9 more minutes.");
    expect(html).toContain('aria-label="Copy the line for the terminal"');
  });
  it("is told apart from a phone, and from an iPad that says it is a Mac", () => {
    const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";
    const on = (userAgent: string, maxTouchPoints: number) => {
      vi.stubGlobal("navigator", { userAgent, maxTouchPoints });
      const boxes = (
        <ThroughComputer bot={bot(null)} busy={false} ai={ai({ linked: [] })} />
      );
      return draw(boxes) + way({ way: { kind: "LOCAL", code } });
    };
    try {
      for (const html of [on(mac, 5), on("Linux; Android 15; Mobile", 5)]) {
        expect(html).toContain("Link a computer");
        expect(html).toContain("not on a phone or tablet");
      }
      expect(on(mac, 0)).toContain("Link this computer");
      expect(on(mac, 0)).not.toContain("not on a phone");
    } finally {
      vi.stubGlobal("navigator", undefined);
    }
  });
  it("gives a new code when it is over, and hides the old one", () => {
    const html = way({ way: { kind: "LOCAL", code }, left: "" });
    expect(html).toContain("New code");
    expect(html).not.toContain("K7QF-29XM");
  });
  it("asks before a computer may join", () => {
    const html = draw(
      <WantsToJoin
        busy={false}
        ai={ai({ waiting: { ...laptop, isWaiting: true } })}
      />,
    );
    expect(html).toContain("laptop, Linux wants to join");
    expect(html).toMatch(/>Allow<.*>No</);
  });
  it("offers what the computer has, and says how to get the rest", () => {
    const has = way({ way: { kind: "CHATGPT", computerId: "c1" } });
    expect(has).toContain("6 models. Answers only you.");
    expect(has).not.toContain("power-chat-computer.mjs");
    const lacks = way({ way: { kind: "LOCAL", computerId: "c1" } });
    expect(lacks).toContain("It isn't chosen in the terminal yet.");
    expect(lacks).toContain("node power-chat-computer.mjs ai");
    const fresh = way({
      way: { kind: "CHATGPT", computerId: "c1" },
      linked: [{ ...laptop, offers: [] }],
    });
    expect(fresh).toContain("Now choose in the terminal what Ada");
    expect(fresh).not.toContain("power-chat-computer.mjs");
  });
  it("can't choose on one that is off", () => {
    const html = way({
      way: { kind: "CHATGPT", computerId: "c1" },
      linked: [{ ...laptop, isOn: false }],
    });
    expect(html).toContain("laptop is off");
    expect(html).not.toContain("6 models");
  });
  it("lets one pick among several", () => {
    const html = way({
      way: { kind: "CHATGPT" },
      linked: [laptop, { ...laptop, id: "c2", name: "tower" }],
    });
    expect(html).toMatch(/Which computer\?.*laptop, Linux.*tower, Linux/);
  });
});

describe("its card", () => {
  const card = (it: Bot, more: Partial<ComputerAi> = {}) =>
    draw(
      <ComputerCard bot={it} busy={false} ai={ai(more)} fresh={false}>
        <button>Use another AI</button>
      </ComputerCard>,
    );
  it("says what it is and that it is on", () => {
    const html = card(bot({}));
    expect(html).toMatch(/laptop, Linux.*On.*ChatGPT Plus.*Only you/);
    expect(html).toContain("Unlink this computer");
    expect(html).not.toContain("terminal");
  });
  it("says since when it is off, and how to start it again", () => {
    const html = card(bot({ isOn: false }));
    expect(html).toContain("Off since");
    expect(html).toContain("Ada can't answer");
    expect(html).toContain(">node power-chat-computer.mjs</code>");
  });
  it("says what to do when the sign-in has ended", () => {
    const html = card(
      bot({ ready: false, problem: "Your sign-in has ended." }),
    );
    expect(html).toContain("Your sign-in has ended.");
    expect(html).toContain(">node power-chat-computer.mjs ai</code>");
  });
  it("tells others its name, whose it is and whether it is on", () => {
    const html = card(bot({ isMine: false, ownerName: "Mia" }), {
      linked: [],
      isOwner: false,
    });
    expect(html).toMatch(/laptop.*Mia.*On/);
    expect(html).toContain("Use another AI");
    expect(html).not.toMatch(/ChatGPT|Unlink|terminal|Linux/);
  });
});

it("can have another AI when its computer is gone", () => {
  for (const provider of ["CHATGPT", "LOCAL"] as const) {
    const it = bot({}, {}, provider);
    const left = { ...it, ai: { ...it.ai!, computer: null } };
    const html = draw(<BotAi {...page} bot={left} settingUp={false} />);
    expect(html).toContain("Connect an AI");
    expect(html).not.toContain("Remove the key");
  }
});

describe("the rest of its page", () => {
  const shown = (it: Bot, tab: "limits" | "about" | "channels" = "about") =>
    draw(
      <BotPage
        {...page}
        bot={it}
        tab={tab}
        onTab={nothing}
        onDelete={nothing}
        onBack={nothing}
        readsApps={false}
      />,
    );
  it("speaks of no money", () => {
    expect(shown(bot({}))).not.toContain("$");
    const limits = draw(<BotLimits {...page} bot={bot({})} />);
    expect(limits).not.toMatch(/\$|ollars/);
    expect(limits).toContain("Questions from one person");
    expect(limits).toContain("A task may work at most");
    // A bot with a key has all of it.
    expect(draw(<BotLimits {...page} bot={bot(null)} />)).toContain("Dollars");
  });
  it("says when the computer is off, and where to see what helps", () => {
    const html = shown(bot({ isOn: false }));
    expect(html).toContain("Waits: laptop is off");
    expect(html).toContain("laptop is off, so it can't answer.");
    expect(html).toContain("What to do");
  });
  it("answers only its owner with a ChatGPT plan", () => {
    const html = draw(<BotChannels {...page} bot={bot({})} />);
    expect(html).toContain("Answers only you");
    expect(html).not.toContain("Everyone in its channels");
  });
  it("leaves a model on the computer to its owner", () => {
    const mine = bot({}, { askers: "OWNER" }, "LOCAL");
    expect(draw(<BotChannels {...page} bot={mine} />)).toContain(
      "Everyone in its channels",
    );
    const theirs = bot({ isMine: false, ownerName: "Mia" }, {}, "LOCAL");
    const html = draw(<BotChannels {...page} bot={theirs} />);
    expect(html).toContain("on the computer of Mia");
    expect(html).toContain(
      '<fieldset class="mb-2 space-y-1 text-[14px]" disabled=""',
    );
  });
  it("has no switches that only OpenRouter knows", () => {
    const html = draw(<BotAi {...page} bot={bot({})} settingUp={false} />);
    expect(html).not.toMatch(/May make pictures|keep nothing/);
  });
});
