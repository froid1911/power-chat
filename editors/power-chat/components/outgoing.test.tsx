/** Outgoing webhooks in the chat and in the settings, drawn without a browser. */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ChatApi, ChatMessage } from "../lib/api.js";
import type {
  OutgoingHere,
  OutgoingSettings,
  OutgoingWebhook,
} from "../lib/services-api.js";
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

const { OutgoingList } = await import("./OutgoingSettings.js");
const { OutgoingForm } = await import("./OutgoingForm.js");
const { OutgoingDetails } = await import("./OutgoingDetails.js");
const { OutgoingGuide } = await import("./OutgoingGuide.js");
const { MemberList } = await import("./MemberList.js");
const { ChannelAccessDialog } = await import("./ChannelAccessDialog.js");
const { candidatesFor, MentionSuggestions } =
  await import("./MentionSuggestions.js");
const { Reactions } = await import("./Reactions.js");
const { ProfilesProvider } = await import("../lib/profiles.js");
const { WebhookFaces } = await import("../lib/webhook-faces.js");
const { BotFaces } = await import("../lib/bot-faces.js");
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
const here = (more: Partial<OutgoingHere> = {}): OutgoingHere => ({
  id: "o1",
  name: "Fleet",
  color: null,
  picture: null,
  word: "fleet",
  host: "hooks.example",
  who: "EVERYONE",
  mayUse: true,
  ownerName: "Tom",
  ...more,
});

