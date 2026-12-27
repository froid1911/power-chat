/**
 * Every call that changes a webhook that goes out, made by somebody who isn't
 * its owner. A new call or a new setting fails here until it is in the table.
 */
import { expect, it } from "vitest";
import {
  ANN,
  BOB,
  CLEO,
  compiled,
  DAN,
  failure,
  GUEST,
  setUp,
  type World,
} from "./outgoing-stand-in.js";
import { PowerChatOutgoingInput } from "./schema.js";

const PICTURE =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/** Something else for each setting, and whether another administrator may. */
const SETTINGS: Record<string, [value: unknown, isAllowed: boolean]> = {
  name: ["Mine", false],
  word: ["mine", false],
  color: ["#123456", false],
  picture: [PICTURE, true],
  channelIds: [["general"], false],
  address: ["https://elsewhere.example/x", false],
  secret: ["a secret of mine", false],
  who: ["EVERYONE", false],
  people: [[BOB], false],
  answers: [false, false],
  paused: [true, true],
  purpose: ["Mine now", false],
  via: ["PULL", false],
  scopes: [["messages:write"], false],
  privateIds: [["general"], false],
};

/** The other calls about one webhook, and whether another administrator may. */
const OTHERS: Array<[call: string, more: object, why: string]> = [
  ["powerChatTestOutgoingWebhook", {}, "NOT_YOURS"],
  ["powerChatMakeOutgoingKey", {}, "NOT_YOURS"],
  ["powerChatRevokeOutgoingKey", { keyId: "key-1" }, "NOT_YOURS"],
  [
    "powerChatReadAlongOutgoingWebhook",
    { channelId: "general", on: true, isPrivate: false },
    "NOT_YOURS",
  ],
  [
    "powerChatPutOutgoingAddress",
    { channelId: "general", isPrivate: false },
    "NOT_YOURS",
  ],
  ["powerChatRenewOutgoingAddress", {}, "NOT_YOURS"],
  ["powerChatDeleteOutgoingAddress", {}, "NOT_YOURS"],
  [
    "powerChatPassOnOutgoingWebhook",
    { on: true, isPrivate: false },
    "NOT_YOURS",
  ],
  ["powerChatHandOverOutgoingWebhook", { toId: BOB }, "NOT_YOURS"],
  ["powerChatAcceptOutgoingWebhook", {}, "NOT_OFFERED"],
  ["powerChatTakeOverOutgoingWebhook", {}, "HAS_OWNER"],
];

const rowOf = async ({ db }: World, id: string) =>
  (await db())
    .selectFrom("outgoing_webhooks")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();

it("knows every call and every setting there is", () => {
  const calls = [...compiled.bindings.values()].flatMap((one) =>
    one.kind === "mutation" && /^powerChat.*Outgoing/.test(one.fieldName)
      ? [one.fieldName]
      : [],
  );
  expect(calls.sort()).toEqual(
    [
      "powerChatCreateOutgoingWebhook",
      "powerChatDeleteOutgoingWebhook",
      // Any member may use it: see service-bots/keeping.test.ts.
      "powerChatQuietOutgoingWebhook",
      "powerChatUpdateOutgoingWebhook",
      ...OTHERS.map(([name]) => name),
    ].sort(),
  );
  const settings = Object.keys(PowerChatOutgoingInput.fields);
  // Known to the store already, and to the schema next.
  expect([...new Set([...settings, "purpose"])].sort()).toEqual(
    Object.keys(SETTINGS).sort(),
  );
});

it("lets nobody change anything who is no administrator, or only says so", async () => {
  const world = await setUp();
  const { ask, make, input, to } = world;
  const { id } = await make();
  const before = await rowOf(world, id);
  for (const [who, address, userId] of [
    ["a member", CLEO, CLEO],
    ["a member who says they are the owner", CLEO, ANN],
    ["a guest", undefined, GUEST],
    ["nobody who says they are the owner", undefined, ANN],
    ["a stranger", DAN, DAN],
  ] as const) {
    const call = { serverId: "team", userId, webhookId: id };
    for (const [name, args] of [
      ["powerChatCreateOutgoingWebhook", { input: { ...input, word: "x1" } }],
      ["powerChatDeleteOutgoingWebhook", {}],
      ...OTHERS.map(([name, more]) => [name, more] as const),
      ...Object.entries(SETTINGS).map(
        ([setting, [value]]) =>
          [
            "powerChatUpdateOutgoingWebhook",
            { input: { [setting]: value } },
          ] as const,
      ),
    ] as const) {
      const why = await failure(ask(name, address, { ...call, ...args }));
      expect([who, name, args, why]).toEqual([who, name, args, "FORBIDDEN"]);
    }
  }
  expect(await rowOf(world, id)).toEqual(before);
  expect(to.got).toEqual([]);
});

it("lets another administrator pause, delete and give it a picture, and no more", async () => {
  const world = await setUp();
  const { ask, make, change, input, to } = world;
  const { id } = await make();
  const before = (await rowOf(world, id))!;
  // Whose id is sent makes no difference: the sign-in says who it is.
  for (const userId of [BOB, ANN]) {
    const call = { serverId: "team", userId, webhookId: id };
    for (const [setting, [value, isAllowed]] of Object.entries(SETTINGS)) {
      if (isAllowed) continue;
      for (const more of [{}, { paused: true }, { picture: PICTURE }]) {
        const why = await failure(
          ask("powerChatUpdateOutgoingWebhook", BOB, {
            ...call,
            input: { [setting]: value, ...more },
          }),
        );
        expect([setting, why]).toEqual([setting, "NOT_YOURS"]);
      }
    }
    for (const [name, more, why] of OTHERS) {
      const said = await failure(ask(name, BOB, { ...call, ...more }));
      expect([name, said]).toEqual([name, why]);
    }
  }
  expect(await rowOf(world, id)).toEqual(before);
  expect(to.got).toEqual([]);
  // A webhook of their own is theirs, and leaves this one as it is.
  const team = { serverId: "team", userId: ANN };
  expect(
    await ask("powerChatCreateOutgoingWebhook", BOB, {
      ...team,
      input: { ...input, word: "mine" },
    }),
  ).toMatchObject({ madeBy: BOB, isMine: true });
  expect(await rowOf(world, id)).toEqual(before);

  await change(id, { picture: PICTURE }, BOB);
  await change(id, { paused: true }, BOB);
  expect(await rowOf(world, id)).toEqual({
    ...before,
    picture: PICTURE,
    paused: true,
  });
  // Only its owner wakes it again.
  expect(await failure(change(id, { paused: false }, BOB))).toBe("NOT_YOURS");
  await ask("powerChatDeleteOutgoingWebhook", BOB, { ...team, webhookId: id });
  expect(await rowOf(world, id)).toBeUndefined();
});
