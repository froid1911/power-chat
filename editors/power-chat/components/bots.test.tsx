/** How bots look in the chat and in the settings, drawn without a browser. */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Bot, BotFace, BotWork, ChatApi } from "../lib/api.js";
import { NEW_BOT } from "../lib/bots.js";
import type { ServerState } from "../lib/server.js";

// Drawn once, as on a server: a store is what it is now.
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

const { AuthorBadge } = await import("./ui.js");
const { MemberList } = await import("./MemberList.js");
const { BotAi } = await import("./BotAi.js");
const { BotPage } = await import("./BotPage.js");
const { BotProfile } = await import("./BotProfile.js");
const { BotsWaiting, waitingAt } = await import("./BotsWaiting.js");
const { BotWorkLine } = await import("./BotWorkLine.js");
const { beforeOf, BotTrial } = await import("./BotTrial.js");

const draw = (what: ReactNode) => renderToStaticMarkup(what);
const nothing = () => undefined;

const state = {
  members: [
    { id: "0x1", name: "Tom", roleIds: [], joinedAt: "", avatarColor: null },
    { id: "bot:1", name: "Ada", roleIds: [], joinedAt: "", avatarColor: null },
  ],
  roles: [],
  categories: [],
  channels: [
    { id: "general", name: "general", kind: "TEXT", private: false },
    { id: "plans", name: "plans", kind: "TEXT", private: true },
  ],
} as unknown as ServerState;
const AI: NonNullable<Bot["ai"]> = {
  provider: "OPENROUTER",
  keyHint: "sk-or-v1-…abcd",
  keySetByName: "Tom",
  keySetAt: "2026-12-20T10:00:00.000Z",
  keyExpiresAt: null,
  keyLimitUsd: 10,
  keyPage: null,
};
const bot = (more: Partial<Bot> = {}): Bot => ({
  ...NEW_BOT,
  id: "1",
  memberId: "bot:1",
  name: "Ada",
  owner: "0x1",
  ownerName: "Tom",
  standing: "ON",
  createdAt: "2026-12-20T10:00:00.000Z",
  lastAt: null,
  ai: AI,
  model: "a/b",
  modelName: "Sonnet",
  channels: [
    { channelId: "general", listening: "MENTIONED", since: null, quiet: false },
  ],
  spentMonthUsd: 1.5,
  spentTodayUsd: 0,
  questionsToday: 0,
  ...more,
});
const page = {
  state,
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
  linksComputers: false,
  reload: () => undefined,
};
const face: BotFace = {
  id: "bot:1",
  name: "Ada",
  color: null,
  picture: null,
  purpose: "Answers questions",
  examples: ["What did we decide?"],
  owner: "0x1",
  ownerName: "Tom",
  awake: true,
  awayWhy: null,
  mayAsk: true,
  directMessages: true,
  channelIds: ["general"],
  quietChannelIds: [],
  textsGoTo: "Anthropic, through OpenRouter",
};

it("has a badge from its id alone, and a person has none", () => {
  expect(draw(<AuthorBadge authorId="bot:1" />)).toContain(">Bot</span>");
  expect(draw(<AuthorBadge authorId="webhook:1" />)).toContain(">Webhook<");
  expect(draw(<AuthorBadge authorId="0x1" />)).toBe("");
});

it("stands in a group of its own among the members", () => {
  const html = draw(<MemberList state={state} presence={[]} bots={[]} />);
  expect(html).toMatch(/Bots, 1/);
  expect(html).toMatch(/Offline, 1/);
});

describe("its key", () => {
  const ai = (more: Partial<Bot>, keepsKeys = true) =>
    draw(
      <BotAi
        {...page}
        bot={bot(more)}
        keepsKeys={keepsKeys}
        settingUp={false}
      />,
    );
  it("is asked for in a field that nobody keeps", () => {
    const html = ai({ ai: null });
    expect(html).toContain("Sign in with OpenRouter");
    expect(html).toContain("Paste a key");
    expect(html).toContain("could technically read this key");
    expect(html).not.toContain('type="password"');
    expect(html).toContain('autoComplete="off"');
    expect(html).toContain("text-security:disc");
  });
  it("warns without a limit, and when it ends soon", () => {
    expect(ai({})).not.toContain("no limit there");
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const html = ai({ ai: { ...AI, keyLimitUsd: null, keyExpiresAt: soon } });
    expect(html).toContain("no limit there");
    expect(html).toContain("Ends in 3 days");
  });
  it("can't be set where the server can't keep it, which says how", () => {
    const html = ai({ ai: null }, false);
    expect(html).toContain("PH_WORKFLOWS_SECRETS_MASTER_KEY");
    expect(html).not.toContain("Paste a key");
  });
  it("links to its page, and to no odd address", () => {
    const html = ai({ ai: { ...AI, keyPage: "javascript:alert(1)" } });
    expect(html).not.toContain("javascript:");
    expect(html).toContain("https://openrouter.ai/settings/keys");
  });
});

