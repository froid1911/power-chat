import { describe, expect, it } from "vitest";
import { nameProblem, shortWallet } from "./names.js";

const members = [
  { id: "0x9273660e536394c135389aaaaaaaaaaaaaaaf1c5", name: "Frank" },
  { id: "guest-ab12", name: "Nova" },
];

describe("display names in a server", () => {
  it("says who holds a name, by wallet when they have one", () => {
    expect(nameProblem(members, "guest-me", "frank")).toBe(
      "“frank” is taken in this server by Frank (0x9273…f1c5).",
    );
    expect(nameProblem(members, "guest-me", "N o v a")).toBe(
      "“N o v a” is taken in this server by Nova.",
    );
  });

  it("lets a member keep or restyle their own name", () => {
    expect(nameProblem(members, "guest-ab12", "NOVA")).toBeNull();
  });

  it("frees a name nobody holds, and leaves a blank name to the form", () => {
    expect(nameProblem(members, "guest-me", "Ada")).toBeNull();
    expect(nameProblem(members, "guest-me", "  ")).toBeNull();
  });

  it("reserves @everyone and @here", () => {
    expect(nameProblem(members, "guest-me", "everyone")).toBe(
      "“everyone” is reserved for @mentions.",
    );
  });

  it("shortens wallet addresses and not guest ids", () => {
    expect(shortWallet(members[0].id)).toBe("0x9273…f1c5");
    expect(shortWallet("guest-ab12")).toBeNull();
  });
});
