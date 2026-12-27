/**
 * Prints the GraphQL schema of the Power Chat API: every type, field, argument
 * and description, in the order of the alphabet. Two versions of the server
 * that print the same take the same calls:
 *
 *     bun scripts/print-schema.ts > /tmp/before.graphql
 */
import { buildASTSchema, lexicographicSortSchema, printSchema } from "graphql";
import { PowerChatApiSubgraph } from "../subgraphs/power-chat-api/index.js";

const { typeDefs } = new PowerChatApiSubgraph({} as never);
console.log(printSchema(lexicographicSortSchema(buildASTSchema(typeDefs))));
