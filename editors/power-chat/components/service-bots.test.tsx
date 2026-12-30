/** A bot that somebody's service answers for, as the people in a chat see it. */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ChatApi, ChatMessage } from "../lib/api.js";
import type { AiBot, KnownBot, ServiceBot } from "../lib/bot-directory.js";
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
vi.mock("../lib/back.js", async (real) => ({
  ...(await real<object>()),
  useBackInHand: () => {},
}));
// A dialog needs the page's router: here only what is in it counts.
vi.mock("./ui.js", async (real) => ({
  ...(await real<object>()),
  Modal: ({ children }: { children: ReactNode }) => children,
}));
vi.stubGlobal("window", {
  matchMedia: () => ({ matches: false, addEventListener: () => {} }),
  addEventListener: () => {},
});
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });

const { MemberList } = await import("./MemberList.js");
const { ChannelAccessDialog } = await import("./ChannelAccessDialog.js");
const { candidatesFor, MentionSuggestions } =
  await import("./MentionSuggestions.js");
const { ProfileCard, PersonButton, ShowProfile } =
  await import("./ProfileCard.js");
const { Reactions } = await import("./Reactions.js");
const { AuthorBadge } = await import("./ui.js");
const { ProfilesProvider } = await import("../lib/profiles.js");
const { WebhookFaces } = await import("../lib/webhook-faces.js");
const { BotBook } = await import("../lib/bot-book.js");
const { unlisted } = await import("../lib/bot-directory.js");

const nothing = () => undefined;
/** What is read, without the tags in it. */
const words = (html: string) =>
  html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

const TOM = `0x${"1".repeat(40)}`;
const BOB = `0x${"2".repeat(40)}`;
const state = {
  members: [
    { id: TOM, name: "Tom", roleIds: [], joinedAt: "" },
    { id: BOB, name: "Bob", roleIds: [], joinedAt: "" },
    { id: "bot:1", name: "Zoe", roleIds: [], joinedAt: "" },
  ],
  roles: [{ id: "everyone", name: "everyone", permissions: [] }],
  categories: [],
  channels: [
    { id: "general", name: "general", kind: "TEXT", private: false },
    {
      id: "plans",
      name: "plans",
      kind: "TEXT",
      private: true,
      access: [
        { memberId: TOM, level: "ADMIN" },
        { memberId: "bot:1", level: "READ" },
      ],
    },
  ],
} as unknown as ServerState;
const [general, plans] = state.channels;

const zoe = {
  kind: "AI",
  id: "bot:1",
  name: "Zoe",
  handle: "Zoe",
  color: null,
  picture: null,
  purpose: "Answers questions",
  examples: [],
  owner: TOM,
  ownerName: "Tom",
  awake: true,
  awayWhy: null,
  mayAsk: true,
  directMessages: true,
  channelIds: ["general", "plans"],
  quietChannelIds: [],
  textsGoTo: "Anthropic, through OpenRouter",
} as AiBot;
const fleet = (more: Partial<ServiceBot> = {}): ServiceBot => ({
  kind: "SERVICE",
  id: "webhook:o1",
  name: "Fleet",
  color: null,
  picture: null,
  handle: "fleet",
  purpose: "",
  owner: null,
  ownerName: "Ana",
  awake: true,
  awayWhy: null,
  mayAsk: true,
  channelIds: ["general"],
  textsGoTo: "fleet.example.com",
  who: "EVERYONE",
  ...more,
});

/** Drawn in a chat with these bots. */
async function drawWith(
  bots: KnownBot[],
  what: ReactNode,
  meet: Parameters<InstanceType<typeof BotBook>["meet"]>[0] = [],
): Promise<string> {
  const book = new BotBook(() => Promise.resolve({ bots, unread: [] }));
  await book.look("s1", {
    channelIds: [],
    isAdmin: false,
    hasAi: true,
    hasServices: true,
  });
  book.meet(meet);
  return renderToStaticMarkup(
    <ProfilesProvider
      api={{} as unknown as ChatApi}
      serverId="s1"
      fromRenown={false}
      myId={TOM}
      signedIn
      onServerChange={() => nothing}
      faces={new WebhookFaces(() => Promise.resolve([]))}
      bots={book}
    >
      <ShowProfile value={nothing}>{what}</ShowProfile>
    </ProfilesProvider>,
  );
}

