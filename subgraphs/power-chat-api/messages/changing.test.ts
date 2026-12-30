import { expect, it, vi } from "vitest";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { MessageChanges, type MessageChangesDeps } from "./changing.js";

const { actions, reducer, utils } = ChatServer;
const joinedAt = "2026-12-25T10:00:00.000Z";
const role = (id: "MANAGE_MESSAGES" | "ADMINISTRATOR") =>
  actions.addRole({
    id,
    name: id,
    color: "#fff",
    permissions: [id],
    hoist: false,
  });
/** Mia and Max manage messages, Ada everything. Of them, only Max is on #ops. */
const { state } = [
  role("MANAGE_MESSAGES"),
  role("ADMINISTRATOR"),
  ...["mia", "max", "ada", "bob"].map((id) =>
    actions.addMember({ id, name: id, joinedAt }),
  ),
  actions.assignRole({ memberId: "mia", roleId: "MANAGE_MESSAGES" }),
  actions.assignRole({ memberId: "max", roleId: "MANAGE_MESSAGES" }),
  actions.assignRole({ memberId: "ada", roleId: "ADMINISTRATOR" }),
  actions.addChannel({ id: "general", name: "general", kind: "TEXT" }),
  actions.addChannel({ id: "ops", name: "ops", kind: "TEXT" }),
  actions.setChannelPrivacy({ channelId: "ops", private: true }),
  actions.setChannelAccess({
    channelId: "ops",
    memberId: "max",
    level: "READ",
  }),
].reduce((doc, action) => reducer(doc, action), utils.createDocument());

/** Whether someone may delete what `authorId` wrote in a channel. */
async function deletes(actor: string, channelId: string, authorId = "bob") {
  const applyToMessage = vi.fn(() => Promise.resolve({}));
  const changing = new MessageChanges({
    callers: { actor: () => actor },
    access: {
      assertCanUseServer: () => Promise.resolve(),
      requireMember: () => Promise.resolve(state.global),
    },
    finding: {
      findMessageIn: () => Promise.resolve({ id: "m", channelId, authorId }),
    },
    messages: { applyToMessage },
    links: { forgetPreviewsOf: () => Promise.resolve() },
    pinning: { pins: { remove: () => Promise.resolve() } },
    bots: () => ({ messageGone: () => Promise.resolve() }),
  } as unknown as MessageChangesDeps);
  const refusal = await changing
    .remove({ clients: {} } as never, {
      serverId: "s",
      messageId: "m",
      actorId: actor,
    })
    .then(
      () => null,
      (error: Error) => error,
    );
  if (refusal) expect(refusal.message).toContain("delete this message");
  expect(applyToMessage).toHaveBeenCalledTimes(refusal ? 0 : 1);
  return !refusal;
}

it("lets who manages messages delete others' only in channels they see", async () => {
  expect(await deletes("mia", "general")).toBe(true);
  expect(await deletes("mia", "ops")).toBe(false);
  expect(await deletes("max", "ops")).toBe(true);
  expect(await deletes("ada", "ops")).toBe(true);
  expect(await deletes("bob", "general", "mia")).toBe(false);
});

it("lets people delete their own as before", async () => {
  expect(await deletes("bob", "general")).toBe(true);
  expect(await deletes("bob", "ops")).toBe(false);
  expect(await deletes("mia", "ops", "mia")).toBe(true);
});