describe("the list", () => {
  const list = (of: OutgoingSettings) =>
    draw(
      <OutgoingList
        state={state}
        settings={of}
        busy={false}
        vanished={false}
        onOpen={nothing}
        onNew={nothing}
      />,
    );
  it("says the word, the host, the channels, who may, and how it is", () => {
    const text = words(
      list(
        settings({
          webhooks: [
            webhook({ channelIds: ["general", "plans"] }),
            webhook({
              id: "o2",
              name: "Ops",
              word: "ops",
              isMine: false,
              madeByName: "Bob",
              standing: "PAUSED",
            }),
          ],
        }),
      ),
    );
    expect(text).toContain("@fleet");
    expect(text).toContain("To hooks.example");
    expect(text).toMatch(/general.*plans/);
    expect(text).toContain("Only you");
    expect(text).toContain("Working");
    expect(text).toContain("Only Bob");
    expect(text).toContain("Paused");
  });
  it("offers none where there can't be any, and says why", () => {
    const why = "This Switchboard has no safe place for secrets.";
    const html = list(settings({ available: false, whyNot: why }));
    expect(html).toContain(why);
    expect(html).not.toContain("<button");
  });
  it("makes no more than fit", () => {
    const webhooks = Array.from({ length: 10 }, (_, i) =>
      webhook({ id: `o${i}` }),
    );
    expect(list(settings({ webhooks }))).toContain("no more fit in one chat");
  });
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
        hasPublicAddress={hasPublicAddress}
        made={false}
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
    expect(html).toContain("How to connect t3code");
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
    expect(html).toContain("Bob made it");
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

it("explains t3code before there is an address, too", () => {
  const html = draw(
    <OutgoingForm
      state={state}
      meId={TOM}
      settings={settings()}
      webhook={null}
      busy={false}
      onSave={nothing}
      onCancel={nothing}
    />,
  );
  expect(html).toContain("How to connect t3code");
  expect(html).toContain("paste it below as the address");
});

it("explains t3code with what is to be copied there", () => {
  const guide = (hasSecret: boolean, answers: boolean) =>
    words(
      draw(
        <OutgoingGuide
          word="fleet"
          then="paste it"
          {...{ hasSecret, answers }}
        />,
      ),
    );
  const text = guide(true, true);
  for (const said of [
    "Scheduled tasks",
    "On webhook",
    "{{body.author.name}} asks from Power Chat: {{body.text}}",
    "{{body.answerUrl}}",
    "{{headers.x-powerchat-delivery}}",
    "Require signature",
    "Under Filters add one: body.event equals message",
    "x-hub-signature-256",
    "New thread each run",
    "One thread",
  ])
    expect(text).toContain(said);
  expect(guide(false, false)).toContain("Better with a secret");
  expect(guide(false, false)).not.toContain("{{body.answerUrl}}");
});

describe("who listens in a channel", () => {
  const said =
    "Messages that start with @fleet go to hooks.example, set up by Tom.";
  it("stands in the member list", () => {
    const list = (outgoing: OutgoingHere[]) =>
      draw(<MemberList state={state} presence={[]} outgoing={outgoing} />);
    expect(list([here()])).toContain(said);
    expect(list([here()])).toContain(">Webhook</span>");
    expect(list([])).not.toContain("Webhooks");
  });
  it("stands where one sees who can see a channel, private or not", () => {
    for (const channel of state.channels.slice(0, 2))
      expect(
        draw(
          <ChannelAccessDialog
            state={state}
            channel={channel}
            meId={TOM}
            outgoing={[here()]}
            onManage={() => Promise.resolve()}
            onClose={nothing}
          />,
        ),
      ).toContain(said);
  });
});

describe("the @ menu", () => {
  const members = [
    { id: BOB, name: "Fleetwood", avatarColor: null },
    { id: "0x3", name: "Flo", avatarColor: null },
  ];
  const ids = (text: string, query: string, all = [here()]) =>
    candidatesFor(
      text,
      { start: text.length - query.length - 1, query },
      members,
      [],
      all,
    ).map((c) => c.id);
  it("offers a webhook only at the start of a message", () => {
    expect(ids("@fl", "fl")).toEqual([BOB, "0x3", "webhook:o1"]);
    expect(ids(" \n@fl", "fl")).toContain("webhook:o1");
    expect(ids("ask @fl", "fl")).toEqual([BOB, "0x3"]);
  });
  it("offers none that the person may not use", () => {
    expect(ids("@fl", "fl", [here({ mayUse: false })])).toEqual([BOB, "0x3"]);
  });
  it("has the word that is written out first", () => {
    expect(ids("@fleet", "fleet")).toEqual(["webhook:o1", BOB]);
  });
  it("stays short with many of them", () => {
    const many = Array.from({ length: 10 }, (_, i) =>
      here({ id: `o${i}`, word: `f${i}` }),
    );
    expect(ids("@f", "f", many)).toHaveLength(6);
  });
  it("shows the badge and the word", () => {
    const [item] = candidatesFor(
      "@fleet",
      { start: 0, query: "fleet" },
      [],
      [],
      [here({ name: "The ships" })],
    );
    const html = draw(
      <MentionSuggestions
        query="fleet"
        items={[item]}
        selected={0}
        onHover={nothing}
        onChoose={nothing}
      />,
    );
    expect(html).toContain(">Webhook</span>");
    expect(html).toContain("@fleet");
    expect(html).toContain("The ships");
    expect(html).toContain("Members and webhooks");
  });
});

it("draws the word like a mention, wherever the message goes on", () => {
  for (const text of ["@fleet fix it", "@fleet-2\nfix it"])
    expect(draw(renderMessage(text))).toMatch(
      /<span class="[^"]*">@fleet(-2)?<\/span>/,
    );
});

describe("a reaction by a webhook", () => {
  const message = {
    id: "m1",
    reactions: [{ emoji: "📨", count: 1, userIds: ["webhook:o1"] }],
  } as unknown as ChatMessage;
  const reactions = async (known: boolean) => {
    const faces = new WebhookFaces(async () =>
      known
        ? [{ id: "webhook:o1", name: "Fleet", color: null, picture: null }]
        : [],
    );
    await faces.look("s1");
    return draw(
      <ProfilesProvider
        api={{} as unknown as ChatApi}
        serverId="s1"
        fromRenown={false}
        myId={TOM}
        signedIn
        onServerChange={() => nothing}
        faces={faces}
        bots={new BotFaces(async () => [])}
      >
        <Reactions message={message} meId={TOM} onToggle={nothing}>
          {null}
        </Reactions>
      </ProfilesProvider>,
    );
  };
  it("shows its name, and never its id", async () => {
    expect(await reactions(true)).toContain("Fleet reacted with 📨");
    const unknown = await reactions(false);
    expect(unknown).toContain("a webhook reacted with 📨");
    expect(unknown).not.toContain("webhook:o1");
  });
});
