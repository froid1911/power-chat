import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { expect, it } from "vitest";
import {
  formerNames,
  PROFILES_NAMESPACE,
  type ProfilesDB,
  profilesOf,
  rememberName,
  saveProfiles,
  setUpProfiles,
} from "./profile-store.js";

async function setUp() {
  const db =
    await createTestRelationalDb().createNamespace<ProfilesDB>(
      PROFILES_NAMESPACE,
    );
  await setUpProfiles(db);
  await setUpProfiles(db);
  return db;
}

it("keeps what Renown said last, also that someone has no name", async () => {
  const db = await setUp();
  await saveProfiles(
    db,
    new Map([
      ["0xa", { name: "Ann", picture: "https://a.example/x" }],
      ["0xb", { name: null, picture: null }],
    ]),
    1000,
  );
  await saveProfiles(
    db,
    new Map([["0xa", { name: null, picture: null }]]),
    2000,
  );
  const known = await profilesOf(db, ["0xa", "0xb", "0xc"]);
  expect(known.get("0xa")).toEqual({
    name: null,
    picture: null,
    checkedAt: 2000,
  });
  expect(known.get("0xb")?.checkedAt).toBe(1000);
  expect(known.has("0xc")).toBe(false);
  expect((await profilesOf(db, [])).size).toBe(0);
});

it("keeps earlier names until someone else has them", async () => {
  const db = await setUp();
  await rememberName(db, "s1", "0xa", "Ann", 1);
  await rememberName(db, "s1", "0xa", "Annie", 2);
  await rememberName(db, "s2", "0xa", "Other", 3);
  const now = [{ id: "0xa", name: "Anna" }];
  expect((await formerNames(db, "s1", now)).get("0xa")).toEqual([
    "Annie",
    "Ann",
  ]);
  const taken = [...now, { id: "0xb", name: "ann" }];
  expect((await formerNames(db, "s1", taken, "0xa")).get("0xa")).toEqual([
    "Annie",
  ]);
  expect((await formerNames(db, "s1", taken, "0xb")).size).toBe(0);
});
