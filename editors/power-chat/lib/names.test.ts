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

  it("doesn't let case tell two names apart, in any alphabet", () => {
    const here = [
      { id: "guest-1", name: "Мария" },
      { id: "guest-2", name: "Νίκος" },
    ];
    for (const name of ["мария", "МАРИЯ", "Мария"])
      expect(nameProblem(here, "guest-me", name)).toBe(
        `“${name}” is taken in this server by Мария.`,
      );
    expect(nameProblem(here, "guest-me", "νίκος")).not.toBeNull();
    expect(nameProblem(here, "guest-me", "Марина")).toBeNull();
    // A small Greek ν looks like v, but Vick isn't Nick.
    const nick = [{ id: "guest-1", name: "Nick" }];
    expect(nameProblem(nick, "guest-me", "Vick")).toBeNull();
  });

  it("leaves two who share a name from before theirs", () => {
    const both = [
      { id: "guest-1", name: "Мария" },
      { id: "guest-2", name: "мария" },
    ];
    expect(nameProblem(both, "guest-2", "мария")).toBeNull();
    expect(nameProblem(both, "guest-2", "МАРИЯ")).not.toBeNull();
  });

  it("lets two who share the very same name from before keep it", () => {
    const both = [
      { id: "guest-1", name: "Ada" },
      { id: "guest-2", name: "Ada" },
    ];
    expect(nameProblem(both, "guest-2", "Ada")).toBeNull();
    expect(nameProblem(both, "guest-2", "ADA")).not.toBeNull();
    expect(nameProblem(both, "guest-3", "Ada")).not.toBeNull();
    expect(nameProblem(both, null, "Ada", "Ada")).not.toBeNull();
  });

  it("frees a name nobody holds, and leaves a blank name to the form", () => {
    expect(nameProblem(members, "guest-me", "Ada")).toBeNull();
    expect(nameProblem(members, "guest-me", "  ")).toBeNull();
  });

  it("says so when nobody could see a name", () => {
    for (const name of ["\u200b", "\u3164"]) {
      expect(nameProblem(members, "guest-ab12", name)).toBe(
        "This name can't be seen.",
      );
      // A webhook called so already can still be changed.
      expect(nameProblem(members, null, name, name)).toBeNull();
    }
    expect(nameProblem(members, "guest-me", "🦊")).toBeNull();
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
