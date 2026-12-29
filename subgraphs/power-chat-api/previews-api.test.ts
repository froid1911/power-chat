import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import {
  buildASTSchema,
  graphql,
  parse,
  subscribe as listen,
  type DocumentNode,
  type GraphQLObjectType,
} from "graphql";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatServerV1 } from "../../document-models/chat-server/index.js";
import { ChatApi } from "../../editors/power-chat/lib/api.js";
import { type ChatEvent, publish } from "./bus.js";
import { PowerChatApiSubgraph } from "./stand-in-api.js";
import {
  NO_PREVIEW,
  pictureKey,
  Previews,
  PREVIEWS_NAMESPACE,
  type PreviewsDB,
  setUpPreviews,
} from "./previews.js";

const ANN = `0x${"a".repeat(36)}0001`;
const BOB = `0x${"b".repeat(36)}0002`;

const { actions, reducer, utils } = ChatServerV1;
const joinedAt = "2026-12-25T10:00:00.000Z";
/** Everyone reads #general; only Ann is on #ops. */
const state = [
  actions.addChannel({ id: "general", name: "general", kind: "TEXT" }),
  actions.addChannel({ id: "ops", name: "ops", kind: "TEXT" }),
  actions.addMember({ id: ANN, name: "Ann", joinedAt }),
  actions.addMember({ id: BOB, name: "Bob", joinedAt }),
  actions.setChannelPrivacy({ channelId: "ops", private: true }),
  actions.setChannelAccess({ channelId: "ops", memberId: ANN, level: "READ" }),
].reduce((doc, action) => reducer(doc, action), utils.createDocument()).state
  .global;

const to = (id: string) =>
  `https://chat.example/d/chat?channel=c&message=${id}`;
const PAGE = "https://site.example/page";
const picture = {
  url: "https://site.example/p.png",
  width: 1200,
  height: 630,
  large: true,
};

/**
 * The API over these messages: their id, where they are, and their text. What
 * is closed is kept as on a Switchboard, in a database of its own.
 */
async function setUp(
  ...list: Array<
    [id: string, place: `${string}/${string}`, content: string, gone?: boolean]
  >
) {
  const messages = new Map(
    list.map(([id, place, content, deleted = false]) => {
      const [serverId, channelId] = place.split("/");
      return [id, { id, serverId, channelId, authorId: ANN, content, deleted }];
    }),
  );
  const db =
    await createTestRelationalDb().createNamespace<PreviewsDB>(
      PREVIEWS_NAMESPACE,
    );
  await setUpPreviews(db);
  /** Whether that database answers. */
  const database = { down: false };
  const previews = new Previews(
    () =>
      database.down ? Promise.reject(new Error("down")) : Promise.resolve(db),
    (link) =>
      Promise.resolve({
        preview: { ...NO_PREVIEW, title: `About ${link}`, picture },
        partial: false,
      }),
  );
  const lookUp = vi.spyOn(previews, "of");
  const bytes = Buffer.from("x");
  const load = vi.fn(() =>
    Promise.resolve({ ...picture, mime: "image/png", bytes }),
  );
  const host = new PowerChatApiSubgraph({} as never);
  for (const [key, value] of Object.entries({
    authorizationService: { config: { policy: "DOCUMENT_PERMISSIONS" } },
    clientsOf: () => ({ read: {} }),
    findMessages: (ids: string[]) =>
      Promise.resolve(ids.flatMap((id) => messages.get(id) ?? [])),
    loadServer: (_read: unknown, id: string) =>
      id === "deleted"
        ? Promise.reject(new Error("This chat was deleted."))
        : Promise.resolve({ state }),
    // "talk" is a conversation of Ann's.
    barred: (id: string, address?: string) =>
      Promise.resolve(id === "talk" && address !== ANN ? "FORBIDDEN" : null),
    previews,
    linkPictures: { of: load },
    picturesPath: "/api/previews",
    // Nobody is banned.
    lockouts: { bannedIn: () => Promise.resolve(undefined) },
    // For the live events and for deleting.
    assertCanUseServer: () => Promise.resolve(),
    glance: () => Promise.resolve({ state }),
    isConversation: (_read: unknown, id: string) =>
      Promise.resolve(id === "talk"),
    requireMember: () => Promise.resolve(state),
    applyToMessage: (_clients: unknown, { id }: { id: string }) => {
      const deleted = { ...messages.get(id)!, deleted: true };
      messages.set(id, deleted);
      return Promise.resolve(deleted);
    },
  })) {
    Object.defineProperty(host, key, { value, configurable: true });
  }
  /** Who sees how many previews on this message. */
  const seen = async (messageId: string) => {
    const count = async (address: string) =>
      (await host.previewsOf([messageId], address, ""))[0]?.previews.length;
    return { ann: await count(ANN), bob: await count(BOB) };
  };
  /** What is kept as closed: the message, and for whom ("" is everyone). */
  const kept = async () =>
    (await db.selectFrom("closed_previews").selectAll().execute())
      .map((row) => `${row.message_id} ${row.user_id}`)
      .sort();
  return { host, lookUp, load, database, seen, kept };
}

