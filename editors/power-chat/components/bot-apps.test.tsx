/** The tab "Connected apps" of a bot's page, drawn without a browser. */
import {
  Children,
  type ComponentProps,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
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

const { AppList, MAX_APPS, WhatItReads } = await import("./BotApps.js");
const { AppRow, readsOf } = await import("./BotAppRow.js");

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

type Shown = Partial<ComponentProps<typeof AppList>>;
const acts = {
  ...{ onToggle: nothing, onOpen: nothing, onRemove: nothing },
  ...{ onAgain: nothing, onChannels: nothing },
};
/** The tab, with none of its rows open unless `rows` names them. */
const list = (apps: BotApp[] | null, more: Shown = {}) =>
  renderToStaticMarkup(
    <AppList
      {...page}
      {...acts}
      apps={apps}
      failed={false}
      rows={new Set()}
      last={null}
      {...more}
    />,
  );
/** With all of its rows open. */
const opened = (apps: BotApp[], more: Shown = {}) =>
  list(apps, { rows: new Set(apps.map(({ driveId }) => driveId)), ...more });
const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&#x27;", "'")
    .replace(/\s+/g, " ");
/** Somebody else runs it. */
const theirs = { bot: { ...page.bot, owner: `0x2` } };
const names = [`Team vault`, `Sales`];
const named = { bot: { ...page.bot, apps: names } };
const hasAll = (html: string, words: readonly string[]) =>
  expect(words.filter((one) => !html.includes(one))).toEqual([]);
const hasNone = (html: string, words: readonly string[]) =>
  expect(words.filter((one) => html.includes(one))).toEqual([]);

const CONNECT = "Connect an app";
const NONE_YET = ["Ada reads only this chat.", CONNECT];
const SHORT = [
  ...["Team vault", "Knowledge vault", "Everything"],
  ...["Sales", "Power BD", "1 of 2 kinds", "Works"],
  "goes to the company whose AI it uses",
];
const ONLY_INSIDE = ["Confidential items", "Disconnect", "need a look"];
const SALES_INSIDE = [
  ...["Reads Leads", "Confidential items always"],
  ...["Disconnect Sales", "Change what it reads in Sales"],
];
const NOT_THERE = ["Disconnect Team vault", "open it"];
const CLOSED_ROW = /<button[^>]*aria-expanded="false"/g;
const OPEN_ROW = /<button[^>]*aria-expanded="true"/g;

it("says what connecting one is good for while there is none", () => {
  hasAll(list([]), NONE_YET);
});

it("is one short line for each, and the rest once it is opened", () => {
  const html = list([vault, sales]);
  hasAll(html, SHORT);
  hasNone(html, ONLY_INSIDE);
  expect(html.match(CLOSED_ROW)).toHaveLength(2);
  const open = list([vault, sales], { rows: new Set([sales.driveId]) });
  hasAll(open, SALES_INSIDE);
  hasNone(open, NOT_THERE);
  expect(open.match(OPEN_ROW)).toHaveLength(1);
});

const ITS_ICON = "background-image:url(";
const SOUNDS_LIKE = "Knowledge vault for cooks";
it("has the icon of an app, but not one that it only sounds like", () => {
  const other = { ...vault, appName: SOUNDS_LIKE };
  expect(list([vault])).toContain(ITS_ICON);
  expect(list([other])).not.toContain(ITS_ICON);
});

const START = "<ul";
const ONLY_THEY = "only they can let it do more there";
it("offers to connect one above the list, to whoever runs the bot", () => {
  const [above, below] = list([vault]).split(START);
  expect(above).toContain(CONNECT);
  expect(below).not.toContain(CONNECT);
  const others = list([vault], theirs);
  expect(others).not.toContain(CONNECT);
  expect(others).toContain(ONLY_THEY);
});

// Told in words, too, and not by its colour alone.
const ONE_LOOK = ["1 app needs a look", "No access"];
const A_LOOK = "a look";
it("says how many need a look, and only then", () => {
  const shut = { ...vault, driveId: SOUNDS_LIKE, open: false };
  hasAll(textOf(list([vault, shut, sales])), ONE_LOOK);
  expect(list([vault, sales])).not.toContain(A_LOOK);
});

const [WAITS, AGAIN] = ["pc-shimmer", "Try again"];
const WAITING = [
  /<ul aria-busy="true".*Team vault.*Sales.*<\/ul>/,
  /<p role="status"[^>]*>Loading…/,
  /<button[^>]*disabled=""[^>]*>.*Connect an app/,
];
const A_ROW = /<li/g;
it("shows the names at once while it asks for the rest", () => {
  const html = list(null, named);
  for (const what of WAITING) expect(html).toMatch(what);
  expect(html.match(A_ROW)).toHaveLength(names.length);
  expect(html).toContain(WAITS);
  // Without them, and when it went wrong.
  expect(list(null)).toContain(WAITS);
  expect(list(null, { failed: true })).toContain(AGAIN);
});

const FULL = "It reads 20 apps";
it("offers no more than it may have", () => {
  const all = Array.from({ length: MAX_APPS }, (_, i) => ({
    ...vault,
    driveId: `v${i}`,
  }));
  const html = textOf(list(all));
  expect(html).toContain(FULL);
  expect(html).not.toContain(CONNECT);
});

const TOPICS = ["grants", "law"];
const ticked = (on: boolean) => sales.types.map((one) => ({ ...one, on }));
it.each([
  [{ ...vault, topics: TOPICS }, "Reads only notes about grants and law"],
  // Which ones is for those who can open the vault.
  [{ ...vault, topics: [] }, "Reads only some topics"],
  [{ ...sales, types: ticked(true) }, "Reads everything: Leads and Contacts"],
  [{ ...sales, types: ticked(false) }, "Reads nothing yet"],
])("puts what it reads in words: %#", (app, words) =>
  expect(readsOf(app)).toBe(words),
);

type Drawn = ReactElement<{ children?: ReactNode; onClick?: () => void }>;
const partsOf = (of: ReactNode): Drawn[] =>
  Children.toArray(of)
    .filter((one) => isValidElement(one))
    .map((one) => one as Drawn)
    .flatMap((one) => [one, ...partsOf(one.props.children)]);
const BUTTON = "button";
const isButton = ({ type }: Drawn) => type === BUTTON;

/** One row, with the button that a press or a key gets to. */
function drawRow(open: boolean, onToggle: () => void) {
  const parts: Drawn[] = [];
  const Probe = () => {
    const more = { app: vault, isMine: true, focused: false, open, onToggle };
    const changes = { onChange: nothing, onChanges: nothing };
    const row = AppRow({ ...page, ...acts, ...changes, ...more });
    parts.push(...partsOf(row));
    return row;
  };
  const html = renderToStaticMarkup(<Probe />);
  return { html, button: parts.find(isButton) };
}

/** The whole line is a button, so the browser takes both keys to a click. */
const ALL_A_BUTTON = /^<li><button type="button"(?![^>]*(?:tabindex|disabled))/;
const TELLS = /aria-expanded="(\w+)"/;
const CONTROLS = /aria-controls="([^"]+)".*<div id="\1"/;
const INSIDE = "What it reads";
it("opens and closes a row with Enter and Space, as any button does", () => {
  let open = false;
  const toggle = () => void (open = !open);
  for (const now of [false, true, false]) {
    const { html, button } = drawRow(open, toggle);
    expect(html).toMatch(ALL_A_BUTTON);
    expect(TELLS.exec(html)?.[1]).toBe(String(now));
    expect(CONTROLS.test(html)).toBe(now);
    expect(html.includes(INSIDE)).toBe(now);
    button?.props.onClick?.();
    expect(open).toBe(!now);
  }
});

