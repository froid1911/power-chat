/** The pages of a bot that a service answers for, drawn without a browser. */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ChatApi } from "../lib/api.js";
import type { GuideId, Situation } from "../lib/connect-guide.js";
import type { OutgoingSettings, OutgoingWebhook } from "../lib/services-api.js";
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
// A dialog needs the page's router: here only what is in it counts.
vi.mock("./ui.js", async (real) => ({
  ...(await real<object>()),
  Modal: ({ children }: { children: ReactNode }) => children,
}));
const kept = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => void kept.set(key, value),
});

const { GUIDE_IDS, GUIDES } = await import("../lib/connect-guide.js");
const { OutgoingForm } = await import("./OutgoingForm.js");
const { OutgoingDetails } = await import("./OutgoingDetails.js");
const { OutgoingGuide } = await import("./OutgoingGuide.js");
const { renderMessage } = await import("../lib/format.js");

const draw = (what: ReactNode) => renderToStaticMarkup(what);
const nothing = () => undefined;
/** What is read, without the tags in it. */
const words = (html: string) =>
  html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

const TOM = `0x${"1".repeat(40)}`;
const BOB = `0x${"2".repeat(40)}`;
const general = {
  id: "general",
  name: "general",
  kind: "TEXT",
  private: false,
};
const plans = {
  id: "plans",
  name: "plans",
  kind: "TEXT",
  private: true,
  access: [{ memberId: TOM, level: "ADMIN" }],
};
const state = {
  members: [
    { id: TOM, name: "Tom", roleIds: [] },
    { id: BOB, name: "Bob", roleIds: [] },
    { id: "guest-mia", name: "Mia", roleIds: [] },
  ],
  roles: [{ id: "everyone", name: "everyone", permissions: [] }],
  categories: [],
  channels: [
    general,
    plans,
    { id: "secret", name: "secret", kind: "TEXT", private: true, access: [] },
    { id: "lounge", name: "lounge", kind: "VOICE", private: false },
  ],
} as unknown as ServerState;

const webhook = (more: Partial<OutgoingWebhook> = {}): OutgoingWebhook => ({
  id: "o1",
  name: "Fleet",
  color: null,
  picture: null,
  word: "fleet",
  channelIds: ["general"],
  host: "hooks.example",
  hasSecret: true,
  who: "OWNER",
  people: [],
  answers: true,
  paused: false,
  standing: "ON",
  isMine: true,
  madeBy: TOM,
  madeByName: "Tom",
  createdAt: "2026-12-20T10:00:00.000Z",
  lastAt: null,
  lastResult: null,
  ...more,
});
const settings = (more: Partial<OutgoingSettings> = {}): OutgoingSettings => ({
  webhooks: [],
  available: true,
  whyNot: null,
  provesPeople: true,
  hasPublicAddress: true,
  ...more,
});
describe("the form", () => {
  const form = (
    of: OutgoingWebhook | null,
    more: Partial<OutgoingSettings> = {},
  ) =>
    draw(
      <OutgoingForm
        state={state}
        meId={TOM}
        settings={settings(more)}
        webhook={of}
        busy={false}
        guide="any"
        onGuide={nothing}
        onSave={nothing}
        onCancel={nothing}
      />,
    );
  /** The attributes of the radio in front of these words. */
  const radio = (html: string, label: string) =>
    new RegExp(`<input([^>]*)/><span[^>]*>${label}<`).exec(html)?.[1] ?? "none";

  it("begins with only me, and says what whoever may use it can do", () => {
    const html = form(null);
    expect(radio(html, "Only me")).toContain("checked");
    expect(html).toContain("gives orders to what is behind the address");
    expect(html).not.toContain("check who people are");
  });
  it("leaves only everyone where nobody is checked, and chooses nothing", () => {
    const html = form(null, { provesPeople: false });
    expect(radio(html, "Only me")).toContain("disabled");
    expect(radio(html, "People I choose")).toContain("disabled");
    const everyone = radio(html, "Everyone who may write there");
    expect(everyone).not.toContain("disabled");
    expect(everyone).not.toContain("checked");
    expect(html).toContain("check who people are");
  });
  it("offers the channels that its maker sees, and no voice room", () => {
    const text = words(form(null));
    expect(text).toContain("general");
    expect(text).toContain("plans , a private channel");
    expect(text).not.toContain("secret , a private");
    expect(text).not.toContain("lounge");
  });
  it("offers only people who can be made sure of", () => {
    const text = words(form(webhook({ who: "CHOSEN", people: [BOB] })));
    expect(text).toContain("Bob");
    expect(text).not.toContain("Mia");
    expect(text).toContain("Guests aren't in the list".replace("'", "&#x27;"));
  });
  it("shows neither the address nor the secret again, and can drop that", () => {
    const html = form(webhook());
    expect(html).toContain("It goes to hooks.example, and can");
    expect(html).toContain("One is set, and can");
    expect(html).toContain("Take the secret away");
    expect(form(webhook({ hasSecret: false }))).not.toContain(
      "Take the secret",
    );
  });
  it("points to the guide where it is", () => {
    expect(form(null)).toContain("the guide above says which");
    const html = form(webhook({ hasSecret: false }));
    expect(html).not.toContain("How to connect your service");
    expect(html).not.toContain("the guide above");
    expect(words(html)).toContain("the guide on the bot&#x27;s page says");
  });
  it("says that answers need a public address", () => {
    expect(form(null)).not.toContain("PUBLIC_URL");
    expect(form(null, { hasPublicAddress: false })).toContain("PUBLIC_URL");
    expect(
      form(webhook({ answers: false }), { hasPublicAddress: false }),
    ).not.toContain("PUBLIC_URL");
  });
});