describe("its badge", () => {
  const badge = <AuthorBadge authorId="webhook:o1" />;
  it("is that of any bot; what only comes in keeps its own", async () => {
    expect(await drawWith([fleet()], badge)).toContain(">Bot</span>");
    expect(await drawWith([], badge)).toContain(">Webhook</span>");
  });
  it("is the same on its old messages, though no chat lists it", async () => {
    const said = {
      authorId: "webhook:o1",
      authorName: "Fleet",
      authorColor: null,
      reply: { id: "m1", authorId: BOB },
    };
    expect(await drawWith([], badge, [said])).toContain(">Bot</span>");
  });
});

describe("the member list", () => {
  const list = (bots: KnownBot[], channel = general) =>
    drawWith(
      bots,
      <MemberList state={state} presence={[]} channel={channel} bots={bots} />,
    );
  it("says which of them read along in the channel that is open", async () => {
    const reads = fleet({ readsAlongIn: ["general"] });
    const open = (id: string) =>
      ({ id, name: id }) as Parameters<typeof list>[1];
    const READS = "Reads along here";
    expect(words(await list([reads], open("general")))).toContain(READS);
    expect(words(await list([reads], open("plans")))).not.toContain(READS);
    expect(words(await list([fleet()], open("general")))).not.toContain(READS);
  });
  it("has one heading for both kinds, in the order of their names", async () => {
    const html = words(await list([zoe, fleet()]));
    expect(html).toContain("Bots, 2");
    expect(html).toMatch(/Bots, 2.*Fleet.*Zoe.*Offline, 2/);
    expect(html.toLowerCase()).not.toContain("webhook");
  });
  it("says where the words go, and what it is for where that is known", async () => {
    expect(words(await list([fleet()]))).toContain("Goes to fleet.example.com");
    expect(await list([fleet()])).not.toContain("undefined");
    const html = await list([fleet({ purpose: "Starts agents" })]);
    expect(words(html)).toMatch(/Starts agents.*Goes to fleet\.example\.com/);
  });
  it("has in a private channel only those that are in it", async () => {
    const html = words(await list([zoe, fleet()], plans));
    expect(html).toContain("Bots, 1");
    expect(html).not.toContain("Fleet");
    const there = fleet({ channelIds: ["plans"] });
    expect(words(await list([zoe, there], plans))).toContain("Bots, 2");
  });
  it("opens its card by a button that says who it is", async () => {
    const html = await list([fleet()]);
    expect(html).toMatch(
      /<button[^>]*title="Fleet · Goes to fleet\.example\.com"/,
    );
  });
});

describe("its card", () => {
  const card = (
    bot: ServiceBot,
    onCallService: (() => void) | null = null,
    meId = BOB,
  ) =>
    drawWith(
      [bot],
      <ProfileCard
        profile={{
          person: { id: bot.id, name: bot.name },
          anchor: null as unknown as HTMLElement,
          side: "beside",
        }}
        state={state}
        presence={[]}
        me={{ id: meId, name: "Me", color: "", signedIn: true }}
        checksIdentity
        canWrite
        onMessage={null}
        onCall={null}
        onAsk={null}
        onCallService={onCallService}
        quiet={null}
        onEdit={nothing}
        onClose={nothing}
      />,
    );
  it("says first where the words go, and who runs that", async () => {
    const html = words(await card(fleet({ purpose: "Starts agents" })));
    expect(html).toContain("Fleet Bot Starts agents");
    expect(html).toContain(
      "What you write to it goes to fleet.example.com , which Ana runs.",
    );
    expect(html).toContain("messages that begin with @fleet");
    expect(html).toContain(
      "It doesn&#x27;t read along in any channel that you see.",
    );
    expect(html).toContain("Listens in #general");
  });
  it("tells whoever runs it so", async () => {
    const html = words(await card(fleet({ owner: BOB }), null, BOB));
    expect(html).toContain("which you run.");
    expect(html).toContain("Run by You");
  });
  it("offers its word only where that would reach it", async () => {
    expect(await card(fleet(), nothing)).toMatch(/<button.*Write @fleet/);
    expect(await card(fleet())).not.toContain("Write @fleet");
    expect(words(await card(fleet()))).toContain(
      "Ask it in a channel where it listens.",
    );
  });
  it("says who may ask it, to whoever may not", async () => {
    const html = words(await card(fleet({ who: "OWNER", mayAsk: false })));
    expect(html).toContain("Only Ana may ask Fleet.");
    expect(html).not.toContain("Ask it in a channel");
  });
  it("says of one that no chat lists that nothing goes there", async () => {
    const said = {
      authorId: "webhook:o1",
      authorName: "Fleet",
      authorColor: null,
      reply: { id: "m1", authorId: BOB },
    };
    const unknown = unlisted("webhook:o1", "Fleet", null);
    const html = words(await card(unknown));
    expect(html).toContain("nothing you write goes there");
    expect(html).not.toContain("What you write to it goes");
    // Where the services couldn't be read, that would be a guess.
    const unread = words(await card({ ...unknown, isUnread: true }));
    expect(unread).toContain("may leave this chat");
    expect(unread).not.toContain("nothing you write goes there");
    const button = (
      <PersonButton person={{ id: "webhook:o1", name: "Fleet" }}>
        x
      </PersonButton>
    );
    expect(await drawWith([], button, [said])).toContain("<button");
    // What only comes in has no card.
    expect(await drawWith([], button)).not.toContain("<button");
  });
});

