import { describe, expect, it } from "vitest";
import {
  type Called,
  freeName,
  freeWord,
  takenBy,
  wordOf,
  wordProblem,
} from "./bot-names.js";
import type { ServerState } from "./server.js";

const state = {
  members: [
    { id: "0x1", name: "Tom Reed", roleIds: [], joinedAt: "" },
    { id: "bot:1", name: "Ada", roleIds: [], joinedAt: "" },
  ],
  roles: [{ id: "r1", name: "Admins" }],
} as unknown as ServerState;
const services: Called[] = [{ word: "fleet", name: "The fleet" }];
const problem = (word: string) => wordProblem(word, state, services);

describe("the word of a service", () => {
  it("is made out of whatever is typed", () => {
    expect(wordOf("@My Fleet-2!")).toBe("myfleet-2");
    expect(wordOf("x".repeat(40))).toHaveLength(24);
  });
  it("means nobody and nothing else here", () => {
    expect(problem("ops")).toBeNull();
    expect(problem("o")).toContain("at least 2");
    expect(problem("everyone")).toContain("calling people");
    expect(problem("here")).toContain("calling people");
    expect(problem("tomreed")).toBe("@tomreed already means Tom Reed here.");
    expect(problem("admins")).toContain("means Admins");
    expect(problem("fleet")).toContain("means The fleet");
  });
  it("isn't what a bot is called, nor how a name begins", () => {
    expect(problem("ada")).toBe("@ada already means the bot Ada here.");
    // As the server has it: @tom is Tom Reed.
    expect(problem("tom")).toContain("means Tom Reed");
    expect(problem("tommy")).toBeNull();
  });
  it("has another in its place that can be taken", () => {
    expect(freeWord("ada", state, services)).toBe("ada-bot");
    const taken = [...services, { word: "ada-bot", name: "Another" }];
    expect(freeWord("ada", state, taken)).toBe("ada-2");
    const long = freeWord("a".repeat(24), state, services);
    expect(long).toBe(`${"a".repeat(20)}-bot`);
    expect(freeWord("a", state, services)).toBeNull();
  });
});

describe("the name of an AI's bot", () => {
  it("isn't one that a service hears", () => {
    expect(takenBy("Fleet", services)).toBe(services[0]);
    expect(takenBy(" fleet ", services)).toBe(services[0]);
    // @fleet would mean it, too.
    expect(takenBy("Fleet Commander", services)).toBe(services[0]);
    expect(takenBy("Flo", services)).toBeUndefined();
    expect(takenBy("", services)).toBeUndefined();
  });
  it("has another in its place that nobody has", () => {
    expect(freeName("Fleet", state, services)).toBe("AI Fleet");
    const members = [...state.members, { id: "0x2", name: "AI Fleet" }];
    expect(freeName("Fleet", { members } as ServerState, services)).toBe(
      "Bot Fleet",
    );
  });
  it("has another that isn't too long for a bot", () => {
    const long = `Fleet ${"x".repeat(53)}y`;
    expect(freeName(long, state, services)).toBe(`AI Fleet ${"x".repeat(51)}`);
    // Not half an emoji at its end.
    const smile = freeName(`Fleet ${"x".repeat(50)}😀y`, state, services);
    expect(smile).toBe(`AI Fleet ${"x".repeat(50)}😀`);
  });
});