const SIGNED_IN: Record<string, string> = { ann: ANN, bob: BOB };
let marks = 0;

/**
 * The API as Switchboard serves it, and the app's own client for it: what
 * the app sends goes through the schema to the resolvers, as someone signed
 * in. `http://ann.test` is Ann, `http://guest.test` nobody.
 */
function serve(host: PowerChatApiSubgraph) {
  const { typeDefs, resolvers } = host as unknown as {
    typeDefs: DocumentNode;
    resolvers: Record<string, Record<string, unknown>>;
  };
  const schema = buildASTSchema(typeDefs);
  for (const [type, fields] of Object.entries(resolvers)) {
    const known = (schema.getType(type) as GraphQLObjectType).getFields();
    for (const [name, resolver] of Object.entries(fields)) {
      Object.assign(
        known[name],
        typeof resolver === "function" ? { resolve: resolver } : resolver,
      );
    }
  }
  const asWhom = (who: string) => {
    const address = SIGNED_IN[who];
    return { user: address ? { address } : undefined, clients: { read: {} } };
  };
  vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
    const { query, variables } = JSON.parse(init.body) as {
      query: string;
      variables: Record<string, unknown>;
    };
    const answer = await graphql({
      schema,
      source: query,
      variableValues: variables,
      contextValue: asWhom(new URL(url).hostname.split(".")[0]),
    });
    return Response.json(answer, { status: answer.data ? 200 : 400 });
  });
  /** The app, as this person. */
  const app = (who: string, viewerId?: string) =>
    new ChatApi(`http://${who}.test/graphql`, viewerId);
  /** Something else that this person asks for. */
  const ask = async (who: string, source: string) =>
    (await graphql({ schema, source, contextValue: asWhom(who) })).data;
  /**
   * What reaches someone from now on: over the stream of server "s", and
   * over the one with what is theirs.
   */
  const hears = async (who: string) => {
    const open = async (source: string, variableValues: object) => {
      const stream = await listen({
        schema,
        document: parse(source),
        variableValues: { ...variableValues },
        contextValue: asWhom(who),
      });
      if (!(Symbol.asyncIterator in stream)) {
        throw new Error(JSON.stringify(stream.errors));
      }
      return stream;
    };
    const fields = "kind serverId channelId messageId";
    const server = await open(
      `subscription($serverId:String!){ powerChatEvents(serverId:$serverId){ ${fields} } }`,
      { serverId: "s" },
    );
    const own = await open(
      `subscription($viewerId:String!){ powerChatMyEvents(viewerId:$viewerId){ ${fields} } }`,
      { viewerId: SIGNED_IN[who] },
    );
    /** Everything up to an event of its own that is sure to come through. */
    const upTo = async (stream: typeof server, last: ChatEvent) => {
      const mark = `mark ${marks++}`;
      publish({ ...last, messageId: mark });
      const got: string[] = [];
      for (;;) {
        const { value } = await stream.next();
        const [event] = Object.values(
          (value as { data: Record<string, ChatEvent> }).data,
        );
        if (event.messageId === mark) return got;
        // Someone else's.
        if (event.messageId?.startsWith("mark ")) continue;
        got.push(`${event.kind} ${event.messageId}`);
      }
    };
    return async () => ({
      server: await upTo(server, {
        kind: "SERVER_UPDATED",
        serverId: "s",
        at: "",
      }),
      own: await upTo(own, {
        kind: "READ",
        serverId: "s",
        only: SIGNED_IN[who],
        at: "",
      }),
    });
  };
  return { schema, app, ask, hears };
}

