import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { expect, it } from "vitest";
import {
  chooseKind,
  formerNames,
  PROFILES_NAMESPACE,
  type ProfilesDB,
  profilesOf,
  rememberName,
  saveProfiles,
  setUpProfiles,
} from "./profile-store.js";
import type { RenownAnswer } from "./renown.js";

const ANN: RenownAnswer = [
  { kind: "DISPLAY_NAME", name: "Ann" },
  { kind: "USERNAME", name: "ann.eth" },
];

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
      ["0xa", ANN],
      ["0xb", []],
    ]),
    1000,
  );
  expect((await profilesOf(db, ["0xa"])).get("0xa")).toEqual({
    name: "Ann",
    names: ANN,
    chosen: null,
    checkedAt: 1000,
  });
  await saveProfiles(db, new Map([["0xa", []]]), 2000);
  const known = await profilesOf(db, ["0xa", "0xb", "0xc"]);
  expect(known.get("0xa")).toMatchObject({ name: null, checkedAt: 2000 });
  expect(known.get("0xb")?.checkedAt).toBe(1000);
  expect(known.has("0xc")).toBe(false);
  expect((await profilesOf(db, [])).size).toBe(0);
});

it("keeps the kind of name someone chose through later answers", async () => {
  const db = await setUp();
  const name = async () => (await profilesOf(db, ["0xa"])).get("0xa")?.name;
  await saveProfiles(db, new Map([["0xa", ANN]]), 1000);
  await chooseKind(db, "0xa", "USERNAME");
  expect(await name()).toBe("ann.eth");
  // The name of that kind is gone for a while.
  await saveProfiles(db, new Map([["0xa", ANN.slice(0, 1)]]), 2000);
  expect(await name()).toBe("Ann");
  await saveProfiles(db, new Map([["0xa", ANN]]), 3000);
  expect(await name()).toBe("ann.eth");
});

it("passes over saved names that nobody can see", async () => {
  const db = await setUp();
  const unseen = { kind: "DISPLAY_NAME", name: "\u3164" } as const;
  await saveProfiles(
    db,
    new Map([
      ["0xa", [unseen]],
      ["0xb", [unseen, ...ANN.slice(1)]],
    ]),
    1000,
  );
  const known = await profilesOf(db, ["0xa", "0xb"]);
  expect(known.get("0xa")).toMatchObject({ name: null, names: [] });
  expect(known.get("0xb")).toMatchObject({
    name: "ann.eth",
    names: ANN.slice(1),
  });
});

it("takes over the tables of a version that knew one name", async () => {
  const db =
    await createTestRelationalDb().createNamespace<ProfilesDB>(
      PROFILES_NAMESPACE,
    );
  await db.schema
    .createTable("profiles")
    .addColumn("address", "varchar(64)", (col) => col.primaryKey())
    .addColumn("name", "varchar(255)")
    .addColumn("picture", "text")
    .addColumn("checked_at", "varchar(32)", (col) => col.notNull())
    .execute();
  const checked_at = new Date(1000).toISOString();
  await db
    .insertInto("profiles")
    .values({ address: "0xa", name: "Ann", checked_at })
    .execute();
  await setUpProfiles(db);
  expect((await profilesOf(db, ["0xa"])).get("0xa")).toEqual({
    name: "Ann",
    names: [],
    chosen: null,
    checkedAt: 1000,
  });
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
