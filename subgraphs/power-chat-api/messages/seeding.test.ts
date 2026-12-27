import { expect, it } from "vitest";
import { ChatServer } from "../../../document-models/chat-server/index.js";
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