it("stands where one sees who can see a channel, private or not", async () => {
  const dialog = (channel: typeof general, bots: KnownBot[]) =>
    drawWith(
      bots,
      <ChannelAccessDialog
        state={state}
        channel={channel}
        meId={TOM}
        bots={bots}
        onManage={() => Promise.resolve()}
        onOpenRoles={nothing}
        onClose={nothing}
      />,
    ).then(words);
  const both = await dialog(general, [zoe, fleet()]);
  expect(both).toContain("Bots here, 2");
  expect(both).toContain("Texts go to Anthropic, through OpenRouter.");
  expect(both).toContain(
    "Messages that begin with @fleet go to fleet.example.com, which Ana runs.",
  );
  // One that reads along gets all, and one that is quiet or asleep nothing.
  const said = async (more: Partial<ServiceBot>) =>
    dialog(general, [fleet(more)]);
  const all =
    "It reads along: what people write here goes to fleet.example.com, which Ana runs.";
  const reads = await said({ readsAlongIn: ["general"] });
  expect(reads).toContain(all);
  expect(reads).not.toContain("Messages that begin with");
  expect(await said({ readsAlongIn: ["plans"] })).not.toContain(all);
  const none = "It gets nothing that people write here now.";
  for (const more of [
    { quietChannelIds: ["general"], readsAlongIn: ["general"] },
    { turnedPrivateIds: ["general"] },
    { awake: false, awayWhy: "It is paused." },
  ]) {
    const html = await said(more);
    expect(html).toContain(none);
    expect(html).not.toContain("fleet.example.com");
    if (more.awayWhy) expect(html).toContain(`${none} ${more.awayWhy}`);
  }
  // One that is a member has its own line among those with access.
  const inPlans = await dialog(plans, [zoe, fleet({ channelIds: ["plans"] })]);
  expect(inPlans).toContain("Bots here, 1");
  expect(await dialog(plans, [zoe, fleet()])).not.toContain("Bots here");
});

describe("the @ menu", () => {
  const members = [
    { id: BOB, name: "Fleetwood", avatarColor: null },
    { id: "0x3", name: "Flo", avatarColor: null },
  ];
  const ids = (text: string, query: string, all = [fleet()]) =>
    candidatesFor(
      text,
      { start: text.length - query.length - 1, query },
      members,
      [],
      all,
    ).map((c) => c.id);
  it("offers a service only at the start of a message", () => {
    expect(ids("@fl", "fl")).toEqual([BOB, "0x3", "webhook:o1"]);
    expect(ids(" \n@fl", "fl")).toContain("webhook:o1");
    expect(ids("ask @fl", "fl")).toEqual([BOB, "0x3"]);
  });
  it("offers none that the person may not ask", () => {
    expect(ids("@fl", "fl", [fleet({ mayAsk: false })])).toEqual([BOB, "0x3"]);
  });
  it("has the word that is written out first", () => {
    expect(ids("@fleet", "fleet")).toEqual(["webhook:o1", BOB]);
  });
  it("stays short with many of them", () => {
    const many = Array.from({ length: 10 }, (_, i) =>
      fleet({ id: `webhook:o${i}`, handle: `f${i}` }),
    );
    expect(ids("@f", "f", many)).toHaveLength(6);
  });
  it("shows the badge and the word", async () => {
    const [item] = candidatesFor(
      "@fleet",
      { start: 0, query: "fleet" },
      [],
      [],
      [fleet({ name: "The ships" })],
    );
    const html = await drawWith(
      [fleet()],
      <MentionSuggestions
        query="fleet"
        items={[item]}
        selected={0}
        onHover={nothing}
        onChoose={nothing}
      />,
    );
    expect(html).toContain(">Bot</span>");
    expect(html).toContain("@fleet");
    expect(html).toContain("The ships");
    expect(html).toContain("Members and bots");
  });
});

