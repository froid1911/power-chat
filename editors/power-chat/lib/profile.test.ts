import { expect, it } from "vitest";
import { profileIn } from "./identity.js";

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