const people = ["Ann", "Ben", "Cem", "Dana", "Eli"];
const [ANN] = people;
const closedIn = [{ channelId: `general`, people, more: 7 }];
const show = (more: Partial<BotApp>, whose: Shown = {}) =>
  textOf(opened([{ ...vault, ...more }], whose));

const CLOSED = [
  "Let everybody in these channels open Team vault",
  "Choose its channels",
  "general",
  "Ann, Ben, Cem and 9 more can't open it",
  "can ask the bot directly",
];
const ONE_CLOSED = "Ann can't open it";
it("says which channels an app is closed in, and why", () => {
  const one = [{ ...closedIn[0], people: [ANN], more: 0 }];
  hasAll(show({ closedIn }), CLOSED);
  expect(show({ closedIn: one })).toContain(ONE_CLOSED);
});

const SHUT = [
  "Give Tom access to Team vault again",
  "Tom can't open Team vault any more",
];
const TO_REMOVE = / Disconnect /g;
it("says when its owner has lost access, and nothing of channels then", () => {
  const html = show({ open: false, closedIn });
  hasAll(html, SHUT);
  expect(html).not.toContain(ANN);
  expect(html.match(TO_REMOVE)).toHaveLength(1);
});

const HIDDEN = [
  ...["May change: Not shown", "What it may change"],
  "Only people who can open the app see this.",
  "changes in them only what Tom lets it",
];
const CLAIMS = ["changes nothing in them", "Nothing", "the app offers nothing"];
it("says when what it may change isn't shown to whoever looks", () => {
  const hidden = show({ changes: [], changesHidden: true }, theirs);
  hasAll(hidden, HIDDEN);
  hasNone(hidden, [...CLAIMS, "Choose"]);
  // An app that offers nothing, also from a server that doesn't say.
  for (const more of [{ changesHidden: false }, {}])
    expect(show({ changes: [], ...more })).toContain(CLAIMS[0]);
});

