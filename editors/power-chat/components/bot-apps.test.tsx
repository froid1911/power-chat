/** The tab "Connected apps" of a bot's page, drawn without a browser. */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { BotApp, BotAppChoice, ChatApi } from "../lib/api.js";
import { NEW_BOT } from "../lib/bots.js";
import type { ServerState } from "../lib/server.js";
import type { BotPageProps } from "./bot-parts.js";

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

const { AppList, MAX_APPS, readsOf, WhatItReads } =
  await import("./BotApps.js");

const nothing = () => undefined;
const vault: BotApp = {
  driveId: "v",
  name: "Team vault",
  appName: "Knowledge vault",
  kind: "VAULT",
  open: true,
  topics: null,
  types: [],
  known: true,
  closedIn: [],
  addedAt: "",
  addedByName: "Tom",
};
const type = (name: string, on: boolean, note: string | null = null) => ({
  ...{ type: `x/${name}`, name, count: 3, on, note },
});
const sales: BotApp = {
  ...vault,
  ...{ driveId: "s", name: "Sales", appName: "Power BD", kind: "RECORDS" },
  types: [
    type("Leads", true, "Confidential items always stay out."),
    type("Contacts", false),
  ],
};

const page = {
  state: {
    channels: [
      { id: "general", name: "general", kind: "TEXT", private: false },
    ],
    members: [],
  } as unknown as ServerState,
  me: { id: "0x1", name: "Tom", color: "", signedIn: true },
  api: {} as ChatApi,
  serverId: "s1",
  driveId: null,
  run: () => Promise.resolve(true),
  manage: () => Promise.resolve(),
  busy: false,
  change: () => Promise.resolve(true),
  save: () => Promise.resolve(true),
  bot: {
    ...NEW_BOT,
    ...{ id: "1", memberId: "bot:1", name: "Ada", owner: "0x1" },
    ...{ ownerName: "Tom", standing: "ON" as const, createdAt: "" },
    ...{ lastAt: null, ai: null, model: null, modelName: null },
    ...{ channels: [], spentMonthUsd: 0, spentTodayUsd: 0, questionsToday: 0 },
  },
} as BotPageProps;

const list = (apps: BotApp[], more: Partial<typeof page> = {}) =>
  renderToStaticMarkup(
    <AppList
      {...page}
      apps={apps}
      last={null}
      onOpen={nothing}
      onRemove={nothing}
      {...more}
    />,
  );

describe("the apps a bot reads", () => {
  it("says what connecting one is good for while there is none", () => {
    const html = list([]);
    expect(html).toContain("Ada reads only this chat.");
    expect(html).toContain("Connect an app");
  });

  it("says what it reads in each, and who gets that", () => {
    const html = list([vault, sales]);
    for (const words of [
      ...["Team vault", "Knowledge vault", "Reads everything"],
      ...["Sales", "Power BD", "Reads Leads", "Confidential items always"],
      "goes to the company whose AI it uses",
      "Connect another app",
      'aria-label="Disconnect Sales"',
    ])
      expect(html).toContain(words);
    expect(html).not.toContain("open it");
  });

  it("warns where not everybody can open one", () => {
    const people = ["Ann", "Ben", "Cem", "Dana", "Eli"];
    const closedIn = [{ channelId: "general", people, more: 7 }];
    const html = list([{ ...vault, closedIn }]);
    expect(html).toContain("general");
    expect(html).toContain("Ann, Ben, Cem and 9 more can&#x27;t open it");
    expect(html).toContain("may ask the bot directly");
    expect(
      list([
        { ...vault, closedIn: [{ ...closedIn[0], people: ["Ann"], more: 0 }] },
      ]),
    ).toContain("Ann can&#x27;t open it");
  });

  it("says when its owner has lost access, and nothing of channels then", () => {
    const closedIn = [{ channelId: "general", people: ["Ann"], more: 0 }];
    const html = list([{ ...vault, open: false, closedIn }]);
    expect(html).toContain("Tom can&#x27;t open Team vault any more");
    expect(html).not.toContain("Ann");
  });

  it("offers no more than it may have", () => {
    const all = Array.from({ length: MAX_APPS }, (_, i) => ({
      ...vault,
      driveId: `v${i}`,
    }));
    expect(list(all)).not.toContain("Connect another app");
  });

  it("puts what it reads in words", () => {
    expect(readsOf({ ...vault, topics: ["grants", "law"] })).toBe(
      "Reads only notes about grants and law",
    );
    const types = sales.types.map((one) => ({ ...one, on: true }));
    expect(readsOf({ ...sales, types })).toBe(
      "Reads everything: Leads and Contacts",
    );
    expect(readsOf({ ...sales, types: [type("Leads", false)] })).toBe(
      "Reads nothing yet",
    );
  });
});

describe("what it reads in an app", () => {
  const choice: BotAppChoice = {
    ...{ driveId: "v", name: "Team vault", appName: "Knowledge vault" },
    ...{ kind: "VAULT", known: true, about: "38 notes", types: [] },
    topics: [
      { name: "grants", count: 12 },
      { name: "law", count: 1 },
    ],
  };
  const draw = (what: Partial<BotAppChoice>, now?: BotApp) =>
    renderToStaticMarkup(
      <WhatItReads
        choice={{ ...choice, ...what }}
        now={now}
        busy={false}
        onSave={nothing}
        onCancel={nothing}
      />,
    );

  it("is everything in a vault, unless topics are chosen", () => {
    const html = draw({});
    expect(html).toContain("Connect Team vault");
    expect(html).not.toContain("12 notes");
    const some = draw({}, { ...vault, topics: ["grants", "old"] });
    expect(some).toMatch(/12 notes/);
    expect(some).toContain("1 note<");
    // One that no note has any more can be taken out.
    expect(some).toContain("old");
    expect(some).toContain("2 topics chosen");
    expect(some).toContain("a vault of its own");
  });

  it("is ticked for each kind of record", () => {
    const html = draw({ kind: "RECORDS", types: sales.types });
    expect(html.match(/checked=""/g)).toHaveLength(1);
    expect(html).toContain("Confidential items always stay out.");
  });

  it("is nothing at first in an app that nobody has looked at", () => {
    const types = [type("Recipes", true)];
    const html = draw({
      ...{ kind: "RECORDS", known: false, appName: "Cook book", types },
    });
    expect(html).toContain("doesn&#x27;t know Cook book");
    expect(html).not.toContain('checked=""');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Connect/);
  });
});