const holder = globalThis as unknown as Record<symbol, unknown>;
const CACHE = Symbol.for("power-chat.cache");

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  // With it go the counts of who closed how many.
  delete holder[CACHE];
});

describe("a message that was posted a moment ago", () => {
  const key = CACHE;

  it("quotes what it answers as that is now", async () => {
    const message = (id: string, content: string, more: object = {}) => ({
      id,
      serverId: "s",
      channelId: "general",
      authorId: ANN,
      authorName: "Ann",
      authorColor: null,
      content,
      deleted: false,
      reply: null,
      attachments: [],
      reactions: [],
      ...more,
    });
    const reply = { id: "first", content: "a secret", deleted: false };
    const recent = new Map(
      [message("second", "why?", { reply }), message("first", "a secret")].map(
        (m) => [m.id, m],
      ),
    );
    holder[key] = { recent };
    const api = Object.create(
      PowerChatApiSubgraph.prototype,
    ) as PowerChatApiSubgraph;
    const quoted = async () => (await api.findMessage("second"))?.reply;
    expect(await quoted()).toMatchObject({ content: "a secret" });
    recent.set("first", message("first", "edited"));
    expect(await quoted()).toMatchObject({ content: "edited" });
    recent.set("first", message("first", "", { deleted: true }));
    expect(await quoted()).toMatchObject({ content: "", deleted: true });
  });
});

