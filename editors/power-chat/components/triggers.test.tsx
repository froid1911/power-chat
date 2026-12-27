/** How what a webhook starts looks among a bot's jobs, without a browser. */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Bot, BotTrigger, Webhook } from "../lib/api.js";
import { NEW_BOT } from "../lib/bots.js";
import type { ServerState } from "../lib/server.js";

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

const { dayProblem, TriggerForm, TriggerRow } =
  await import("./BotTriggers.js");

const draw = (what: ReactNode) =>
  renderToStaticMarkup(what).replaceAll("&#x27;", "'");
const nothing = () => undefined;
const state = {
  members: [],
  roles: [],
  channels: [
    { id: "alerts", name: "alerts", kind: "TEXT", private: true },
    { id: "news", name: "news", kind: "TEXT", private: false },
  ],
} as unknown as ServerState;
const bot = { ...NEW_BOT, id: "1", memberId: "bot:1", name: "Ada" } as Bot;
const trigger = (more: Partial<BotTrigger> = {}): BotTrigger => ({
  id: "t1",
  botId: "bot:1",
  webhookId: "h1",
  webhookName: "Grafana",
  channelId: "alerts",
  movesTo: null,
  title: "Look at alerts",
  task: "Say how bad it is",
  dailyLimitUsd: 1,
  spentTodayUsd: 0.12,
  runsAnHour: 6,
  state: "ON",
  pausedWhy: null,
  running: false,
  lastAt: new Date().toISOString(),
  lastResult: "ANSWERED",
  lastWhy: null,
  lastMessageId: "m1",
  madeBy: "0x1",
  madeByName: "Tom",
  ...more,
});
const hook = (id: string, channelId: string) =>
  ({ id, name: "Grafana", channelId }) as Webhook;

describe("one that stands", () => {
  const row = (more: Partial<BotTrigger> = {}, of = bot) =>
    draw(
      <TriggerRow
        state={state}
        bot={of}
        trigger={trigger(more)}
        busy={false}
        onEdit={nothing}
        onPause={nothing}
        onDelete={nothing}
      />,
    );

  it("says what starts it, where, when it last did, and what it cost", () => {
    const html = row();
    expect(html).toContain("When Grafana writes");
    expect(html).toContain("alerts");
    expect(html).toContain("Set up by Tom");
    expect(html).toContain("Wrote today at");
    expect(html).toContain("$0.12 of $1 today");
    expect(html).toContain("Pause Look at alerts");
  });

  it("says why it stands still, and offers to let it go on", () => {
    const why = "The webhook has another channel since Tom looked at it last.";
    const html = row({ state: "PAUSED", pausedWhy: why, movesTo: "news" });
    expect(html).toContain(why);
    expect(html).toContain("Let Look at alerts go on");
    // Where it writes now: that is what somebody says yes to.
    expect(html).toContain("news");
    expect(html).not.toContain("alerts</span>");
  });

  it("says that its webhook is gone, and no money where it costs none", () => {
    expect(row({ webhookName: null })).toContain(
      "When a webhook writes that is gone",
    );
    const free = { ...bot, ai: { computer: {} } } as Bot;
    expect(row({}, free)).not.toContain("today</span>");
  });
});

describe("the form", () => {
  const form = (hooks: Webhook[], now: BotTrigger | null = null, of = bot) =>
    draw(
      <TriggerForm
        bot={of}
        state={state}
        trigger={now}
        choice={<p>At a set time</p>}
        hooks={hooks}
        busy={false}
        onSave={nothing}
        onCancel={nothing}
      />,
    );

  it("asks for the webhook, what to do, and what it may cost", () => {
    const html = form([hook("h1", "alerts"), hook("h2", "news")]);
    expect(html).toContain("At a set time");
    expect(html).toContain("Grafana (🔒 alerts)");
    expect(html).toContain("Grafana (# news)");
    expect(html).toContain("What Ada does then");
    expect(html).toContain("Dollars in a day, at most");
    // Who can start it, and what it can't do for them.
    expect(html).toContain("Whoever knows the webhook's address");
    expect(html).toContain("opens no files and no other apps");
  });

  it("says what is missing where no webhook writes", () => {
    const html = form([]);
    expect(html).toContain("No webhook writes in a channel where Ada");
    expect(html).not.toContain("Add job");
  });

  it("asks for no money where answers cost none", () => {
    const free = { ...bot, ai: { computer: {} } } as Bot;
    expect(form([hook("h1", "alerts")], null, free)).not.toContain("Dollars");
  });

  it("takes only sums that the server takes", () => {
    for (const sum of ["0.1", "1", "$2,50", "100"]) {
      expect(dayProblem(sum)).toBeNull();
    }
    for (const sum of ["", "0", "0.05", "101", "-1", "one"]) {
      expect(dayProblem(sum)).not.toBeNull();
    }
  });
});
