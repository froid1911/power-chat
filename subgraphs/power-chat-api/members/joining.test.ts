import { describe, expect, it, vi } from "vitest";
import {
  ChatServer,
  ChatServerV1,
} from "../../../document-models/chat-server/index.js";
import { CACHE_KEY } from "../core/cache.js";
import { Joining } from "./joining.js";

const AT = "2026-12-21T10:00:00.000Z";
const holder = globalThis as unknown as Record<symbol, unknown>;

/** A drive called `drive` whose chat is `chat`; Ann opens it, by whatever name. */
async function open(
  chat: ReturnType<typeof ChatServer.utils.createDocument>,
  name = "Ann",
  drive = "Team",
) {
  delete holder[CACHE_KEY];
  const execute = vi.fn((_id: string, _branch: string, actions: never[]) => {
    for (const action of actions) chat = ChatServer.reducer(chat, action);
    return Promise.resolve({ readable: Promise.resolve({}) });
  });
  const joining = new Joining({
    assertCanWrite: () => Promise.resolve({ fetchIdentifier: "drive" }),
    callers: { actor: () => "ann" },
    archive: {
      giveIcon: () => Promise.resolve(),
      archiveDriveId: () => Promise.resolve("archive"),
    },
    names: { nameToJoin: () => Promise.resolve(() => name) },
  } as never);
  const read = {
    resolveIdOrSlug: () => Promise.resolve("drive"),
    get: () => Promise.resolve({ header: { name: drive }, state: {} }),
    find: () => Promise.resolve({ results: [chat] }),
  };
  const id = await joining.ensureServer(
    { clients: { read, write: { execute } } } as never,
    { driveId: "drive", ownerId: "ann", ownerName: "Ann" },
  );
  delete holder[CACHE_KEY];
  expect(id).toBe(chat.header.id);
  return { execute, state: chat.state.global };
}

it("fills a chat whose making was cut short", async () => {
  const { state } = await open(ChatServer.utils.createDocument());
  expect(state.members.map(({ id }) => id)).toEqual(["ann"]);
  expect(state.roles.length).toBeGreaterThan(1);
  expect(state.channels.length).toBeGreaterThan(0);
});

it.each(["here", " @Everyone ", "x".repeat(65), " ", "\u200b"])(
  "has an administrator also when the first one can't be called %j",
  async (name) => {
    const { state } = await open(ChatServer.utils.createDocument(), name);
    expect(state.members).toMatchObject([
      { id: "ann", name: "ann…ann", roleIds: ["admin"] },
    ]);
  },
);

it.each([
  [`${"d".repeat(120)}`, `${"d".repeat(99)}…`],
  // Not through the middle of an emoji.
  [`${"d".repeat(98)}🚀 and more`, `${"d".repeat(98)}…`],
  ["d".repeat(100), "d".repeat(100)],
])("names a new chat after its drive, also %j", async (drive, name) => {
  const chat = ChatServer.utils.createDocument();
  const { state } = await open(chat, "Ann", drive);
  expect(state).toMatchObject({ name, iconEmoji: "⚡" });
  expect(state.description).toBeTruthy();
});

it("leaves every other chat as it is", async () => {
  const chat = ChatServer.reducer(
    ChatServer.utils.createDocument(),
    ChatServer.actions.addChannel({ id: "c", name: "general", kind: "TEXT" }),
  );
  const { execute } = await open(chat);
  expect(execute).not.toHaveBeenCalled();
});

describe("someone who shares a name from before names were unique", () => {
  /** Two called Ada, as version 1 let them be; the second saves a profile. */
  async function save(userName: string, avatarColor: string) {
    delete holder[CACHE_KEY];
    const old = ["one", "two"].reduce(
      (doc, id) =>
        ChatServerV1.reducer(
          doc,
          ChatServerV1.actions.addMember({ id, name: "Ada", joinedAt: AT }),
        ),
      ChatServerV1.utils.createDocument(),
    );
    let chat = ChatServer.utils.createDocument({ global: old.state.global });
    const execute = vi.fn((_id: string, _branch: string, actions: never[]) => {
      for (const action of actions) chat = ChatServer.reducer(chat, action);
      const error = chat.operations.global.at(-1)?.error;
      const actionsDone = [{ kind: error ? "rejected" : "applied" }];
      const job = { result: { actions: actionsDone } };
      return Promise.resolve({ readable: Promise.resolve({ job }) });
    });
    const joining = new Joining({
      access: { assertCanUseServer: () => Promise.resolve() },
      callers: { actor: () => "two", vouched: () => false },
      names: { nameToJoin: () => Promise.resolve(() => userName) },
      servers: {
        loadServer: () =>
          Promise.resolve({ state: chat.state.global, version: 2 }),
        upgradeServer: () => Promise.resolve(),
      },
      talks: { renameInConversations: () => Promise.resolve() },
    } as never);
    await joining
      .join({ clients: { read: {}, write: { execute } } } as never, {
        serverId: "s",
        userId: "two",
        userName,
        avatarColor,
        update: true,
      })
      .finally(() => delete holder[CACHE_KEY]);
    return chat.state.global.members[1];
  }

  it("can change only their color", async () => {
    expect(await save("Ada", "#fff")).toMatchObject({
      name: "Ada",
      avatarColor: "#fff",
    });
  });

  it("can't take another spelling of it", async () => {
    await expect(save("ADA", "#fff")).rejects.toThrow("already taken");
  });
});
