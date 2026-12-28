import type { Context } from "@powerhousedao/reactor-api";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { compileSubgraph, createSubgraphEntryBuilders } from "document-model";
import type { GraphQLResolveInfo } from "graphql";
import { expect, it } from "vitest";
import { ChatServer } from "../../document-models/chat-server/index.js";
import { PowerChatApiSubgraph } from "./stand-in-api.js";
import { subscribe } from "./bus.js";

const [owner, admin, reader, other] = ["a", "b", "c", "d"].map(
  (c) => "0x" + c.repeat(40),
);
const png = "data:image/png;base64,iVBORw0KGgo=";
const jpeg = "data:image/jpeg;base64,/9j/";
const serverId = "team";

const compiled = compileSubgraph<
  PowerChatApiSubgraph,
  Context,
  GraphQLResolveInfo
>({
  name: "power-chat-api",
  entries: PowerChatApiSubgraph.getSchema(createSubgraphEntryBuilders()),
});
function setup() {
  const { actions, reducer, utils } = ChatServer;
  let document = utils.createDocument();
  const apply = (action: Parameters<typeof reducer>[1]) => {
    document = reducer(document, action);
    expect(document.operations.global.at(-1)?.error).toBeUndefined();
  };
  apply(
    actions.addRole({
      id: "managers",
      name: "Managers",
      permissions: ["MANAGE_CHANNELS"],
      color: "#fff",
      hoist: true,
    }),
  );
  for (const [i, id] of [owner, admin, reader, other].entries())
    apply(
      actions.addMember({
        id,
        name: "Person" + i,
        joinedAt: "2026-12-22T10:00:00.000Z",
      }),
    );
  apply(actions.assignRole({ memberId: owner, roleId: "managers" }));
  apply(actions.addChannel({ id: "general", name: "general", kind: "TEXT" }));
  apply(actions.addChannel({ id: "ops", name: "Ops", kind: "VOICE" }));
  apply(actions.setChannelPrivacy({ channelId: "ops", private: true }));
  apply(
    actions.setChannelAccess({
      channelId: "ops",
      memberId: admin,
      level: "ADMIN",
    }),
  );
  apply(
    actions.setChannelAccess({
      channelId: "ops",
      memberId: reader,
      level: "READ",
    }),
  );
  const banned = new Set<string>();
  const api = Object.create(
    PowerChatApiSubgraph.prototype,
  ) as PowerChatApiSubgraph;
  const loadServer = async (): Promise<unknown> => ({
    document,
    state: document.state.global,
    version: 2,
  });
  for (const [key, value] of Object.entries({
    relationalDb: createTestRelationalDb(),
    authorizationService: { config: { policy: "DOCUMENT_PERMISSIONS" } },
    door: { rules: async () => ({ banned, guests: true }) },
    loadServer,
    glance: loadServer,
    barred: async (): Promise<null> => null,
    serverDriveId: async (): Promise<undefined> => undefined,
    isConversation: async (): Promise<boolean> => false,
    assertCanRead: async () => {},
    noteChange: async () => {},
    followChange: async () => {},
    checkVoice: async () => {},
  }))
    Object.defineProperty(api, key, { value });
  const as = (address?: string) =>
    ({
      user: address ? { address } : undefined,
      clients: {
        read: {},
        write: {
          execute: async (
            _id: string,
            _branch: string,
            list: Parameters<typeof reducer>[1][],
          ) => {
            const outcomes = list.map((a) => {
              apply(a);
              return { kind: "applied" };
            });
            return {
              readable: Promise.resolve({
                job: { result: { actions: outcomes } },
              }),
            };
          },
        },
      },
    }) as unknown as Context;
  const call = (
    name: string,
    address: string | undefined,
    args: Record<string, unknown>,
  ) => {
    const binding = [...compiled.bindings.values()].find(
      (b) => b.fieldName === name,
    );
    if (!binding || (binding.kind !== "query" && binding.kind !== "mutation"))
      throw new Error(name);
    return binding.resolve({
      parent: undefined,
      args,
      request: as(address),
      info: {} as GraphQLResolveInfo,
      subgraph: api,
    });
  };
  const set = (actor: string, channelId: string, picture: string | null) =>
    call("powerChatSetChannelPicture", actor, {
      serverId,
      actorId: owner,
      channelId,
      picture,
    });
  const read = (viewer?: string) =>
    call("powerChatChannelPictures", viewer, { serverId, viewerId: owner });
  return { api, set, read, banned, as, apply };
}

it("checks the signed caller for changes, reads and private events", async () => {
  const { api, set, read, banned } = setup();
  await set(owner, "general", png);
  const events = subscribe(serverId, reader);
  try {
    await set(admin, "ops", jpeg);
    const { value } = await events.next();
    expect(value).toMatchObject({ kind: "CHANNEL_PICTURE", channelId: "ops" });
    expect(await api.eventFilter(serverId, other)(value)).toBeNull();
    expect(await api.eventFilter(serverId, reader)(value)).toEqual(value);
  } finally {
    await events.return?.();
  }
  expect(await read(reader)).toHaveLength(2);
  for (const viewer of [other, undefined])
    expect(await read(viewer)).toEqual([
      { channelId: "general", picture: png },
    ]);
  await expect(set(admin, "general", jpeg)).rejects.toThrow();
  await expect(set(reader, "ops", null)).rejects.toThrow();
  await expect(set(other, "ops", png)).rejects.toThrow();
  banned.add(owner);
  await expect(set(owner, "general", null)).rejects.toMatchObject({
    extensions: { code: "BANNED" },
  });
  await expect(read(owner)).rejects.toMatchObject({
    extensions: { code: "BANNED" },
  });
});

it("checks the file signature and size, replaces and removes a picture", async () => {
  const { set, read } = setup();
  const large = Buffer.alloc(49 * 1024);
  large.write("89504e470d0a1a0a", "hex");
  for (const bad of [
    "data:image/svg+xml;base64,AAAA",
    png.replace("png", "jpeg"),
    "data:image/png;base64," + large.toString("base64"),
  ]) {
    await expect(set(owner, "general", bad)).rejects.toMatchObject({
      extensions: { code: "INVALID_PICTURE" },
    });
  }
  await set(owner, "general", png);
  await set(owner, "general", jpeg);
  expect(await read(other)).toEqual([{ channelId: "general", picture: jpeg }]);
  await set(owner, "general", null);
  expect(await read(other)).toEqual([]);
});

it("never serves a deleted channel's picture, even when its id is reused", async () => {
  const { api, set, read, as, apply } = setup();
  await set(owner, "ops", png);
  await api.manage(as(owner), {
    serverId,
    actorId: owner,
    actions: JSON.stringify([{ type: "REMOVE_CHANNEL", input: { id: "ops" } }]),
  });
  expect(await read(owner)).toEqual([]);
  await expect(set(owner, "ops", jpeg)).rejects.toThrow();
  apply(
    ChatServer.actions.addChannel({ id: "ops", name: "open", kind: "TEXT" }),
  );
  expect(await read(other)).toEqual([]);
});
