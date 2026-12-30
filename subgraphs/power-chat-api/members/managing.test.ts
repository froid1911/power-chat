import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { afterEach, expect, it, vi } from "vitest";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { subscribe } from "../bus.js";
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

/** Ann, who manages the chat, and Bob. */
async function fixture() {
  delete holder[CACHE_KEY];
  const { actions, reducer, utils } = ChatServer;
  const joinedAt = "2026-12-21T10:00:00.000Z";
  let chat = reducer(
    utils.createDocument(),
    actions.addRole({
      id: "admin",
      name: "Admin",
      color: "#ffffff",
      permissions: ["ADMINISTRATOR"],
      hoist: true,
    }),
  );
  for (const [id, name] of [
    ["ann", "Ann"],
    ["bob", "Bob"],
  ]) {
    chat = reducer(chat, actions.addMember({ id, name, joinedAt }));
  }
  chat = reducer(
    chat,
    actions.assignRole({ memberId: "ann", roleId: "admin" }),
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
  let before = () => Promise.resolve();
  const managing = new Managing({
    tables: { profiles: () => before().then(() => profiles) },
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
  const change = (id: string, input: object) =>
    managing.manage({ clients: { read: {}, write: { execute } } } as never, {
      serverId: "s",
      actorId: "ann",
      actions: JSON.stringify([
        { type: "UPDATE_MEMBER", input: { id, ...input } },
      ]),
    });
  return {
    /** Runs whenever the names of before are about to be written. */
    atProfiles: (work: () => Promise<void>) => void (before = work),
    change,
    renameInConversations,
    nameOf: (id: string) =>
      chat.state.global.members.find((member) => member.id === id)?.name,
    former: async (id: string) =>
      (await formerNames(profiles, "s", chat.state.global.members)).get(id),
  };
}

it("a new name reaches conversations, and the old one is remembered", async () => {
  const { change, former, nameOf, renameInConversations } = await fixture();
  await change("ann", { avatarColor: "#ffffff" });
  expect(renameInConversations).not.toHaveBeenCalled();
  await change("ann", { name: "Anna" });
  expect(nameOf("ann")).toBe("Anna");
  expect(renameInConversations).toHaveBeenCalledTimes(1);
  expect(renameInConversations).toHaveBeenCalledWith(
    expect.anything(),
    "s",
    "ann",
  );
  expect(await former("ann")).toEqual(["Ann"]);
});

it("the old name is remembered before open apps are told", async () => {
  const { atProfiles, change } = await fixture();
  const events = subscribe("s", "ann");
  let isTold = false;
  void events.next().then(() => (isTold = true));
  const toldBefore: boolean[] = [];
  atProfiles(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    toldBefore.push(isTold);
  });
  await change("ann", { name: "Anna" });
  await new Promise((resolve) => setTimeout(resolve, 5));
  await events.return?.();
  expect(toldBefore).toEqual([false]);
  expect(isTold).toBe(true);
});

it("a rename holds although the old name can't be remembered", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const { atProfiles, change, nameOf, renameInConversations } = await fixture();
  atProfiles(() => Promise.reject(new Error("no database")));
  await change("ann", { name: "Anna" });
  warn.mockRestore();
  expect(nameOf("ann")).toBe("Anna");
  expect(renameInConversations).toHaveBeenCalledTimes(1);
});

it("a name given by someone else stays in this chat", async () => {
  const { change, former, nameOf, renameInConversations } = await fixture();
  await change("bob", { name: "Carol" });
  expect(nameOf("bob")).toBe("Carol");
  expect(await former("bob")).toEqual(["Bob"]);
  expect(renameInConversations).not.toHaveBeenCalled();
});