describe("its page", () => {
  const page = (of: OutgoingWebhook, hasPublicAddress = true) =>
    draw(
      <OutgoingDetails
        state={state}
        me={{ id: TOM, name: "Tom", color: "#fff", signedIn: true }}
        api={{} as unknown as ChatApi}
        serverId="s1"
        driveId={null}
        run={() => Promise.resolve(true)}
        manage={() => Promise.resolve()}
        busy={false}
        webhook={of}
        settings={settings({ hasPublicAddress })}
        made={false}
        guide="any"
        onGuide={nothing}
        change={() => Promise.resolve(true)}
        onEdit={nothing}
        onDelete={nothing}
        onBack={nothing}
      />,
    );
  it("lets its owner change, test, pause and delete it", () => {
    const html = page(webhook());
    for (const label of ["Change", "Send a test", "Pause", "Delete"])
      expect(html).toContain(`>${label}</button>`);
    expect(html).toContain("the service may act on it");
    expect(html).toContain("How to connect your service");
    expect(page(webhook({ standing: "PAUSED" }))).toContain(">Resume<");
  });
  it("has a picture that every administrator can choose", () => {
    const theirs = { isMine: false, madeBy: BOB, madeByName: "Bob" };
    for (const one of [{}, theirs]) {
      expect(page(webhook(one))).toContain(">Add a picture</button>");
      const html = page(
        webhook({ ...one, picture: "data:image/png;base64,x" }),
      );
      expect(html).toContain(">Change picture</button>");
      expect(html).toContain(">Remove</button>");
    }
    expect(page(webhook(theirs))).toContain("You can give it a picture");
  });
  it("lets another administrator only pause and delete it, and says why", () => {
    const theirs = { isMine: false, madeBy: BOB, madeByName: "Bob" };
    const html = page(webhook(theirs));
    expect(html).toContain(">Pause</button>");
    expect(html).toContain(">Delete</button>");
    expect(html).not.toContain(">Change<");
    expect(html).not.toContain("Send a test<");
    expect(html).not.toContain("How to connect");
    expect(html).toContain("Bob runs it");
    // It leads to their machine: only they have it go on.
    expect(page(webhook({ ...theirs, standing: "PAUSED" }))).not.toContain(
      ">Resume<",
    );
  });
  it("names the people who were chosen", () => {
    const text = words(
      page(webhook({ who: "CHOSEN", people: [BOB, "0xgone"] })),
    );
    expect(text).toContain("You, Bob and someone who left");
  });
  it("says when answers can't come back", () => {
    expect(page(webhook(), false)).toContain("PUBLIC_URL");
    expect(page(webhook({ answers: false }), false)).not.toContain(
      "PUBLIC_URL",
    );
  });
});

