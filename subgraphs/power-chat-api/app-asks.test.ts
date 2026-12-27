/** What the app sends about services and bots is what this API takes. */
import {
  Kind,
  buildASTSchema,
  coerceInputValue,
  type DocumentNode,
  type GraphQLInputType,
  parse,
  typeFromAST,
  validate,
} from "graphql";
import { afterEach, expect, it, vi } from "vitest";
import { ChatApi } from "../../editors/power-chat/lib/api.js";
import { PowerChatApiSubgraph } from "./index.js";

vi.mock("@powerhousedao/reactor-browser", () => ({
  ambientRenownTokenProvider: () => Promise.resolve("token"),
}));
afterEach(() => vi.unstubAllGlobals());

/** What is wrong with each request of the app; `sent` has all of them. */
function check() {
  const { typeDefs } = new PowerChatApiSubgraph({} as never) as unknown as {
    typeDefs: DocumentNode;
  };
  const schema = buildASTSchema(typeDefs);
  const wrong: string[] = [];
  const sent: string[] = [];
  vi.stubGlobal("fetch", (_url: string, init: { body: string }) => {
    const { query, variables } = JSON.parse(init.body) as {
      query: string;
      variables: Record<string, unknown>;
    };
    const document = parse(query);
    wrong.push(...validate(schema, document).map(({ message }) => message));
    for (const one of document.definitions) {
      if (one.kind !== Kind.OPERATION_DEFINITION) continue;
      for (const { variable, type } of one.variableDefinitions ?? []) {
        coerceInputValue(
          variables[variable.name.value],
          typeFromAST(schema, type as never) as GraphQLInputType,
          (_path, _value, { message }) => wrong.push(message),
        );
      }
    }
    if (query.includes("__type(")) {
      const type = schema.getType(variables.type as string);
      const fields =
        type && "getFields" in type
          ? Object.keys(type.getFields()).map((name) => ({ name }))
          : [];
      return Promise.resolve(
        Response.json({ data: { __type: type ? { fields } : null } }),
      );
    }
    sent.push(query);
    return Promise.resolve(Response.json({ data: {} }));
  });
  return { wrong, sent };
}

it("asks for the purpose of a service everywhere, and may set it", async () => {
  const { wrong, sent } = check();
  const { services } = new ChatApi("https://new.example/graphql", "0xme");
  await services.settings("s1", "0xme");
  await services.hereIn("s1", ["general"]);
  await services.save("s1", "0xme", null, { purpose: "Starts agents" });
  await services.save("s1", "0xme", "o1", { purpose: "" });
  expect(wrong).toEqual([]);
  expect(sent).toHaveLength(4);
  for (const query of sent) expect(query).toMatch(/\bpurpose\b/);
});

it("asks for all bots at once", async () => {
  const { wrong, sent } = check();
  const { services } = new ChatApi("https://new.example/graphql", "0xme");
  await services.directory("s1");
  expect(wrong).toEqual([]);
  expect(sent).toHaveLength(1);
});