describe("what links lead to", () => {
  it("shows a guest link to the Calendar also when its page can't be opened", async () => {
    const guest = `https://sb.example/api/@froid1911/powerhouse-calendar/call#${"A".repeat(16)}.${"b".repeat(24)}`;
    const { host, lookUp } = await setUp(
      ["guest", "s/general", `join ${guest}`],
      ["other", "s/general", PAGE],
    );
    lookUp.mockImplementation((written) =>
      Promise.resolve(
        new Map(
          [...written.keys()].map((link) => [
            link,
            { found: null, pending: false },
          ]),
        ),
      ),
    );
    const [first, second] = await host.previewsOf(["guest", "other"], BOB, "");
    expect(first.previews).toEqual([
      expect.objectContaining({
        ...{ link: guest, site: "Calendar", title: "Join the call" },
        picture: null,
      }),
    ]);
    expect(second.previews).toEqual([]);
    // Closed, it stays closed.
    await host.closePreview("guest", guest, true, ANN, "");
    expect((await host.previewsOf(["guest"], BOB, ""))[0].previews).toEqual([]);
  });

  it("is told for the messages that the caller may read", async () => {
    const { host, lookUp } = await setUp(
      ["open", "s/general", `see ${PAGE}`],
      ["secret", "s/ops", "https://site.example/secret"],
      ["talk", "talk/general", "https://site.example/talk"],
      ["gone", "s/general", "https://site.example/gone", true],
      ["plain", "s/general", "no link"],
    );
    const ids = ["talk", "plain", "secret", "gone", "open", "missing"];
    const forBob = await host.previewsOf(ids, BOB, "");
    expect(forBob).toEqual([
      { messageId: "plain", pending: false, previews: [] },
      {
        messageId: "open",
        pending: false,
        previews: [
          {
            ...NO_PREVIEW,
            link: PAGE,
            title: `About ${PAGE}`,
            message: null,
            picture: {
              path: `/api/previews/open/${pictureKey(picture.url)}`,
              width: 1200,
              height: 630,
              large: true,
            },
          },
        ],
      },
    ]);
    // What Bob can't read isn't even looked up.
    expect(lookUp.mock.calls).toEqual([
      [new Map([[PAGE, ANN]]), expect.any(Number)],
    ]);
    const forAnn = await host.previewsOf(ids, ANN, "");
    expect(forAnn.map((m) => m.messageId)).toEqual([
      "talk",
      "plain",
      "secret",
      "open",
    ]);
    // Without a sign-in, a claimed address counts for nothing.
    expect(await host.previewsOf(["secret"], undefined, ANN)).toEqual([]);
  });

  it("is the message, for a link to one that the caller may read", async () => {
    const { host, lookUp } = await setUp(
      ["m", "s/general", `${to("secret")} ${to("other")} ${to("talk")}`],
      ["n", "s/general", `${to("gone")} ${to("lost")} ${to("missing")}`],
      ["secret", "s/ops", "for Ann"],
      ["other", "s/general", "for everyone"],
      ["talk", "talk/general", "between two"],
      ["gone", "s/general", "deleted", true],
      ["lost", "deleted/general", "in a deleted chat"],
    );
    const seen = async (address: string) =>
      (await host.previewsOf(["m", "n"], address, "")).map(({ previews }) =>
        previews.map(({ message }) => message?.content),
      );
    expect(await seen(BOB)).toEqual([["for everyone"], []]);
    expect(await seen(ANN)).toEqual([
      ["for Ann", "for everyone", "between two"],
      [],
    ]);
    expect(lookUp).toHaveBeenCalledWith(new Map(), expect.any(Number));
  });

  it("isn't looked up where that is turned off, but messages are shown", async () => {
    vi.stubEnv("POWER_CHAT_LINK_PREVIEWS", "off");
    const { host, lookUp, load } = await setUp(
      ["m", "s/general", `${PAGE} ${to("other")}`],
      ["other", "s/general", "hello"],
    );
    const [{ previews }] = await host.previewsOf(["m"], BOB, "");
    expect(previews.map(({ message }) => message?.content)).toEqual(["hello"]);
    const key = pictureKey(picture.url);
    expect((await host.serveLinkPicture("m", key, BOB, "")).status).toBe(404);
    expect(lookUp).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  });

  it("has pictures for the same readers, and only of links in messages", async () => {
    const { host, load } = await setUp(
      ["open", "s/general", PAGE],
      ["secret", "s/ops", PAGE],
    );
    const key = pictureKey(picture.url);
    const status = async (id: string, of: string, address: string) =>
      (await host.serveLinkPicture(id, of, address, "")).status;
    expect(await status("secret", key, BOB)).toBe(404);
    expect(await status("missing", key, BOB)).toBe(404);
    expect(await status("open", pictureKey(PAGE), BOB)).toBe(404);
    expect(load).not.toHaveBeenCalled();
    expect(await status("secret", key, ANN)).toBe(200);
    const answer = await host.serveLinkPicture("open", key, BOB, "");
    expect(answer.headers.get("content-type")).toBe("image/png");
    expect(answer.headers.get("x-content-type-options")).toBe("nosniff");
    expect(answer.headers.get("content-security-policy")).toContain("sandbox");
    expect(await answer.text()).toBe("x");
    // Nobody gets a copy of their own, which would stay while they are slow.
    const bytes = async () => {
      const { body } = await host.serveLinkPicture("open", key, BOB, "");
      return (await body!.getReader().read()).value;
    };
    expect(await bytes()).toBe(await bytes());
  });
});

describe("a link that a bot wrote", () => {
  it("is looked up for no preview and for no picture", async () => {
    const { host, lookUp, load } = await setUp(["m", "s/general", PAGE]);
    const [message] = await host.findMessages(["m"]);
    const by = (authorId: string) =>
      Object.defineProperty(host, "findMessages", {
        value: () => Promise.resolve([{ ...message, authorId }]),
        configurable: true,
      });
    const picked = async () =>
      (await host.serveLinkPicture("m", pictureKey(picture.url), BOB, ""))
        .status;
    by("bot:1");
    expect((await host.previewsOf(["m"], BOB, ""))[0].previews).toEqual([]);
    expect(await picked()).toBe(404);
    // Not one address was looked at, by either way.
    expect(lookUp.mock.calls.flatMap(([links]) => [...links])).toEqual([]);
    expect(load).not.toHaveBeenCalled();
    by(ANN);
    expect(await picked()).toBe(200);
  });
});

