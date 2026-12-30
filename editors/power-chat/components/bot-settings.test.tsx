/** The settings of both kinds of bots, drawn without a browser. */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Bot } from "../lib/api.js";
import { NEW_BOT } from "../lib/bots.js";
import type { ServerState } from "../lib/server.js";
import type { OutgoingSettings, OutgoingWebhook } from "../lib/services-api.js";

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

const { BotList } = await import("./BotList.js");
const { NewBot } = await import("./NewBot.js");
const { AboutFields } = await import("./BotAbout.js");
const { OutgoingForm } = await import("./OutgoingForm.js");

const nothing = () => undefined;
const draw = (what: ReactNode) => renderToStaticMarkup(what);
/** What is read, without the tags in it. */
const words = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replaceAll("&#x27;", "'")
    .replace(/\s+/g, " ");
/** The tag of the button that says this. */
const button = (html: string, label: string) =>
  html
    .split("<button")
    .slice(1)
    .find((one) => words(`<button${one}`).includes(label));

const TOM = `0x${"1".repeat(40)}`;
const state = {
  members: [
    { id: TOM, name: "Tom", roleIds: [] },
    { id: "bot:1", name: "Ada", roleIds: [] },
  ],
  roles: [{ id: "everyone", name: "everyone", permissions: [] }],
  categories: [],
  channels: [
    { id: "general", name: "general", kind: "TEXT", private: false },
    { id: "plans", name: "plans", kind: "TEXT", private: false },
  ],
} as unknown as ServerState;

const bot = (more: Partial<Bot> = {}): Bot => ({
  ...NEW_BOT,
  id: "1",
  memberId: "bot:1",
  name: "Ada",
  owner: TOM,
  ownerName: "Tom",
  standing: "ON",
  createdAt: "2026-12-21T10:00:00.000Z",
  lastAt: null,
  ai: null,
  model: "a/b",
  modelName: "Sonnet",
  channels: [],
  spentMonthUsd: 1.5,
  spentTodayUsd: 0,
  questionsToday: 0,
  ...more,
});
const service = (more: Partial<OutgoingWebhook> = {}): OutgoingWebhook => ({
  id: "o1",
  name: "Fleet",
  color: null,
  picture: null,
  word: "fleet",
  channelIds: ["general", "plans"],
  host: "fleet.example.com",
  hasSecret: true,
  who: "OWNER",
  people: [],
  answers: true,
  paused: false,
  standing: "ON",
  isMine: false,
  madeBy: "0x2",
  madeByName: "Ana",
  createdAt: "2026-12-20T10:00:00.000Z",
  lastAt: null,
  lastResult: null,
  ...more,
});

