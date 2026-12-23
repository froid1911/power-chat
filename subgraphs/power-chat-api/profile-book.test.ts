import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { expect, it, vi } from "vitest";
import { ProfileBook } from "./profile-book.js";
import {
  PROFILES_NAMESPACE,
  type ProfilesDB,
  setUpProfiles,
} from "./profile-store.js";
import { type RenownAnswer, RenownSource } from "./renown.js";

async function setUp(
  read: (addresses: string[]) => Promise<Map<string, RenownAnswer>>,
) {
  const db =
    await createTestRelationalDb().createNamespace<ProfilesDB>(
      PROFILES_NAMESPACE,
    );
  await setUpProfiles(db);
  const clock = { now: 1_000_000 };
  const asked = vi.fn(read);
  const book = new ProfileBook(
    () => Promise.resolve(db),
    new RenownSource("https://renown.example"),
    () => clock.now,
    asked,
  );
  return { book, clock, asked };
}
const named = (name: string) => (addresses: string[]) =>
  Promise.resolve(new Map(addresses.map((a) => [a, { name, picture: null }])));

it("asks once for many who want to know, and not again for a while", async () => {
  const { book, clock, asked } = await setUp(named("Ann"));
  await Promise.all([book.refresh(["0xa", "0xb"]), book.refresh(["0xa"])]);
  await book.refresh(["0xa"]);
  expect(asked).toHaveBeenCalledTimes(1);
  clock.now += 100_000;
  await book.refresh(["0xa"]);
  expect(asked).toHaveBeenCalledTimes(2);
});

it("keeps the last known profile while Renown is down, and leaves it alone", async () => {
  const { book, clock, asked } = await setUp(named("Ann"));
  await book.refresh(["0xa"]);
  asked.mockRejectedValue(new Error("down"));
  clock.now += 100_000;
  expect((await book.latest("0xa"))?.name).toBe("Ann");
  expect((await book.latest("0xa"))?.name).toBe("Ann");
  expect(await book.latest("0xnew")).toBeUndefined();
  expect(asked).toHaveBeenCalledTimes(2);
  asked.mockImplementation(named("Anna"));
  clock.now += 30_000;
  expect((await book.latest("0xa"))?.name).toBe("Anna");
});

it("doesn't wait for a slow Renown", async () => {
  const { book } = await setUp(() => new Promise(() => undefined));
  const start = performance.now();
  expect(await book.latest("0xa", 0, 30)).toBeUndefined();
  expect(performance.now() - start).toBeLessThan(1000);
});
