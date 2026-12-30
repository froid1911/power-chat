import { describe, expect, it, vi } from "vitest";
import type { BotFace, ChatApi } from "./api.js";
import {
  askDirectory,
  type Directory,
  type KnownBot,
  onlyFor,
  type Seeing,
  serviceHint,
  servicesIn,
  suggestServices,
} from "./bot-directory.js";
import { peopleAmong } from "./bots.js";
import type { OutgoingHere, OutgoingWebhook } from "./services-api.js";

const face: BotFace = {
  id: "bot:1",
  name: "Ada Lovelace",
  color: null,
  picture: null,
  purpose: "Answers questions",
  examples: [],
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
const here = (more: Partial<OutgoingHere> = {}): OutgoingHere => ({
  id: "o1",
  name: "The fleet",
  color: null,
  picture: null,
  word: "fleet",
  host: "fleet.example.com",
  who: "EVERYONE",
  mayUse: true,
  ownerName: "Ana",
  ...more,
});
const inSettings = (more: Partial<OutgoingWebhook> = {}) =>
  ({
    ...here(),
    channelIds: ["general", "plans"],
    standing: "ON",
    isMine: false,
    madeBy: "0x2",
    madeByName: "Ana",
    ...more,
  }) as OutgoingWebhook;

const member: Seeing = {
  channelIds: ["general"],
  isAdmin: false,
  hasAi: true,
  hasServices: true,
};
const admin: Seeing = {
  ...member,
  channelIds: ["general", "plans"],
  isAdmin: true,
};

/** A Switchboard with one bot of each kind, but for what a test changes. */
function server({
  listening = { general: [here()] },
  all = [inSettings()],
  ...more
}: {
  listening?: Record<string, OutgoingHere[]>;
  all?: OutgoingWebhook[];
  botFaces?: () => Promise<BotFace[]>;
  webhookFaces?: () => Promise<unknown[]>;
} = {}) {
  const services = {
    // As an older Switchboard, which can't tell all at once.
    directory: vi.fn((): Promise<Directory | null> => Promise.resolve(null)),
    hereIn: vi.fn((_serverId: string, channelIds: string[]) =>
      Promise.resolve(
        new Map(channelIds.map((id) => [id, listening[id] ?? []])),
      ),
    ),
    settings: vi.fn(() => Promise.resolve({ webhooks: all })),
  };
  const api = {
    viewerId: "0x9",
    botFaces: () => Promise.resolve([face]),
    webhookFaces: () => Promise.resolve([{ id: "webhook:o1" }]),
    services,
    ...more,
  } as unknown as ChatApi;
  return { api, services };
}
const ask = async (api: ChatApi, seeing: Seeing, before?: KnownBot[]) =>
  (await askDirectory(api, "s", seeing, before)).bots;

describe("which bots are here", () => {
  it("has both kinds, with the same said about each", async () => {
    const bots = await ask(server().api, member);
    expect(bots).toEqual([
      { ...face, kind: "AI", handle: "AdaLovelace" },
      {
        kind: "SERVICE",
        id: "webhook:o1",
        name: "The fleet",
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
      },
    ]);
  });

  it("asks only about channels that the reader can see", async () => {
    const { api, services } = server({
      listening: { plans: [here()] },
    });
    const bots = await ask(api, member);
    expect(services.hereIn).toHaveBeenCalledWith("s", ["general"]);
    // One that listens only elsewhere isn't there for them: no name, no host.
    expect(bots.map(({ id }) => id)).toEqual(["bot:1"]);
    expect(services.settings).not.toHaveBeenCalled();
  });

  it("puts one together that listens in several channels", async () => {
    const { api } = server({
      listening: { general: [here({ mayUse: false })], plans: [here()] },
    });
    const [, fleet] = await ask(api, {
      ...member,
      channelIds: ["general", "plans"],
    });
    expect(fleet).toMatchObject({
      channelIds: ["general", "plans"],
      mayAsk: true,
    });
  });

  it("tells administrators of one that is asleep, and whose it is", async () => {
    const { api } = server({
      listening: {},
      all: [inSettings({ standing: "PAUSED", purpose: "Runs agents" })],
    });
    const [, fleet] = await ask(api, admin);
    expect(fleet).toMatchObject({
      awake: false,
      awayWhy: "It is paused.",
      owner: "0x2",
      ownerName: "Ana",
      purpose: "Runs agents",
      channelIds: ["general", "plans"],
    });
  });

  it("names both reasons why nobody runs one any more", async () => {
    const all = [inSettings({ standing: "MAKER_GONE" })];
    const [, fleet] = await ask(server({ listening: {}, all }).api, admin);
    expect(fleet.awayWhy).toContain("or can't open this chat any more");
  });

  it("lets an administrator ask only where the server says so", async () => {
    const all = [inSettings({ who: "OWNER" })];
    const listening = { general: [here({ who: "OWNER", mayUse: false })] };
    const [, fleet] = await ask(server({ listening, all }).api, admin);
    expect(fleet.mayAsk).toBe(false);
  });

  it("asks an older server for nothing that it doesn't have", async () => {
    const { api, services } = server();
    const none = { ...admin, hasAi: false, hasServices: false };
    expect(await ask(api, none)).toEqual([]);
    expect(await ask(api, { ...admin, hasServices: false })).toHaveLength(1);
    expect(services.hereIn).not.toHaveBeenCalled();
  });

  it("asks about no channel where nothing ever wrote through a webhook", async () => {
    const { api, services } = server({
      webhookFaces: () => Promise.resolve([]),
    });
    expect(await ask(api, admin)).toHaveLength(1);
    expect(services.hereIn).not.toHaveBeenCalled();
    expect(services.settings).not.toHaveBeenCalled();
  });

  it("keeps the kind that it couldn't ask for, and fails without either", async () => {
    const before = await ask(server().api, member);
    const away = () => Promise.reject(new Error("away"));
    expect(await ask(server({ botFaces: away }).api, member, before)).toEqual(
      before,
    );
    expect(
      await ask(server({ webhookFaces: away }).api, member, before),
    ).toEqual(before);
    await expect(
      ask(server({ botFaces: away, webhookFaces: away }).api, member, before),
    ).rejects.toThrow("away");
  });

  it("says which kind it couldn't read, or not all of", async () => {
    const away = () => Promise.reject(new Error("away"));
    const unread = async (api: ChatApi, seeing = member) =>
      (await askDirectory(api, "s", seeing)).unread;
    expect(await unread(server().api)).toEqual([]);
    expect(await unread(server({ botFaces: away }).api)).toEqual(["AI"]);
    expect(await unread(server({ webhookFaces: away }).api)).toEqual([
      "SERVICE",
    ]);
    // Those that are paused are missing for an administrator.
    const { api, services } = server();
    services.settings.mockRejectedValue(new Error("away"));
    expect(await unread(api, admin)).toEqual(["SERVICE"]);
    expect(await ask(api, admin)).toHaveLength(2);
  });
});

describe("a server that tells all bots at once", () => {
  const setUp = async (more: Partial<Directory> = {}) => {
    const before = await ask(server().api, member);
    const botFaces = vi.fn(() => Promise.resolve([face]));
    const webhookFaces = vi.fn(() => Promise.resolve([]));
    const { api, services } = server({ botFaces, webhookFaces });
    const told = { bots: before, unread: [], ...more };
    services.directory.mockResolvedValue(told);
    const older = [
      ...[botFaces, webhookFaces, services.hereIn, services.settings],
    ];
    return { api, services, before, older };
  };

  it("is asked that alone, and once", async () => {
    const { api, services, before, older } = await setUp();
    expect(await askDirectory(api, "s", admin)).toEqual({
      bots: before,
      unread: [],
    });
    expect(services.directory).toHaveBeenCalledTimes(1);
    for (const call of older) expect(call).not.toHaveBeenCalled();
  });

  it("keeps what was known of a kind that it couldn't read", async () => {
    const { api, before } = await setUp({ bots: [], unread: ["SERVICE"] });
    expect(await askDirectory(api, "s", member, before)).toEqual({
      bots: [before[1]],
      unread: ["SERVICE"],
    });
  });

  it("isn't asked the old way when it fails", async () => {
    const { api, services, older } = await setUp();
    services.directory.mockRejectedValue(new Error("away"));
    await expect(askDirectory(api, "s", admin)).rejects.toThrow("away");
    for (const call of older) expect(call).not.toHaveBeenCalled();
  });
});

describe("what it says to whoever writes", () => {
  const bots = async (more: Partial<OutgoingHere> = {}) =>
    ask(server({ listening: { general: [here(more)] } }).api, member);
  const hint = async (
    text: string,
    replyTo: Parameters<typeof serviceHint>[1] = null,
    known?: KnownBot[],
    channelId = "general",
    quoted?: Parameters<typeof serviceHint>[5],
  ) =>
    serviceHint(
      text,
      replyTo,
      known ?? (await bots()),
      channelId,
      "0x9",
      quoted,
    )?.text ?? null;
  const said = (more: object = {}) => ({
    id: "m1",
    authorId: "0x1",
    authorName: "Tom",
    authorColor: null,
    content: "Good morning",
    replyToId: null,
    reply: null,
    reactions: [],
    ...more,
  });
  const GOES = "This goes to fleet.example.com, which Ana runs.";

  it("says where a message goes that begins with its word", async () => {
    expect(await hint("@fleet fix it")).toBe(GOES);
    expect(await hint("@Fleet")).toBe(GOES);
    expect(await hint("@fleets fix it")).toBeNull();
    expect(await hint("Good morning")).toBeNull();
    // An AI's bot is nobody's service.
    expect(await hint("@AdaLovelace hello")).toBeNull();
  });

  it("says so of what goes on without the word, too", async () => {
    const alone = said({ authorId: "webhook:o1", content: "Done." });
    const answer = { ...alone, replyToId: "m0" };
    expect(await hint("thanks", answer)).toBe(GOES);
    // What it wrote by itself is in no talk.
    expect(await hint("why?", alone)).toBeNull();
    expect(await hint("@fleet why?", alone)).toBe(GOES);
    // The note that something didn't arrive is no answer of the service.
    expect(await hint("oh", { ...answer, id: "out-1" })).toBeNull();
    // Nor is what others sent to its address: a reply to that is no order.
    expect(await hint("oh", { ...answer, id: "wh-bot-1" })).toBeNull();
    const taken = [{ userIds: ["webhook:o1"] }];
    const first = said({ content: "@fleet fix it", reactions: taken });
    expect(await hint("and this", first)).toContain(GOES);
    // The server passes it on before the service took the first one, too.
    expect(await hint("and this", { ...first, reactions: [] })).toContain(GOES);
    // The word alone was no order, so nothing goes on with it.
    for (const content of ["@fleet", "@fleet \n"])
      expect(await hint("and this", said({ content }))).toBeNull();
    // Only what a person writes is an order.
    for (const authorId of ["bot:1", "webhook:o2"])
      expect(
        await hint("and this", { ...first, authorId, reactions: [] }),
      ).toBeNull();
    // In the middle of a talk only the service's own words go on with it.
    const within = { reply: { id: "m0", authorId: "webhook:o1" } };
    expect(await hint("and this", { ...first, ...within })).toBeNull();
  });

  it("says so of a talk that began under what is no answer of the service", async () => {
    const under = (id: string) =>
      said({
        content: "@fleet try again",
        replyToId: id,
        reply: { id, authorId: "webhook:o1" },
      });
    // The note that something didn't arrive, and what others sent to its address.
    for (const id of ["out-1", "wh-bot-1"])
      expect(await hint("and this", under(id))).toContain(GOES);
    // What it wrote by itself, but not what it answered.
    const to = (replyToId: string | null) =>
      hint("and this", under("m0"), undefined, "general", { replyToId });
    expect(await to(null)).toContain(GOES);
    expect(await to("m00")).toBeNull();
  });

  it("says that the message somebody replies to goes along", async () => {
    expect(await hint("@fleet do that", said())).toBe(
      `${GOES} So does the message you reply to.`,
    );
  });

  it("marks only what leaves the chat", async () => {
    const all = await bots();
    const of = (text: string) => serviceHint(text, null, all, "general", "0x9");
    expect(of("@fleet fix it")?.leaves).toBe(true);
    expect(of("please @fleet, fix it")?.leaves).toBe(false);
  });

  it("says why nothing goes there", async () => {
    expect(await hint("please @fleet, fix it")).toBe(
      "The fleet only gets messages that begin with @fleet.",
    );
    // The server takes the word only with a space or nothing after it.
    for (const text of ["@fleet, fix it", " @Fleet: fix it", "@fleet?"])
      expect(await hint(text)).toBe(
        "The fleet only gets this with a space after @fleet.",
      );
    expect(await hint("@fleet-x, ask @fleet")).toBe(
      "The fleet only gets messages that begin with @fleet.",
    );
    expect(await hint("@fleet x", null, undefined, "plans")).toBe(
      "The fleet doesn't listen in this channel.",
    );
    const closed = await bots({ who: "OWNER", mayUse: false });
    expect(await hint("@fleet fix it", null, closed)).toBe(
      "Only Ana may ask The fleet.",
    );
  });

  it("names whoever may ask it", async () => {
    const [, fleet] = await bots({ who: "CHOSEN", mayUse: false });
    if (fleet.kind !== "SERVICE") throw new Error("no service");
    expect(onlyFor(fleet)).toBe(
      "Only Ana and people they chose may ask The fleet.",
    );
  });

  it("offers those that one may ask, by word or name", async () => {
    const listening = {
      general: [
        here(),
        here({ id: "o2", word: "ops", name: "Night shift" }),
        here({ id: "o3", word: "flags", name: "Flags", mayUse: false }),
      ],
    };
    const services = servicesIn(
      await ask(server({ listening }).api, member),
      "general",
    );
    const ids = (query: string) =>
      suggestServices(services, query).map(({ id }) => id);
    expect(ids("")).toEqual(["webhook:o1", "webhook:o2"]);
    expect(ids("FL")).toEqual(["webhook:o1"]);
    expect(ids("night")).toEqual(["webhook:o2"]);
  });
});

it("leaves people", () => {
  expect(peopleAmong([{ id: "0x1" }, { id: "bot:1" }])).toEqual([
    { id: "0x1" },
  ]);
});
