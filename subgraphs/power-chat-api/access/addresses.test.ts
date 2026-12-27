import { expect, it } from "vitest";
import { personIn } from "./addresses.js";
import { accessEntries } from "./graphql.js";

const CLEO = `0x${"c1e0".repeat(10)}`;
const SHOUTED = `0x${"C1E0".repeat(10)}`;

type Call = {
  name: string;
  resolve: (given: object) => Promise<unknown>;
};

it("knows an address however it is written, and leaves other ids alone", () => {
  expect(personIn(SHOUTED)).toBe(CLEO);
  expect(personIn("Guest-A")).toBe("Guest-A");
  expect(personIn("x".repeat(300))).toHaveLength(255);
});

it("bans, and lifts the ban of, the person whom an address means", async () => {
  const call = (name: string, about: object) => ({ name, ...about });
  const calls = accessEntries({
    query: call,
    mutation: call,
  } as never) as unknown as Call[];
  const meant: string[] = [];
  const hear = (_clients: unknown, _server: string, _by: string, id: string) =>
    Promise.resolve(void meant.push(id));
  const subgraph = {
    access: { moderator: () => Promise.resolve({ actor: "0xann", state: {} }) },
    bans: { ban: hear, unban: hear, closeDrive: hear },
  };
  for (const name of [
    "powerChatBan",
    "powerChatUnban",
    "powerChatCloseDrive",
  ]) {
    await calls
      .find((one) => one.name === name)
      ?.resolve({
        args: { serverId: "team", actorId: "0xann", userId: SHOUTED },
        request: { clients: {} },
        subgraph,
      });
  }
  expect(meant).toEqual([CLEO, CLEO, CLEO]);
});
