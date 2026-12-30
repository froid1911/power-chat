import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { expect, it } from "vitest";
import {
  blocksOf,
  CONVERSATIONS_NAMESPACE,
  type PersonalDB,
  setUpPersonal,
} from "../conversations.js";
import { talkEntries } from "./graphql.js";

type Call = { name: string; resolve: (given: object) => Promise<unknown> };

it("blocks the person whom an id means, a guest's as it is written", async () => {
  const db = await createTestRelationalDb().createNamespace<PersonalDB>(
    CONVERSATIONS_NAMESPACE,
  );
  await setUpPersonal(db);
  const call = (name: string, about: object) => ({ name, ...about });
  const calls = talkEntries({
    query: call,
    mutation: call,
  } as never) as unknown as Call[];
  const block = (userId: string, blocked: boolean) =>
    calls
      .find((one) => one.name === "powerChatBlock")
      ?.resolve({
        args: { actorId: "ann", userId, blocked },
        request: {},
        subgraph: {
          talks: { correspondent: () => "ann" },
          tables: { personal: () => Promise.resolve(db) },
          voice: { checkVoice: () => Promise.resolve() },
        },
      });
  await block("Guest-A", true);
  await block(`0x${"C1E0".repeat(10)}`, true);
  expect((await blocksOf(db, "ann")).byThem).toEqual(
    new Set(["Guest-A", `0x${"c1e0".repeat(10)}`]),
  );
  await block("Guest-A", false);
  expect((await blocksOf(db, "Guest-A")).ofThem.size).toBe(0);
});
