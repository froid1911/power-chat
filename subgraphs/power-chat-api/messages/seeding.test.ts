import { expect, it, vi } from "vitest";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { serverTemplate } from "../template.js";
import { permissionsOf } from "../permissions.js";
import { CAST, generateMessages } from "../seed-content.js";
import { Seeding, type SeedingDeps } from "./seeding.js";

it("writes no example messages on the word of someone who isn't signed in", async () => {
  const empty = ChatServer.utils.createDocument().state.global;
  const role = { id: "boss", permissions: ["ADMINISTRATOR"] };
  const state = {
    ...empty,
    roles: [role],
    members: [{ id: "ann", name: "Ann", roleIds: ["boss"] }],
  };
  const seeding = new Seeding({
    callers: { actor: () => "ann" },
    servers: { loadServer: () => Promise.resolve({ state }) },
    access: {
      assertCanUseServer: () => Promise.resolve(),
      assertVouchedFor: () => {
        throw new Error("Sign in with Renown to manage this chat.");
      },
    },
  } as unknown as SeedingDeps);
  await expect(
    seeding.seed({ clients: {} } as Parameters<Seeding["seed"]>[0], {
      serverId: "team",
      count: 1,
      actorId: "ann",
    }),
  ).rejects.toThrow("Sign in with Renown");
});

it("gives the made-up members no more rights than anybody has", async () => {
  type Action = Parameters<typeof ChatServer.reducer>[1];
  const apply = (
    doc: ReturnType<typeof ChatServer.utils.createDocument>,
    list: Action[],
  ) => list.reduce((d, action) => ChatServer.reducer(d, action), doc);
  let chat = apply(
    ChatServer.utils.createDocument(),
    serverTemplate("Team", { id: "ann", name: "Ann" }) as Action[],
  );
  const execute = vi.fn((_id: string, _branch: string, list: Action[]) => {
    chat = apply(chat, list);
    return Promise.resolve({ readable: Promise.resolve() });
  });
  await new Seeding({} as SeedingDeps).ensureCast(
    { write: { execute } } as unknown as Parameters<Seeding["ensureCast"]>[0],
    "team",
    chat.state.global,
  );
  const state = chat.state.global;
  const everyone = state.roles.find((role) => role.id === "everyone");
  for (const { id } of CAST) {
    expect(state.members.some((member) => member.id === id)).toBe(true);
    expect([...permissionsOf(state, id)]).toEqual(everyone?.permissions);
  }
});

it("takes a channel for what it is called, also if that is `constructor`", async () => {
  expect(generateMessages("constructor", 3, 0, () => "id")).toHaveLength(3);
  const state = {
    ...ChatServer.utils.createDocument().state.global,
    roles: [{ id: "boss", permissions: ["ADMINISTRATOR"] }],
    members: [
      { id: "ann", name: "Ann", roleIds: ["boss"] },
      ...CAST.map(({ id }) => ({ id, name: id, roleIds: [] })),
    ],
    channels: ["general", "constructor"].map((name) => ({
      ...{ id: name, name, kind: "TEXT" },
    })),
  };
  const seeding = new Seeding({
    callers: { actor: () => "ann" },
    servers: { loadServer: () => Promise.resolve({ state }) },
    access: {
      assertCanUseServer: () => Promise.resolve(),
      assertVouchedFor: () => undefined,
    },
  } as unknown as SeedingDeps);
  const seeded = await seeding.seed(
    { clients: {} } as Parameters<Seeding["seed"]>[0],
    { serverId: "team", count: 0, actorId: "ann" },
  );
  expect(seeded.written).toBe(0);
});
