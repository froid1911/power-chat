import type { Context } from "@powerhousedao/reactor-api";
import { parse } from "graphql";
import { expect, it } from "vitest";
import { asUser, mutateHere } from "./mutate-here.js";

const OWNER = "0x" + "a".repeat(40);

/** A subgraph that lets nobody but the owner write. */
function setUp() {
  const written: string[] = [];
  const target = {
    typeDefs: parse(`
      type Query { who: String }
      type Mutation { rename(name: String!): String }
    `),
    resolvers: {
      Query: { who: () => "x" },
      Mutation: {
        rename: (_: unknown, { name }: { name: string }, context: Context) => {
          if (context.user?.address !== OWNER) throw new Error("Forbidden");
          written.push(name);
          return `${name} by ${context.user.address}`;
        },
      },
    },
  } as unknown as NonNullable<Parameters<typeof mutateHere>[0]>;
  const as = (address: string) =>
    ({
      user: asUser(address),
      headers: {},
      clients: {
        read: {
          getDocumentModelModules: () => Promise.resolve({ results: [] }),
        },
      },
    }) as unknown as Parameters<typeof mutateHere>[2];
  return { target, written, as };
}

const mutation = "mutation($n: String!) { rename(name: $n) }";

it("runs a mutation as somebody, and leaves it to the subgraph to say no", async () => {
  const { target, written, as } = setUp();
  const variables = { n: "Oak" };
  expect(await mutateHere(target, { mutation, variables }, as(OWNER))).toEqual({
    data: { rename: `Oak by ${OWNER}` },
  });
  const other = as("0x" + "b".repeat(40));
  const { data, errors } = await mutateHere(
    target,
    { mutation, variables },
    other,
  );
  expect(data?.rename ?? null).toBeNull();
  expect(errors).toHaveLength(1);
  expect(written).toEqual(["Oak"]);
});

it("runs nothing but a mutation, and only where there is one", async () => {
  const { target, as } = setUp();
  const query = { mutation: "{ who }", variables: {} };
  await expect(mutateHere(target, query, as(OWNER))).rejects.toThrow(
    /only a mutation/,
  );
  await expect(
    mutateHere(undefined, { mutation, variables: {} }, as(OWNER)),
  ).rejects.toThrow(/unknown subgraph/);
});
