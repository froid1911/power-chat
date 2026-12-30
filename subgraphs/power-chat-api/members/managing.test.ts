import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { afterEach, expect, it, vi } from "vitest";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { CACHE_KEY } from "../core/cache.js";
import {
  formerNames,
  PROFILES_NAMESPACE,
  type ProfilesDB,
  setUpProfiles,
} from "../profile-store.js";
import { Managing } from "./managing.js";

const holder = globalThis as unknown as Record<symbol, unknown>;
afterEach(() => void delete holder[CACHE_KEY]);

it("a new name reaches conversations, and the old one is remembered", async () => {
  delete holder[CACHE_KEY];
  const { actions, reducer, utils } = ChatServer;
  let chat = reducer(
    utils.createDocument(),
    actions.addMember({
      id: "ann",
      name: "Ann",
      joinedAt: "2026-12-21T10:00:00.000Z",
    }),
  );
  const execute = vi.fn((_id: string, _branch: string, list: never[]) => {
    for (const action of list) chat = reducer(chat, action);
    return Promise.resolve({ readable: Promise.resolve({ job: {} }) });
  });
  const profiles =
    await createTestRelationalDb().createNamespace<ProfilesDB>(
      PROFILES_NAMESPACE,
    );
  await setUpProfiles(profiles);
  const renameInConversations = vi.fn(() => Promise.resolve());
  const managing = new Managing({
    tables: { profiles: () => Promise.resolve(profiles) },
    callers: {
      actor: () => "ann",
      checksIdentity: () => true,
      vouched: () => true,
    },
    servers: {
      loadServer: () => Promise.resolve({ version: 99, document: chat }),
    },
    grants: {
      noteChange: () => Promise.resolve(),
      followChange: () => Promise.resolve(),
    },
    access: {
      assertCanUseServer: () => Promise.resolve(),
      assertVouchedFor: () => undefined,
      requireMember: () => Promise.resolve(chat.state.global),
    },
    names: { book: { known: () => Promise.resolve(new Map()) } },
    voice: { checkVoice: () => Promise.resolve() },
    talks: () => ({ renameInConversations }),
  } as never);
  const change = (input: object) =>
    managing.manage({ clients: { read: {}, write: { execute } } } as never, {
      serverId: "s",
      actorId: "ann",
      actions: JSON.stringify([
        { type: "UPDATE_MEMBER", input: { id: "ann", ...input } },
      ]),
    });
  const former = async () =>
    (await formerNames(profiles, "s", chat.state.global.members)).get("ann");

  await change({ avatarColor: "#ffffff" });
  expect(renameInConversations).not.toHaveBeenCalled();
  await change({ name: "Anna" });
  expect(chat.state.global.members[0].name).toBe("Anna");
  expect(renameInConversations).toHaveBeenCalledTimes(1);
  expect(renameInConversations).toHaveBeenCalledWith(
    expect.anything(),
    "s",
    "ann",
  );
  expect(await former()).toEqual(["Ann"]);
});