describe("the list", () => {
  const list = (
    bots: Bot[],
    services: OutgoingWebhook[],
    more: Partial<Parameters<typeof BotList>[0]> = {},
  ) =>
    draw(
      <BotList
        state={state}
        meId={TOM}
        bots={bots}
        services={services}
        mayAdd={{ ai: true, service: true }}
        whyNone={null}
        knowsAll
        busy={false}
        gone="DELETED"
        onOpen={nothing}
        onOpenService={nothing}
        onNew={nothing}
        onPauseAll={nothing}
        {...more}
      />,
    );

  it("has both kinds in one, the oldest first", () => {
    const html = list([bot()], [service()]);
    expect(html.match(/<ul/g)).toHaveLength(1);
    const text = words(html);
    expect(text).toMatch(/Fleet @fleet.*Ada/);
    expect(text).toContain("In general, plans");
    expect(text).toContain("Goes to fleet.example.com");
    expect(text).toContain("Run by Ana. Only Ana may ask it.");
    expect(text).toContain("run by Tom");
    expect(text.toLowerCase()).not.toContain("webhook");
  });
  it("says what a service is for where that is known", () => {
    expect(words(list([], [service({ purpose: "Starts agents" })]))).toContain(
      "Starts agents",
    );
  });
  it("pauses all as long as one of either kind works", () => {
    const paused = bot({ standing: "PAUSED" });
    expect(list([paused], [service()])).toContain("Pause all");
    expect(list([bot()], [service({ standing: "PAUSED" })])).toContain(
      "Pause all",
    );
    // Only an AI's bots go on together: a service waits for its owner.
    const none = words(list([paused], [service({ standing: "PAUSED" })]));
    expect(none).toContain("Let all work again");
    expect(none).toContain("only goes on when whoever runs it resumes it");
    const services = words(list([], [service({ standing: "PAUSED" })]));
    expect(services).not.toContain("Let all work again");
    expect(services).toContain("No bot works now.");
  });
  it("says that all are paused only where it knows of all", () => {
    const paused = bot({ standing: "PAUSED" });
    const some = words(list([paused], [], { knowsAll: false }));
    expect(some).toContain("The bots that an AI answers for are paused.");
    expect(some).not.toContain("No bot works now.");
    const services = [service({ standing: "PAUSED" })];
    const others = words(list([], services, { knowsAll: false }));
    expect(others).not.toContain("No bot works now.");
    expect(others).toContain("only goes on when whoever runs it resumes it");
  });
  it("names the channels where one reads along as they are written", () => {
    const channels = [{ ...state.channels[0], name: "Board Room" }];
    const more = { state: { ...state, channels } };
    const along = service({ readsAlongIn: ["general"] });
    expect(words(list([], [along], more))).toContain(
      "Reads along in Board Room",
    );
  });
  it("lets the AI's bots go on, though a service works again already", () => {
    const paused = bot({ standing: "PAUSED" });
    const html = list([paused], [service({ isMine: true })]);
    expect(button(html, "Let all work again")).toBeDefined();
    expect(button(html, "Pause all")).toBeDefined();
    expect(words(html)).toContain("that an AI answers for are paused");
    // One of them works: those left were paused one by one.
    expect(list([paused, bot({ id: "2" })], [])).not.toContain("Let all work");
  });
  it("says of one's own that one runs it, and of one without a channel so", () => {
    const text = words(list([], [service({ isMine: true })]));
    expect(text).toContain("Run by you. Only you may ask it.");
    const gone = service({ standing: "CHANNEL_GONE", channelIds: [] });
    expect(words(list([], [gone]))).not.toContain("In no channel yet");
  });
  it("says why there can be none of either", () => {
    const more = { mayAdd: { ai: false, service: false }, whyNone: "No key." };
    expect(words(list([], [], more))).toContain("No key.");
    const one = words(list([], [service()], more));
    expect(one).toContain("No key.");
    expect(one).not.toContain("no more fit");
  });
  it("adds one as long as there is room for either kind", () => {
    const many = Array.from({ length: 10 }, (_, i) => service({ id: `o${i}` }));
    expect(button(list([], many), "Add bot")).not.toContain('disabled=""');
    const full = list([], many, { mayAdd: { ai: false, service: true } });
    expect(button(full, "Add bot")).toContain('disabled=""');
    expect(words(full)).toContain("There are 10, and no more fit in one chat.");
    // How many bots an AI answers for isn't known.
    const unread = { mayAdd: { ai: false, service: true }, knowsAll: false };
    expect(words(list([], many, unread))).not.toContain("no more fit");
  });
  it("says what became of the one that was open", () => {
    const gone = (of: "DELETED" | "BY_SOMEONE") =>
      list([bot()], [], { from: "o1", gone: of });
    expect(gone("BY_SOMEONE")).toContain("Someone else deleted this bot.");
    expect(gone("DELETED")).toContain("Deleted.");
    expect(list([], [service()], { from: "o1" })).not.toContain("eleted");
  });
});

describe("Add bot", () => {
  const choice = (whyNoService: string | null = null) =>
    draw(
      <NewBot
        whyNoAi={null}
        whyNoService={whyNoService}
        onAi={nothing}
        onService={nothing}
        onBack={nothing}
      />,
    );
  it("asks who answers, and names the webhook only as a hint", () => {
    const text = words(choice());
    expect(text).toContain("Who answers for the new bot?");
    expect(button(choice(), "An AI")).not.toContain('disabled=""');
    expect(button(choice(), "Your own service")).not.toContain('disabled=""');
    expect(text.match(/webhook/g)).toHaveLength(1);
  });
  it("says why there can't be a service", () => {
    const why = "Whoever runs it has to set a key.";
    const html = choice(why);
    expect(button(html, "Your own service")).toContain('disabled=""');
    expect(words(html)).toContain(why);
  });
});

describe("what calls a bot", () => {
  const form = (word: string, more: Partial<OutgoingSettings> = {}) =>
    draw(
      <OutgoingForm
        state={state}
        meId={TOM}
        settings={{
          webhooks: [],
          available: true,
          whyNot: null,
          provesPeople: true,
          hasPublicAddress: true,
          ...more,
        }}
        webhook={service({ word, isMine: true })}
        busy={false}
        guide="any"
        onGuide={() => undefined}
        onSave={nothing}
        onCancel={nothing}
      />,
    );
  it("is a word that no bot is called by, and another is offered", () => {
    const html = form("ada");
    expect(html).toContain("@ada already means the bot Ada here.");
    expect(button(html, "Take @ada-bot")).toBeDefined();
    expect(form("fleet")).not.toContain("Take @");
  });
  it("asks what a service is for only where the server keeps that", () => {
    expect(form("fleet")).not.toContain("What it is for");
    expect(form("fleet", { keepsPurpose: false })).not.toContain(
      "What it is for",
    );
    expect(form("fleet", { keepsPurpose: true })).toContain("What it is for");
  });
  it("is a name that no service hears, and another is offered", () => {
    const about = (name: string) =>
      draw(
        <AboutFields
          state={state}
          services={[service()]}
          ownId={null}
          about={{ ...NEW_BOT, name }}
          tried={0}
          onChange={nothing}
        />,
      );
    expect(words(about("Fleet"))).toContain(
      "@fleet already calls Fleet, which a service answers for. A message that begins with @fleet goes to that service, even when somebody means this bot.",
    );
    expect(button(about("Fleet"), "Call it AI Fleet")).toBeDefined();
    expect(words(about("Grace"))).not.toContain("a service answers for");
  });
});