describe("a preview that is closed", () => {
  const other = "https://site.example/other";

  it("is gone for whoever closed it, on all their devices, and comes back", async () => {
    const { host, seen, kept } = await setUp([
      "m",
      "s/general",
      `${PAGE} ${other}`,
    ]);
    const { app, hears } = serve(host);
    const [ann, bob] = [await hears("ann"), await hears("bob")];
    expect(await app("bob").closePreview("m", PAGE, true)).toBe(true);
    // His other devices hear of it, and nobody else does.
    expect(await bob()).toEqual({ server: [], own: ["PREVIEWS m"] });
    expect(await ann()).toEqual({ server: [], own: [] });
    expect(await seen("m")).toEqual({ ann: 2, bob: 1 });
    expect(await kept()).toEqual([`m ${BOB}`]);
    const [{ previews }] = (await app("bob").previews(["m"]))!;
    expect(previews.map(({ link }) => link)).toEqual([other]);
    expect(await app("bob").closePreview("m", PAGE, false)).toBe(true);
    expect(await bob()).toEqual({ server: [], own: ["PREVIEWS m"] });
    expect(await seen("m")).toEqual({ ann: 2, bob: 2 });
    expect(await kept()).toEqual([]);
  });

  it("is gone for everyone once the author closed it, who are told", async () => {
    const { host, lookUp, seen, kept } = await setUp(["m", "s/general", PAGE]);
    const { app, hears } = serve(host);
    const [ann, bob] = [await hears("ann"), await hears("bob")];
    const told = { server: ["PREVIEWS m"], own: [] };
    expect(await app("ann").closePreview("m", PAGE, true)).toBe(true);
    expect(await bob()).toEqual(told);
    expect(await ann()).toEqual(told);
    expect(await seen("m")).toEqual({ ann: 0, bob: 0 });
    expect(await kept()).toEqual(["m "]);
    // Nor is it looked up any more.
    expect(lookUp).toHaveBeenLastCalledWith(new Map(), expect.any(Number));
    // Someone else can't put it back.
    expect(await app("bob").closePreview("m", PAGE, false)).toBe(false);
    expect(await seen("m")).toEqual({ ann: 0, bob: 0 });
    expect(await app("ann").closePreview("m", PAGE, false)).toBe(true);
    expect(await bob()).toEqual(told);
    expect(await seen("m")).toEqual({ ann: 1, bob: 1 });
  });

  it("tells nobody when nothing changed", async () => {
    const { host } = await setUp(["m", "s/general", PAGE]);
    const { app, hears } = serve(host);
    const [ann, bob] = [await hears("ann"), await hears("bob")];
    const nothing = { server: [], own: [] };
    // Not closed, so there is nothing to put back.
    const first = await app("ann").closePreview("m", PAGE, false);
    const second = await app("bob").closePreview("m", PAGE, false);
    expect(await ann()).toEqual(nothing);
    expect(await bob()).toEqual(nothing);
    expect([first, second]).toEqual([false, false]);
    expect(await app("ann").closePreview("m", PAGE, true)).toBe(true);
    await ann();
    await bob();
    // Closed already, as when the answer to the first try was lost.
    expect(await app("ann").closePreview("m", PAGE, true)).toBe(false);
    expect(await ann()).toEqual(nothing);
    expect(await bob()).toEqual(nothing);
  });

  it("was one that the caller could see", async () => {
    const { host, kept } = await setUp(
      ["m", "s/general", PAGE],
      ["secret", "s/ops", PAGE],
      ["gone", "s/general", PAGE, true],
      ["lost", "deleted/general", PAGE],
    );
    const { app } = serve(host);
    const refused = async (id: string, link: string, who: string) =>
      expect(app(who, ANN).closePreview(id, link, true)).rejects.toMatchObject({
        message: "This preview isn't there any more.",
        code: "PREVIEW_NOT_FOUND",
      });
    await refused("secret", PAGE, "bob");
    await refused("gone", PAGE, "ann");
    await refused("missing", PAGE, "ann");
    await refused("m", other, "ann");
    // In a chat that can't be loaded it is as with any that can't be read.
    await refused("lost", PAGE, "ann");
    // Without a sign-in, a claimed address counts for nothing.
    await refused("m", PAGE, "guest");
    expect(await kept()).toEqual([]);
  });

  it("can't be closed and put back without end", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { host, seen } = await setUp(["m", "s/general", PAGE]);
    const { app, hears } = serve(host);
    const bob = await hears("bob");
    // More than anyone does by hand: one a second, for a whole minute.
    for (let i = 0; i < 60; i++) {
      vi.advanceTimersByTime(500);
      await app("ann").closePreview("m", PAGE, i % 2 === 0);
    }
    await bob();
    await expect(
      app("ann").closePreview("m", PAGE, true),
    ).rejects.toMatchObject({
      message:
        "That's a lot of previews in a minute. Try again a little later.",
      code: "TOO_MANY_PREVIEWS",
    });
    // Nothing changed, and nobody was told.
    expect(await seen("m")).toEqual({ ann: 1, bob: 1 });
    expect(await bob()).toEqual({ server: [], own: [] });
    // It is each person's own count, and it runs out.
    expect(await app("bob").closePreview("m", PAGE, true)).toBe(true);
    vi.advanceTimersByTime(31_000);
    expect(await app("ann").closePreview("m", PAGE, true)).toBe(true);
  });

  it("stays closed while it can't be read who closed what", async () => {
    const { host, database } = await setUp(
      ["m", "s/general", `${PAGE} ${other}`],
      ["plain", "s/general", "no link"],
    );
    const { app } = serve(host);
    await app("ann").closePreview("m", PAGE, true);
    database.down = true;
    // None for now, and the app asks again for what is pending.
    expect(await app("bob").previews(["m", "plain"])).toEqual([
      { messageId: "m", pending: true, previews: [] },
      { messageId: "plain", pending: false, previews: [] },
    ]);
    await expect(app("ann").closePreview("m", other, true)).rejects.toThrow();
    database.down = false;
    const [{ pending, previews }] = (await app("bob").previews(["m"]))!;
    expect(pending).toBe(false);
    expect(previews.map(({ link }) => link)).toEqual([other]);
  });

  it("is forgotten with its message", async () => {
    const { host, kept, database } = await setUp(
      ["m", "s/general", PAGE],
      ["n", "s/general", PAGE],
    );
    const { app, ask } = serve(host);
    await app("ann").closePreview("m", PAGE, true);
    await app("bob").closePreview("n", PAGE, true);
    await app("ann").closePreview("n", PAGE, true);
    expect(await kept()).toEqual(["m ", "n ", `n ${BOB}`]);
    const remove = (id: string) =>
      ask(
        "ann",
        `mutation { powerChatDelete(serverId:"s",messageId:"${id}",actorId:"") { id deleted } }`,
      );
    expect(await remove("n")).toEqual({
      powerChatDelete: { id: "n", deleted: true },
    });
    expect(await kept()).toEqual(["m "]);
    // A message is deleted also when that can't be tidied up.
    database.down = true;
    expect(await remove("m")).toEqual({
      powerChatDelete: { id: "m", deleted: true },
    });
  });

  it("is told with the events that the app knows", async () => {
    const { host } = await setUp();
    const { schema } = serve(host);
    // An older app, and this app on an older Switchboard, ask for these.
    const event = schema.getType("PowerChatEvent") as GraphQLObjectType;
    expect(Object.keys(event.getFields())).toEqual([
      "kind",
      "serverId",
      "channelId",
      "messageId",
      "message",
      "user",
      "emoji",
      // New with bots: the app asks for it only where there are bots.
      "botWork",
      // The same of longer work.
      "botTask",
      "botChange",
      "at",
    ]);
  });

  it("can't be closed on a Switchboard from before, which the app is told", async () => {
    const { host } = await setUp(["m", "s/general", PAGE]);
    const { schema, app } = serve(host);
    const mutations = (
      schema.getType("Mutation") as GraphQLObjectType
    ).getFields() as Record<string, unknown>;
    delete mutations.powerChatClosePreview;
    expect(await app("ann").closePreview("m", PAGE, true)).toBeNull();
    // What it does know still works.
    expect((await app("ann").previews(["m"]))![0].previews).toHaveLength(1);
  });
});
