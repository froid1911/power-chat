import { expect, it } from "vitest";
import { Tending, type TendingDeps } from "./tending.js";

it("keeps back a meeting only from a private room, or one that is gone", async () => {
  const channels = [
    { id: "open", private: false },
    // From before channels could be private.
    { id: "old", private: null },
    { id: "closed", private: true },
  ];
  const tending = new Tending({
    clientsOf: () => ({ read: {} }),
    tables: { recordings: () => Promise.resolve({}) },
    servers: { loadServer: () => Promise.resolve({ state: { channels } }) },
  } as unknown as TendingDeps);
  const { isPrivate } = await tending.vaultDeps();
  expect(await isPrivate("s", "open")).toBe(false);
  expect(await isPrivate("s", "old")).toBe(false);
  expect(await isPrivate("s", "closed")).toBe(true);
  expect(await isPrivate("s", "gone")).toBe(true);
});
