import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatServerV1 } from "../../document-models/chat-server/index.js";
import { PowerChatApiSubgraph } from "./index.js";
import { NO_PREVIEW, pictureKey } from "./previews.js";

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

/** The API over these messages: their id, where they are, and their text. */
function setUp(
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
  const lookUp = vi.fn((written: ReadonlyMap<string, string>) =>
    Promise.resolve(
      new Map(
        [...written.keys()].map((link) => [
          link,
          {
            found: { ...NO_PREVIEW, title: `About ${link}`, picture },
            pending: false,
          },
        ]),
      ),
    ),
  );
  const bytes = Buffer.from("x");
  const load = vi.fn(() =>
    Promise.resolve({ ...picture, mime: "image/png", bytes }),
  );
  const host = Object.create(
    PowerChatApiSubgraph.prototype,
  ) as PowerChatApiSubgraph;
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
    previews: { of: lookUp },
    linkPictures: { of: load },
    picturesPath: "/api/previews",
  })) {
    Object.defineProperty(host, key, { value, configurable: true });
  }
  return { host, lookUp, load };
}

afterEach(() => vi.unstubAllEnvs());

describe("a message that was posted a moment ago", () => {
  const holder = globalThis as unknown as Record<symbol, unknown>;
  const key = Symbol.for("power-chat.cache");
  afterEach(() => delete holder[key]);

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
  it("is told for the messages that the caller may read", async () => {
    const { host, lookUp } = setUp(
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
    const { host, lookUp } = setUp(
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
    const { host, lookUp, load } = setUp(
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
    const { host, load } = setUp(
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
