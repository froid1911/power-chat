import { describe, expect, it } from "vitest";
import { profileAtRenown, profileIn } from "./identity.js";

const stored = { id: "0xme", name: "Ann", color: "#ffb547", signedIn: true };
const member = { id: "0xme", name: "ANN", avatarColor: "#4ade80" };

it("is the server's, on every device, whatever this browser remembers", () => {
  expect(profileIn(stored, "0xme", [member])).toEqual({
    ...stored,
    name: "ANN",
    color: "#4ade80",
  });
});

it("is this browser's until they join", () => {
  expect(profileIn(stored, "0xme", [])).toBe(stored);
  expect(profileIn(null, null, [member])).toBeNull();
});

it("needs no name again on a member's new device", () => {
  expect(profileIn(null, "0xme", [member])).toMatchObject({
    id: "0xme",
    name: "ANN",
    signedIn: true,
  });
  expect(profileIn(null, "0xother", [member])).toBeNull();
});

describe("someone new who is signed in", () => {
  const address = `0x${"ab".repeat(20)}`;
  const at = (own: Parameters<typeof profileAtRenown>[1]) =>
    profileAtRenown(address, own, "#ffb547")?.name ?? null;

  it("has their Renown name and isn't asked for one", () => {
    expect(at({ known: true, name: "Ann", hasPicture: true })).toBe("Ann");
  });
  it("chooses one when Renown has none, or has no say", () => {
    expect(at({ known: true, name: null, hasPicture: false })).toBeNull();
    expect(at(null)).toBeNull();
    expect(at(undefined)).toBeNull();
  });
  it("goes in with their address while Renown is down", () => {
    expect(at({ known: false, name: null, hasPicture: false })).toBe(
      "0xabab…abab",
    );
  });
});
