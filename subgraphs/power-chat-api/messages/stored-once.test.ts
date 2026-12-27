/**
 * A message that is written again is there once: a post, the answer of a
 * service, its note and the answer of a bot. The next try knows nothing but
 * the bucket that the one before it noted: the index is empty here, and the
 * server was started again.
 */
import { describe, expect, it, vi } from "vitest";
import { MessageBucket } from "../../../document-models/message-bucket/index.js";
import { setUp, type World } from "../outgoing-stand-in.js";

type Execute = World["writer"]["execute"];
type Args = Parameters<Execute>;
const KEY = { "idempotency-key": "answer-1" };

/** The bucket that messages go to now. */
const bucketOf = ({ documents }: World) =>
  [...documents.entries()].findLast(
    ([, doc]) =>
      !(doc as ReturnType<typeof MessageBucket.utils.createDocument>).state
        .global.sealed,
  )![0];

const seal = ({ documents }: World, id: string) => {
  const action = MessageBucket.actions.sealBucket({
    sealedAt: "2026-12-27T10:00:00.000Z",
  });
  const doc = documents.get(id) as never;
  documents.set(id, MessageBucket.reducer(doc, action));
};

/** The next message with a text is written, now or later: nobody knows. */
function loseNext({ writer }: World, text: string, lands: "now" | "later") {
  const write = writer.execute.getMockImplementation()!;
  const late: Array<() => Promise<unknown>> = [];
  let isLost = false;
  writer.execute.mockImplementation(async (...args: Args) => {
    if (isLost || !JSON.stringify(args[2]).includes(text))
      return write(...args);
    isLost = true;
    if (lands === "now") await write(...args);
    else late.push(() => write(...args));
    throw new Error("it took too long");
  });
  /** What was on its way gets there. */
  return async () => {
    for (const land of late.splice(0)) await land().catch(() => undefined);
  };
}

async function chat() {
  const world = await setUp();
  vi.spyOn(console, "warn").mockReturnValue();
  await world.make({ who: "EVERYONE" });
  const order = await world.post("@fleet fix it");
  const url = world.to.bodies()[0].answerUrl;
  const count = (content: string) =>
    world.messages().filter((one) => one.content.includes(content)).length;
  return { world, order, url, count };
}
type Chat = Awaited<ReturnType<typeof chat>>;

/** What writes, how it is tried first and again, and what is there then. */
const kinds: Array<
  [
    what: string,
    text: string,
    begin: (at: Chat) => Promise<unknown>,
    again: (at: Chat) => Promise<unknown>,
  ]
> = [
  [
    "a post",
    "deploy it",
    ({ world }) =>
      world.post("@fleet deploy it", { id: `post-${world.general}` }),
    ({ world }) =>
      world.post("@fleet deploy it", { id: `post-${world.general}` }),
  ],
  [
    "a service's answer",
    "All done",
    ({ world, url }) => world.answer(url, "All done", KEY),
    ({ world, url }) => world.answer(url, "All done", KEY),
  ],
];

describe.each(kinds)(
  "%s that is written again",
  (_what, text, begin, again) => {
    it.each([
      ["had arrived", "now", false],
      ["had arrived, and its bucket is sealed since", "now", true],
      ["arrives after the next one", "later", false],
    ] as const)(
      "is there once when the first %s",
      async (_how, lands, seals) => {
        const at = await chat();
        const { world, count } = at;
        const bucketId = bucketOf(world);
        const land = loseNext(world, text, lands);
        await begin(at).catch(() => undefined);
        expect(count(text)).toBe(lands === "now" ? 1 : 0);
        if (seals) seal(world, bucketId);
        await world.restart(undefined, true);
        await again(at);
        await land();
        await world.later(61_000);
        expect(count(text)).toBe(1);
      },
    );

    it("goes to another bucket when that one is sealed without it", async () => {
      const at = await chat();
      const { world, count } = at;
      const bucketId = bucketOf(world);
      const land = loseNext(world, text, "later");
      await begin(at).catch(() => undefined);
      seal(world, bucketId);
      await world.restart(undefined, true);
      await again(at);
      await land();
      expect(count(text)).toBe(1);
    });
  },
);

describe("a note under a message", () => {
  it.each(["now", "later"] as const)(
    "is there once when the first lands %s",
    async (lands) => {
      const { world, count } = await chat();
      world.to.answers.push(404);
      const land = loseNext(world, "didn't arrive", lands);
      await world.post("@fleet go", { id: `go-${world.general}` });
      await world.restart(undefined, true);
      for (let i = 0; i < 3; i++) await world.later(61_000);
      await land();
      expect(count("didn't arrive")).toBe(1);
    },
  );
});
