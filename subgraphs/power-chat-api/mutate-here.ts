/**
 * Runs a mutation of a subgraph on this Switchboard in process, as somebody.
 *
 * `executeSubgraph` of the GraphQL manager does the same for queries and
 * refuses mutations: it has no clients to hand out that write. So this makes
 * the schema of that one subgraph and runs its own resolvers, with a context
 * that says who it is. They ask the Switchboard what that person may do, as
 * for a request of theirs; nothing here says yes for them.
 */
import {
  type Context,
  createGatewayAdapter,
  createSchema,
} from "@powerhousedao/reactor-api";
import { ConsoleLogger } from "document-model";
import { getOperationAST, parse } from "graphql";

type Schema = Parameters<typeof createSchema>;
type Target = { resolvers: Schema[1]; typeDefs: Schema[2] };
type Answer = {
  data?: Record<string, unknown> | null;
  errors?: Array<{ message: string }>;
};

/** Somebody by their address, as subgraphs get to know a caller. */
export const asUser = (address: string): NonNullable<Context["user"]> => ({
  address,
  chainId: 1,
  networkId: "eip155",
  appKey: "power-chat",
});

export async function mutateHere(
  target: Target | undefined,
  { mutation, variables }: { mutation: string; variables: object },
  context: Context & { user: NonNullable<Context["user"]> },
): Promise<Answer> {
  if (!target) throw new Error("unknown subgraph");
  const { operation } = getOperationAST(parse(mutation)) ?? {};
  if (String(operation) !== "mutation") {
    throw new Error("only a mutation changes something");
  }
  const models = await context.clients.read.getDocumentModelModules();
  const schema = createSchema(
    models.results,
    target.resolvers,
    target.typeDefs,
  );
  // The host's own way to run a schema: ours may be another copy of graphql,
  // which refuses what this one made.
  const host = await createGatewayAdapter(
    "stitching",
    new ConsoleLogger(["power-chat"]),
  );
  try {
    const run = await host.createHandler(schema, () =>
      Promise.resolve(context),
    );
    const response = await run(
      // Nothing is sent there: it is how a schema is asked.
      new Request("http://in-process/graphql", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: mutation, variables }),
      }),
    );
    return (await response.json()) as Answer;
  } finally {
    await host.stop();
  }
}
