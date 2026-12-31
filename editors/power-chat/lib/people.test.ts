import { describe, expect, it } from "vitest";
import type { DriveAccess } from "./api.js";
import { newAddress, peopleOf, searchPeople, shutOut } from "./people.js";
import type { Member, ServerState } from "./server.js";

const wallet = (digit: string) => `0x${digit.repeat(40)}`;
const [ANN, BOB, CLEO, DAN] = ["1", "2", "3", "4"].map(wallet);
const member = (id: string, name: string, roleIds: string[] = []): Member => ({
  id,
  name,
  avatarColor: null,
  joinedAt: "2026-12-21T10:00:00.000Z",
  roleIds,
});
const state = {
  members: [
    member(BOB, "Bob"),
    member(ANN, "Ann", ["admin"]),
    member("guest-1", "Nova"),
    // Not a person: nobody gives it a role here, or bans it.
    member("bot:1", "Ada"),
  ],
  roles: [{ id: "admin", permissions: ["ADMINISTRATOR"] }],
} as unknown as ServerState;
const entry = (
  userAddress: string,
  permission: "READ" | "WRITE" | "ADMIN",
  grantedBy = ANN,
) => ({
  userAddress,
  permission,
  grantedBy,
  createdAt: "2026-12-21T12:00:00.000Z",
});
const access = (
  entries: DriveAccess["entries"],
  more: Partial<DriveAccess> = {},
): DriveAccess => ({ protected: true, owner: null, entries, ...more });
const find = (id: string, given: DriveAccess | null, me = ANN) =>
  peopleOf(state, given, me).find((p) => p.id === id);

describe("the people of a server", () => {
  it("joins members and the drive's list by address, whatever its case", () => {
    const people = peopleOf(
      state,
      access([entry(BOB.toUpperCase().replace("0X", "0x"), "READ")]),
      ANN,
    );
    expect(people.filter((p) => p.id === BOB)).toHaveLength(1);
    expect(find(BOB, access([entry(BOB, "READ")]))).toMatchObject({
      name: "Bob",
      level: "READ",
      member: { name: "Bob" },
    });
  });

  it("shows who may open the drive but hasn't come to the chat", () => {
    expect(find(CLEO, access([entry(CLEO, "WRITE")]))).toMatchObject({
      name: null,
      member: null,
      level: "WRITE",
    });
  });

  it("says who gave access and when", () => {
    const given = access([
      entry(BOB, "READ"),
      entry(CLEO, "READ", BOB),
      entry(DAN, "READ", "system"),
    ]);
    expect(find(BOB, given)?.given).toEqual({
      by: "you",
      at: "2026-12-21T12:00:00.000Z",
    });
    expect(find(CLEO, given)?.given?.by).toBe("Bob");
    expect(find(DAN, given)?.given?.by).toBe("your workspace");
    expect(find(ANN, given)?.given).toBeNull();
  });

  it("names an unknown giver by address", () => {
    expect(find(BOB, access([entry(BOB, "READ", DAN)]))?.given?.by).toBe(
      "0x4444…4444",
    );
  });

  it("orders owner, then managers, editors, readers, then the rest", () => {
    const people = peopleOf(
      state,
      access([entry(BOB, "READ"), entry(CLEO, "WRITE"), entry(ANN, "ADMIN")], {
        owner: DAN,
      }),
      ANN,
    );
    expect(people.map((p) => p.id)).toEqual([DAN, ANN, CLEO, BOB, "guest-1"]);
  });

  it("without the drive's list, shows the members, administrators first", () => {
    const people = peopleOf(state, null, BOB);
    expect(people.map((p) => p.name)).toEqual(["Ann", "Bob", "Nova"]);
    expect(people.every((p) => p.level === null && p.lock === null)).toBe(true);
  });

  it("marks guests, who have no address to give access to", () => {
    expect(find("guest-1", access([]))).toMatchObject({
      guest: true,
      level: null,
    });
  });
});

describe("rows that can't be changed", () => {
  it("locks the owner, also when a grant names them", () => {
    const given = access([entry(BOB, "ADMIN"), entry(ANN, "ADMIN")], {
      owner: BOB,
    });
    expect(find(BOB, given)).toMatchObject({ owner: true, lock: "OWNER" });
  });

  it("locks one's own row", () => {
    const given = access([entry(ANN, "ADMIN"), entry(BOB, "ADMIN")]);
    expect(find(ANN, given)?.lock).toBe("OWN");
    expect(find(BOB, given)?.lock).toBeNull();
  });

  it("locks the last one who can manage", () => {
    // A Switchboard admin looks, who isn't on the list.
    const given = access([entry(BOB, "ADMIN"), entry(CLEO, "WRITE")]);
    expect(find(BOB, given)?.lock).toBe("LAST_MANAGER");
    expect(find(CLEO, given)?.lock).toBeNull();
  });

  it("doesn't when the owner still can", () => {
    const given = access([entry(BOB, "ADMIN")], { owner: DAN });
    expect(find(BOB, given)?.lock).toBeNull();
  });
});

describe("members who can't open the chat", () => {
  it("are those not on a protected drive's list; reading is enough", () => {
    const given = access([entry(ANN, "ADMIN")]);
    expect(
      shutOut(peopleOf(state, given, ANN), given).map((p) => p.id),
    ).toEqual([BOB]);
    const reads = access([entry(ANN, "ADMIN"), entry(BOB, "READ")]);
    expect(shutOut(peopleOf(state, reads, ANN), reads)).toEqual([]);
  });

  it("are none on a drive anyone can open, or without its list", () => {
    const open = access([], { protected: false });
    expect(shutOut(peopleOf(state, open, ANN), open)).toEqual([]);
    expect(shutOut(peopleOf(state, null, ANN), null)).toEqual([]);
  });

  it("leaves out the owner and whoever looks", () => {
    const given = access([], { owner: BOB });
    expect(shutOut(peopleOf(state, given, ANN), given)).toEqual([]);
  });
});

describe("adding someone", () => {
  const people = peopleOf(
    state,
    access([entry(BOB, "READ")], { owner: DAN }),
    ANN,
  );
  it("takes an address in any case, with spaces around it", () => {
    expect(
      newAddress(
        ` ${CLEO.replace("0x", "0x").toUpperCase().replace("0X", "0x")} `,
        people,
      ),
    ).toEqual({ address: CLEO });
  });

  it("says what is wrong", () => {
    expect(newAddress("", people)).toEqual({
      problem: "Enter a wallet address.",
    });
    expect(newAddress("0x12", people)).toEqual({
      problem: "That's not a wallet address: 0x and 40 letters or digits.",
    });
  });

  it("never changes someone on the list by the way", () => {
    expect(newAddress(BOB, people)).toEqual({
      problem: "Bob already has access. Change it in the list.",
    });
    expect(newAddress(DAN, people)).toHaveProperty("problem");
  });

  it("takes a member who has no access yet", () => {
    expect(newAddress(ANN, people)).toEqual({ address: ANN });
  });
});

describe("search", () => {
  const people = peopleOf(state, access([entry(CLEO, "READ")]), ANN);
  it("finds by name and by address", () => {
    expect(searchPeople(people, " bo ").map((p) => p.id)).toEqual([BOB]);
    expect(searchPeople(people, "0x333").map((p) => p.id)).toEqual([CLEO]);
    expect(searchPeople(people, "")).toHaveLength(people.length);
  });
});