describe("its page", () => {
  const shown = (more: Partial<Bot>, reads = true) =>
    draw(
      <BotPage
        {...page}
        bot={bot(more)}
        tab="limits"
        onTab={nothing}
        onDelete={nothing}
        onBack={nothing}
        readsApps={reads}
      />,
    );
  it("says model, money and how it is doing", () => {
    const html = shown({});
    expect(html).toContain("Working");
    expect(html).toContain("Sonnet");
    expect(html).toContain("$1.50 of $20 this month");
  });
  it("offers what helps when something is wrong or missing", () => {
    expect(shown({ standing: "OWNER_GONE" })).toContain("Take over");
    expect(shown({ standing: "KEY_REFUSED" })).toContain("Look at the key");
    expect(shown({ ai: null, standing: "NO_AI" })).toContain("Choose its AI");
    expect(shown({ channels: [] })).toContain("Add a channel");
  });
  it("has the colour of a fault for one, also while something is missing", () => {
    const fault = "border-[var(--pc-danger)]/50";
    expect(shown({ channels: [] })).not.toContain(fault);
    expect(shown({ standing: "KEY_REFUSED" })).toContain(fault);
    const both = shown({ standing: "KEY_REFUSED", channels: [] });
    expect(both).toContain("Look at the key");
    expect(both).toContain(fault);
  });
  it("offers other apps only where the Switchboard has them", () => {
    expect(shown({})).toMatch(/Reads and speaks.*Connected apps.*AI/);
    expect(shown({}, false)).not.toContain("Connected apps");
  });
});

describe("its card", () => {
  const card = (more: Partial<BotFace> | null) =>
    draw(
      <BotProfile
        face={more ? { ...face, ...more } : undefined}
        state={state}
        canWrite
        onMessage={nothing}
        onAsk={nothing}
        quiet={null}
      />,
    );
  it("says who runs it, who gets the texts, and what one can ask", () => {
    const html = card({});
    for (const words of [
      "Tom",
      "Anthropic, through OpenRouter",
      "#general",
      "What did we decide?",
      "Message",
    ])
      expect(html).toContain(words);
    expect(html).not.toContain("Model");
    expect(card({ modelName: "Sonnet" })).toContain("Model");
    expect(html).not.toContain("Also reads");
    expect(card({ apps: [] })).not.toContain("Also reads");
    expect(card({ apps: ["Team vault", "Sales"] })).toMatch(
      /Also reads.*Team vault, Sales/,
    );
  });
  it("knows channels and direct messages apart", () => {
    const direct = card({ mayAsk: false });
    expect(direct).toContain("Ada answers you only in direct messages.");
    expect(direct).toContain(">Message</button>");
    const there = card({ directMessages: false });
    expect(there).toContain("It takes no direct messages from you.");
    expect(there).not.toContain(">Message</button>");
  });

  it("offers nothing to those it doesn't work for", () => {
    const html = card({ mayAsk: false, directMessages: false });
    expect(html).toContain("works only for Tom");
    expect(html).not.toContain("<button");
  });
  it("says little on an older server", () => {
    expect(card(null)).toContain("no person");
  });
});

it("can be stopped by those who may", () => {
  const work = { runId: "r", botId: "bot:1", state: "THINKING" } as BotWork;
  const line = (may: boolean) =>
    draw(
      <BotWorkLine
        works={[work]}
        nameOf={() => "Ada"}
        mayStop={() => may}
        onStop={async () => {}}
      />,
    );
  expect(line(true)).toContain("Ada is thinking");
  expect(line(true)).toContain('aria-label="Stop Ada"');
  expect(line(false)).not.toContain("<button");
});

it("has the place where its work is read out before there is any", () => {
  const html = draw(
    <BotWorkLine
      works={[]}
      nameOf={() => "Ada"}
      mayStop={() => true}
      onStop={async () => {}}
    />,
  );
  expect(html).toMatch(/^<span role="status"[^>]*><\/span>$/);
  // What is hidden isn't watched for something to read out.
  expect(html).not.toContain("empty:hidden");
});

describe("trying one on somebody's computer", () => {
  const trial = (more: Partial<Bot>, provider = "LOCAL") =>
    draw(
      <BotTrial
        me={{ ...page.me, id: "0x2" }}
        api={page.api}
        serverId="s1"
        bot={bot({
          examples: ["What did we decide?"],
          ai: { ...AI, provider, computer: { id: "c1" } } as Bot["ai"],
          ...more,
        })}
      />,
    );
  it("is open only to those it answers", () => {
    const closed = trial({ askers: "PEOPLE", askerIds: ["0x3"] });
    expect(closed).toContain("It answers only people Tom chose.");
    expect(closed).toContain("disabled");
    expect(closed).not.toContain("What did we decide?");
    const listed = trial({ askers: "PEOPLE", askerIds: ["0x2"] });
    expect(listed).toContain("What did we decide?");
    expect(trial({ askers: "EVERYONE" })).toContain("What did we decide?");
  });
  it("is its owner's alone where the plan or the owner says so", () => {
    const only = "It answers only Tom.";
    expect(trial({ askers: "OWNER" })).toContain(only);
    const listed = { askers: "PEOPLE", askerIds: ["0x2"] } as const;
    expect(trial({ ...listed, askerIds: ["0x2"] }, "CHATGPT")).toContain(only);
  });
});

it("shows on a question that it has to wait", () => {
  const work = (runId: string, state: BotWork["state"], questionId: string) =>
    ({ runId, botId: "bot:1", state, questionId }) as BotWork;
  const at = waitingAt([
    work("1", "THINKING", "first"),
    work("2", "WAITING", "second"),
  ]);
  // The first has the bot's own reaction, which stays.
  expect([...at.keys()]).toEqual(["second"]);
  const drawn = draw(<BotsWaiting works={at.get("second")!} />);
  expect(drawn).toContain("⏳");
  expect(drawn).toContain("answers another question first");
});

it("is reminded of the trial so far, without files and silence", () => {
  const answer = {
    text: "Yes",
    reaction: null,
    files: [],
    silent: null,
    failed: null,
    read: 1,
    costUsd: 0,
    seconds: 1,
  };
  expect(
    beforeOf([
      { mine: true, text: "Hi" },
      { mine: false, answer },
      { mine: false, answer: { ...answer, text: null, silent: "Thanks" } },
    ]),
  ).toEqual([
    { mine: true, text: "Hi" },
    { mine: false, text: "Yes" },
  ]);
});
