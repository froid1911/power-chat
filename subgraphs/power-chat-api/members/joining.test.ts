import { expect, it, vi } from "vitest";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { CACHE_KEY } from "../core/cache.js";
import { Joining } from "./joining.js";

const holder = globalThis as unknown as Record<symbol, unknown>;

/** A drive whose chat is `chat`; Ann opens it, by whatever name. */
async function open(
  chat: ReturnType<typeof ChatServer.utils.createDocument>,
  name = "Ann",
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
    get: () => Promise.resolve({ header: { name: "Team" }, state: {} }),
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

it.each(["here", " @Everyone ", "x".repeat(65), " "])(
  "has an administrator also when the first one can't be called %j",
  async (name) => {
    const { state } = await open(ChatServer.utils.createDocument(), name);
    expect(state.members).toMatchObject([
      { id: "ann", name: "ann…ann", roleIds: ["admin"] },
    ]);
  },
);

it("leaves every other chat as it is", async () => {
  const chat = ChatServer.reducer(
    ChatServer.utils.createDocument(),
    ChatServer.actions.addChannel({ id: "c", name: "general", kind: "TEXT" }),
  );
  const { execute } = await open(chat);
  expect(execute).not.toHaveBeenCalled();
});
