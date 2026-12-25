import { describe, expect, it } from "vitest";
import {
  driveRefusal,
  type DriveStanding,
  effectOn,
  type Grants,
  rankOn,
  standingOn,
} from "./drive-access.js";

const wallet = (digit: string) => "0x" + digit.repeat(40);
const [ANN, BOB, CLEO] = ["a", "b", "c"].map(wallet);

const standing = (more: Partial<DriveStanding> = {}): DriveStanding => ({
  level: null,
  owner: false,
  runsSwitchboard: false,
  open: false,
  ...more,
});
const reader = standing({ level: "READ" });
const editor = standing({ level: "WRITE" });
const manager = standing({ level: "ADMIN" });
const owner = standing({ owner: true, level: "ADMIN" });
const root = standing({ runsSwitchboard: true });

describe("where someone stands on a drive", () => {
  const grants = {
    getUserPermission: async (_drive: string, address: string) =>
      address === BOB ? "WRITE" : null,
    getDocumentOwner: async () => ANN.toUpperCase().replace("0X", "0x"),
    isDocumentProtected: async () => true,
  } as unknown as Grants;
  it("is their grant, owning it, or running the Switchboard", async () => {
    expect(await standingOn(grants, [CLEO], "d", BOB)).toEqual(editor);
    expect(await standingOn(grants, [CLEO], "d", ANN)).toEqual(
      standing({ owner: true }),
    );
    const spelled = CLEO.toUpperCase().replace("0X", "0x");
    expect(await standingOn(grants, [spelled], "d", CLEO)).toEqual(root);
  });
  it("is nothing for a guest: grants go to wallets", async () => {
    expect(await standingOn(grants, [], "d", "guest-1")).toEqual(standing());
  });
  it("orders them", () => {
    const ranks = [standing(), reader, editor, manager, owner, root].map(
      rankOn,
    );
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(new Set(ranks).size).toBe(ranks.length);
  });
});

describe("what a ban does to the drive", () => {
  it("takes a grant, and can't take what isn't one", () => {
    expect(effectOn(reader)).toBe("TAKEN");
    expect(effectOn(manager)).toBe("TAKEN");
    expect(effectOn(standing())).toBe("NONE");
    expect(effectOn(owner)).toBe("STAYS_OWNER");
    expect(effectOn(root)).toBe("STAYS_SWITCHBOARD");
    // Their grant would go, and they would read on all the same.
    expect(effectOn({ ...root, level: "READ" })).toBe("STAYS_SWITCHBOARD");
  });
});

describe("who may ban whom, by the drive", () => {
  it("is whoever administers it at least as much", () => {
    expect(driveRefusal(reader, reader, "Cleo")).toBeNull();
    expect(driveRefusal(manager, editor, "Cleo")).toBeNull();
    expect(driveRefusal(manager, manager, "Cleo")).toBeNull();
    expect(driveRefusal(root, owner, "Cleo")).toBeNull();
    expect(driveRefusal(standing(), standing(), "Cleo")).toBeNull();
  });
  it("is nobody who administers it less, and they are told why", () => {
    expect(driveRefusal(reader, editor, "Cleo")).toMatch(
      /^Cleo can edit this chat's drive and you can't, so you can't take their access away\. Ask someone who manages the drive to ban them\.$/,
    );
    expect(driveRefusal(editor, manager, "Cleo")).toMatch(/can manage/);
    expect(driveRefusal(manager, owner, "Cleo")).toMatch(/owns this chat/);
    expect(driveRefusal(owner, root, "Cleo")).toMatch(/runs this Switchboard/);
  });
  it("counts what an open drive lets everyone do for nobody", () => {
    const open = (more: Partial<DriveStanding> = {}) =>
      standing({ ...more, open: true });
    expect(driveRefusal(open(), open({ level: "WRITE" }), "Cleo")).toBeNull();
    expect(driveRefusal(open(), open({ level: "ADMIN" }), "Cleo")).toMatch(
      /can manage/,
    );
    // On a protected one, reading it is something the other hasn't got.
    expect(driveRefusal(standing(), reader, "Cleo")).toMatch(/can open/);
  });
  it("is the same for giving it back when a ban is lifted", () => {
    expect(driveRefusal(manager, manager, "Cleo", "unban")).toBeNull();
    expect(driveRefusal(reader, manager, "Cleo", "unban")).toMatch(
      /^Cleo could manage this chat's drive before the ban and you can't, so you can't give their access back\. Ask someone who manages the drive to lift the ban\.$/,
    );
  });
});