const TICK = "Choose what it reads";
const NOTHING_READ = [
  ...["Not set up", "Reads nothing yet", "Tick what it may read there", TICK],
];
const ASK_TOM = "Ask Tom to tick what it may read there";
const FIRST_CLOSED = "Ann, Ben, Cem";
it("offers the tick boxes where it reads nothing, to who may tick them", () => {
  const none = { ...sales, types: ticked(false) };
  hasAll(show(none), NOTHING_READ);
  const others = show(none, theirs);
  expect(others).toContain(ASK_TOM);
  expect(others).not.toContain(TICK);
  // What else there is to say of it is still there.
  expect(show({ ...none, closedIn })).toContain(FIRST_CLOSED);
});

const GONE_THERE = "A drive that is gone";
const DISCONNECT_IT = "Disconnect it: its drive isn't in your workspace";
const IN_A_MOMENT = "Try again in a moment";
it("tells a drive that is gone from one that only gave no answer", () => {
  const gone = show({ name: GONE_THERE, open: false, gone: true });
  expect(gone).toContain(DISCONNECT_IT);
  expect(gone).not.toContain(AGAIN);
  const away = show({ open: false, gone: null });
  expect(away).toContain(IN_A_MOMENT);
  // An older server only has its name for it.
  const old = show({ name: GONE_THERE, open: false });
  expect(old).toContain(DISCONNECT_IT);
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

  it("has a ticked kind that is gone from the drive, to be taken out", () => {
    const [here, gone] = [type("Recipes", true), type("Menus", true)];
    const now = { ...sales, known: false, types: [here, gone] };
    const html = draw({ kind: "RECORDS", known: false, types: [here] }, now);
    expect(html).toContain("Menus");
    expect(html.match(/checked=""/g)).toHaveLength(2);
    // One that isn't ticked has nothing to take out.
    const off = { ...now, types: [here, { ...gone, on: false }] };
    expect(draw({ kind: "RECORDS", types: [here] }, off)).not.toContain(
      "Menus",
    );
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