it("explains how to connect before there is an address, too", () => {
  const html = draw(
    <OutgoingForm
      state={state}
      meId={TOM}
      settings={settings()}
      webhook={null}
      busy={false}
      guide="any"
      onGuide={nothing}
      onSave={nothing}
      onCancel={nothing}
    />,
  );
  expect(html).toContain("How to connect your service");
  expect(html).toContain("paste it below as the address");
});

describe("the guide for connecting a service", () => {
  const page = (guide: GuideId, more: Partial<Situation> = {}) =>
    draw(
      <OutgoingGuide
        now={{
          ...{ word: "fleet", hasSecret: true, answers: true, at: "form" },
          ...more,
        }}
        guide={guide}
        onGuide={nothing}
      />,
    );
  const read = (...of: Parameters<typeof page>) => words(page(...of));

  it("asks first what is to be connected, as tabs for the keyboard, too", () => {
    const html = page("n8n");
    expect(html).toContain("What do you want to connect?");
    const tabs = [...html.matchAll(/<button[^>]*role="tab"[^>]*>([^<]*)/g)];
    expect(tabs.map(([, label]) => label)).toEqual(
      Object.values(GUIDES)
        .map(({ label }) => label)
        .filter((label) => label !== "A program that fetches"),
    );
    const chosen = tabs.filter(([tab]) => tab.includes('aria-selected="true"'));
    expect(chosen.map(([, label]) => label)).toEqual(["n8n"]);
    expect(tabs.filter(([tab]) => tab.includes('tabindex="0"'))).toEqual(
      chosen,
    );
    expect(html).toContain(
      `aria-labelledby="${/id="([^"]*)"/.exec(chosen[0][0])?.[1]}"`,
    );
  });
  it("explains t3code with what is to be copied there", () => {
    const text = read("t3code");
    for (const said of [
      "Scheduled tasks",
      "On webhook",
      "{{body.author.name}} asks from Power Chat: {{body.text}}",
      "{{body.answerUrl}}",
      "{{headers.x-powerchat-delivery}}",
      "Require signature",
      "body.event equals message",
      "x-hub-signature-256",
      "New thread each run",
      "One thread",
    ])
      expect(text).toContain(said);
    const without = read("t3code", { hasSecret: false, answers: false });
    expect(without).toContain("Better with a secret");
    expect(without).not.toContain("{{body.answerUrl}}");
  });
  it("fits every kind of service to what is filled in", () => {
    for (const guide of GUIDE_IDS) {
      expect(read(guide, { word: "shop" })).toContain("@shop");
      expect(read(guide)).toContain("paste it below as the address");
      expect(read(guide, { at: "page" })).toContain("under Change");
      const [some, none] = [true, false].map((answers) =>
        read(guide, { answers }),
      );
      expect(some).not.toMatch(/answers are off or/);
      expect(none).toMatch(/answers are off or/);
      expect(read(guide, { hasSecret: false })).not.toBe(some);
    }
  });
  it("says on each button what it copies", () => {
    const buttons = GUIDE_IDS.flatMap((guide) => [
      ...page(guide).matchAll(
        /<button[^>]*aria-label="(Copy [^"]+)"[^>]*>([^<]*)/g,
      ),
    ]);
    expect(buttons.map(([, , label]) => label)).toContain("Copy the program");
    for (const [, name, label] of buttons) expect(label).toBe(name);
  });
});

it("draws the word like a mention, wherever the message goes on", () => {
  for (const text of ["@fleet fix it", "@fleet-2\nfix it"])
    expect(draw(renderMessage(text))).toMatch(
      /<span class="[^"]*">@fleet(-2)?<\/span>/,
    );
});