describe("its reaction", () => {
  const message = {
    id: "m1",
    reactions: [{ emoji: "📨", count: 1, userIds: ["webhook:o1"] }],
  } as unknown as ChatMessage;
  const said = {
    authorId: BOB,
    authorName: "Bob",
    authorColor: null,
    reactions: message.reactions,
  };
  const drawn = (bots: KnownBot[]) =>
    drawWith(
      bots,
      <Reactions message={message} meId={TOM} onToggle={nothing}>
        {null}
      </Reactions>,
      [said],
    );
  it("shows its name, and never its id", async () => {
    expect(await drawn([fleet()])).toContain("Fleet reacted with 📨");
    const unknown = await drawn([]);
    expect(unknown).toContain("a bot reacted with 📨");
    expect(unknown).not.toContain("webhook:o1");
  });
});

it("says before a channel turns public who can't turn it back", async () => {
  const dialog = (channel: typeof general, permissions: string[] = []) =>
    drawWith(
      [],
      <ChannelAccessDialog
        state={
          {
            ...state,
            roles: [{ id: "everyone", name: "everyone", permissions }],
          } as unknown as ServerState
        }
        channel={channel}
        meId={TOM}
        bots={[]}
        onManage={() => Promise.resolve()}
        onOpenRoles={nothing}
        onClose={nothing}
      />,
    );
  const locked = (html: string) =>
    /<button[^>]*role="switch"[^>]*>/.exec(html)![0].includes("disabled=");
  const WARNS = "you can't make it private again";
  // Tom manages #plans by its list alone.
  const before = await dialog(plans);
  expect(before).toContain(WARNS.replace("'", "&#x27;"));
  expect(locked(before)).toBe(false);
  const after = await dialog({ ...plans, private: false });
  expect(after).not.toContain("Make it private to choose who can.");
  expect(after).toContain(
    "Only people whose role lets them manage channels can make it private.",
  );
  expect(locked(after)).toBe(true);
  for (const channel of [plans, general]) {
    const html = await dialog(channel, ["MANAGE_CHANNELS"]);
    expect(html).not.toContain(WARNS.replace("'", "&#x27;"));
    expect(locked(html)).toBe(false);
  }
});

describe("who can use @here, where one sees who can see a channel", () => {
  const dialog = async (
    roles: object[],
    more: Partial<typeof general> = {},
  ): Promise<string> => {
    const everyone = { id: "everyone", name: "everyone", permissions: [] };
    return words(
      await drawWith(
        [],
        <ChannelAccessDialog
          state={
            {
              ...state,
              members: [{ id: TOM, name: "Tom", roleIds: ["keeper"] }],
              roles: [...roles, everyone],
            } as unknown as ServerState
          }
          channel={{ ...general, ...more }}
          meId={TOM}
          bots={[]}
          onManage={() => Promise.resolve()}
          onOpenRoles={nothing}
          onClose={nothing}
        />,
      ),
    );
  };
  const role = (name: string, ...permissions: string[]) => ({
    ...{ id: name.toLowerCase(), name, permissions },
  });
  const admin = role("Admin", "ADMINISTRATOR");
  const moderator = role("Moderator", "MENTION_EVERYONE");
  const keeper = role("Keeper", "MANAGE_ROLES");

  it("names the roles, or says that everyone can, or nobody", async () => {
    const some = await dialog([admin, moderator, keeper]);
    expect(some).toContain("@here");
    expect(some).toContain(
      "Only people with these roles: Admin and Moderator.",
    );
    const all = { ...moderator, id: "everyone" };
    expect(await dialog([admin, all])).toContain("Everyone who can post here.");
    expect(await dialog([keeper])).toContain("Nobody.");
    // Nobody writes in a voice room.
    expect(await dialog([admin], { kind: "VOICE" })).not.toContain("@here");
  });

  it("leads to Roles only whoever may manage them", async () => {
    expect(await dialog([admin, keeper])).toContain("Open Roles");
    expect(await dialog([admin])).not.toContain("Open Roles");
  });
});
