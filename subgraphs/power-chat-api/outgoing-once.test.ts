/**
 * An order and its answer come once, also when a try is late, when a sender
 * asks twice, and when the server stops at any point in between.
 */
import { rejectionGraphQLError } from "@powerhousedao/reactor-api";
import { describe, expect, it, vi } from "vitest";
import { ChatServer } from "../../document-models/chat-server/index.js";
import { MessageBucket } from "../../document-models/message-bucket/index.js";
import { KeyBox } from "./bot-ai/index.js";
import { answerToken, forAnswers } from "./outgoing-answers.js";
import { ANN, BOB, CLEO, setUp, type World } from "./outgoing-stand-in.js";
import { atEveryWrite } from "./stand-in-db.js";
import { NotStored } from "./write-requests.js";

const { actions, reducer } = ChatServer;
const KEY = { "idempotency-key": "answer-1" };
const box = KeyBox.from({ PH_WORKFLOWS_SECRETS_MASTER_KEY: "ab".repeat(32) })!;

/** An address to answer a message at, signed as the server does it. */
async function addressFor(
  { db }: World,
  webhookId: string,
  messageId: string,
): Promise<string> {
  const row = await (
    await db()
  )
    .selectFrom("outgoing_webhooks")
    .select("answers_sealed")
    .where("id", "=", webhookId)
    .executeTakeFirstOrThrow();
  const key = box.open(row.answers_sealed, forAnswers(webhookId));
  const until = Date.now() + 60_000;
  return `/answers/${answerToken(key, { webhookId, messageId, until })}`;
}

const requests = async ({ db }: World) =>
  (await db()).selectFrom("write_requests").selectAll().orderBy("at").execute();
const talkAt = async ({ db }: World, messageId: string) =>
  (await db())
    .selectFrom("outgoing_talks")
    .selectAll()
    .where("message_id", "=", messageId)
    .executeTakeFirst();
const reasonIn = ({ body }: { body?: string }) =>
  (JSON.parse(body!) as { message: string }).message;
/** Replies to a message, which notes and answers are. */
const under = ({ messages }: World, id: string) =>
  messages().filter(({ replyToId }) => replyToId === id);

async function asked(settings = {}) {
  const world = await setUp();
  const { id } = await world.make({ who: "EVERYONE", ...settings });
  const order = await world.post("@fleet fix it");
  const url = world.to.bodies()[0].answerUrl;
  return { world, id, order, url };
}

describe("a late try", () => {
  it("changes nothing once a later one has begun", async () => {
    const { world, id } = await asked();
    const { to, post, later, deliveries, messages } = world;
    const late: Array<(status: number) => void> = [];
    const held = () => new Promise<number>((resolve) => late.push(resolve));
    to.answers.push(held(), held());
    const posted = post("@fleet go");
    await vi.waitFor(() => expect(to.got).toHaveLength(2));
    // Its sender must have given up by now, and it is tried again.
    const second = later(61_000);
    await vi.waitFor(() => expect(to.got).toHaveLength(3));
    late[0](404);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect((await deliveries(id))[0]).toMatchObject({
      ...{ result: "WAITING", tries: 2, status: null },
    });
    expect(messages().map(({ content }) => content)).not.toContainEqual(
      expect.stringContaining("didn't arrive"),
    );
    late[1](202);
    await Promise.all([posted, second]);
    expect((await deliveries(id))[0]).toMatchObject({
      ...{ result: "SENT", tries: 2, status: 202 },
    });
    const [one, other] = to.bodies().slice(1);
    expect(one).toEqual(other);
  });
});

describe("an order that is heard twice", () => {
  it("goes out once", async () => {
    const { world, id, order } = await asked();
    const { outgoing, findMessage } = world.current.api;
    const message = (await findMessage.call(world.current.api, order.id))!;
    const [meant] = await outgoing.meant({ message, conversation: null });
    const again = { ...meant, message, proved: true, isAgain: true };
    expect(await outgoing.took(again)).toBe(true);
    // Not even by one that doesn't look first.
    await outgoing.carryOut({ ...again, isAgain: false });
    await outgoing.settled();
    await world.later(61_000);
    expect(world.to.got).toHaveLength(1);
    expect(await world.deliveries(id)).toHaveLength(1);
  });
});

describe("an answer with a key", () => {
  it("comes once, and its sender gets the first reply again for a day", async () => {
    const { world, id, order, url } = await asked();
    const { answer, change, later, messages, restart } = world;
    const body = JSON.stringify({ content: "Done, @Cleo." });
    const first = await answer(url, body, KEY, true);
    expect(first.status).toBe(200);
    expect(JSON.parse(first.body!)).toMatchObject({
      id: messages()[1].id,
      content: messages()[1].content,
    });
    expect(await answer(url, body, KEY, true)).toEqual(first);
    await restart();
    expect(await answer(url, body, KEY)).toEqual(first);
    // It says what happened then, whatever is allowed now.
    await change(id, { paused: true });
    await later(23 * 60 * 60_000);
    await world.current.api.outgoing.tidy();
    expect(await answer(url, body, KEY)).toEqual(first);
    expect(under(world, order.id)).toHaveLength(1);
    expect(await talkAt(world, order.id)).toMatchObject({ answers: 1 });
    await later(2 * 60 * 60_000);
    await world.current.api.outgoing.tidy();
    expect(await requests(world)).toEqual([]);
  });

  it("is refused when the key was for something else", async () => {
    const { world, url, order } = await asked();
    const { answer, post, to } = world;
    expect((await answer(url, "Done.", KEY)).status).toBe(200);
    const other = await answer(url, "Really done.", KEY);
    expect(other).toMatchObject({ status: 409, headers: {} });
    expect(reasonIn(other)).toMatch(/used for something else/);
    // The same text to another message is something else too.
    await post("@fleet and this");
    const [, { answerUrl }] = to.bodies();
    expect((await answer(answerUrl, "Done.", KEY)).status).toBe(409);
    expect(under(world, order.id)).toHaveLength(1);
    // Another key, or none, says it on purpose.
    const next = { "idempotency-key": "answer-2" };
    expect((await answer(url, "Done.", next)).status).toBe(200);
    expect((await answer(url, "Done.")).status).toBe(200);
    expect((await answer(url, "Done.")).status).toBe(200);
    expect(under(world, order.id)).toHaveLength(4);
    // Two services may think of the same key.
    const { id } = await world.make({ word: "build", who: "EVERYONE" });
    await post("@build do it");
    const theirs = to.bodies().at(-1)!;
    expect(theirs.bot.id).toBe(id);
    expect((await answer(theirs.answerUrl, "Done.", KEY)).status).toBe(200);
  });

  it("has to wait while the first is being written", async () => {
    const { world, url, order } = await asked();
    const { answer, writer } = world;
    let go = () => {};
    const gate = new Promise<void>((resolve) => (go = resolve));
    const write = writer.execute.getMockImplementation()!;
    writer.execute.mockImplementationOnce(async (...args) => {
      await gate;
      return write(...args);
    });
    const first = answer(url, "Done.", KEY);
    await vi.waitFor(() => expect(writer.execute).toHaveBeenCalledTimes(3));
    const second = await answer(url, "Done.", KEY);
    expect(second).toMatchObject({ status: 409 });
    expect(Number(second.headers?.["retry-after"])).toBeGreaterThan(0);
    const other = await answer(url, "Something else", KEY);
    expect(other).toMatchObject({ status: 409, headers: {} });
    go();
    const reply = await first;
    expect(reply.status).toBe(200);
    expect(await answer(url, "Done.", KEY)).toEqual(reply);
    expect(under(world, order.id)).toHaveLength(1);
  });

  it("is written once when many ask at the same moment", async () => {
    const { world, url, order } = await asked();
    const all = await Promise.all(
      Array.from({ length: 10 }, () => world.answer(url, "Done.", KEY)),
    );
    const written = all.filter(({ status }) => status === 200);
    const refused = all.filter(({ status }) => status === 409);
    expect([written.length, refused.length]).toEqual([1, 9]);
    expect(under(world, order.id)).toHaveLength(1);
    expect(await talkAt(world, order.id)).toMatchObject({ answers: 1 });
  });

  it("is written once by two servers, as during an update", async () => {
    const { world, url, order } = await asked();
    const servers = [
      world.current.api,
      await world.start(),
      await world.start(),
    ];
    for (const round of ["one", "two", "three"]) {
      const all = await Promise.all(
        servers.map((api) =>
          api.outgoing.answer(url.split("/answers/")[1], {
            raw: Buffer.from(round),
            headers: { "idempotency-key": round },
            wait: false,
          }),
        ),
      );
      expect(all.map(({ status }) => status)).toContain(200);
      const again = await world.answer(url, round, {
        "idempotency-key": round,
      });
      expect(again.status).toBe(200);
    }
    expect(under(world, order.id).map(({ content }) => content)).toEqual([
      ...["one", "two", "three"],
    ]);
    expect(await talkAt(world, order.id)).toMatchObject({ answers: 3 });
  });

  it("isn't taken back when another server was faster with the same", async () => {
    const { world, url, order } = await asked();
    const [one, two] = [world.current.api, await world.start()];
    const ask = (api: typeof one) =>
      api.outgoing.answer(url.split("/answers/")[1], {
        ...{ raw: Buffer.from("Done."), headers: KEY, wait: false },
      });
    const write = world.writer.execute.getMockImplementation()!;
    let goOn = () => {};
    const gate = new Promise<void>((resolve) => (goOn = resolve));
    world.writer.execute.mockImplementationOnce(async (...args) => {
      await gate;
      return write(...args);
    });
    const slow = ask(one);
    await vi.waitFor(() =>
      expect(world.writer.execute).toHaveBeenCalledTimes(3),
    );
    expect((await ask(two)).status).toBe(200);
    goOn();
    // The documents refuse its message, because it is there.
    expect((await slow).status).toBe(200);
    expect((await ask(one)).status).toBe(200);
    expect(under(world, order.id)).toHaveLength(1);
    expect(await requests(world)).toMatchObject([{ state: "DONE" }]);
    expect(await talkAt(world, order.id)).toMatchObject({ answers: 1 });
  });

  it("needs a key that is one", async () => {
    const { world, url } = await asked();
    for (const key of ["", " ", "a b", "é", "x".repeat(256)]) {
      const reply = await world.answer(url, "Hi", { "idempotency-key": key });
      expect([key, reply.status]).toEqual([key, 400]);
    }
    const longest = { "idempotency-key": "x".repeat(255) };
    expect((await world.answer(url, "Hi", longest)).status).toBe(200);
  });

  it("is kept without its text, its key or its address to be read", async () => {
    const { world, url } = await asked();
    const secret = { "idempotency-key": "a-key-nobody-may-see" };
    await world.answer(url, JSON.stringify({ content: "Psst" }), secret, true);
    const kept = JSON.stringify(await requests(world));
    expect(await requests(world)).toHaveLength(1);
    for (const hidden of ["Psst", "a-key-nobody", url.split("/answers/")[1]]) {
      expect(kept).not.toContain(hidden);
    }
  });
});

describe("a write that nobody knows of", () => {
  /** The documents take a message, and the reply gets lost. */
  const loseReply = ({ writer }: World) => {
    const write = writer.execute.getMockImplementation()!;
    writer.execute.mockImplementationOnce(async (...args) => {
      await write(...args);
      throw new Error("it took too long");
    });
  };

  it.each([
    ["with a key", KEY],
    ["without one", {}],
  ])("is no failure: the next try %s finds it", async (_how, headers) => {
    const { world, url, order } = await asked();
    const warned = vi.spyOn(console, "warn").mockReturnValue();

    loseReply(world);
    const lost = await world.answer(url, "Done.", headers);
    expect(lost).toMatchObject({ status: 503 });
    expect(reasonIn(lost)).toMatch(/isn't known yet/);
    expect(await talkAt(world, order.id)).toMatchObject({ answers: 1 });
    expect(await requests(world)).toMatchObject([{ state: "WRITING" }]);
    const again = await world.answer(url, "Done.", headers);
    expect(again.status).toBe(200);
    expect(under(world, order.id)).toHaveLength(1);
    expect(await talkAt(world, order.id)).toMatchObject({ answers: 1 });
    expect(warned).toHaveBeenCalledOnce();
  });

  it("is found in its document while the index hasn't heard of it", async () => {
    const { world, url, order } = await asked();
    vi.spyOn(console, "warn").mockReturnValue();
    loseReply(world);
    await world.answer(url, "Done.", KEY);
    const [{ message_id }] = await requests(world);
    const { api } = world.current;
    const real = api.findMessage.bind(api);
    vi.spyOn(api, "findMessage").mockImplementation(async (id) =>
      id === message_id ? undefined : real(id),
    );
    const post = vi.spyOn(api.outgoing["deps"], "post");
    expect((await world.answer(url, "Done.", KEY)).status).toBe(200);
    expect(post).not.toHaveBeenCalled();
    expect(under(world, order.id)).toHaveLength(1);
  });

  it("isn't taken for one that is being written right now", async () => {
    const { world, url, order } = await asked();
    const write = world.writer.execute.getMockImplementation()!;
    let goOn = () => {};
    const gate = new Promise<void>((resolve) => (goOn = resolve));
    world.writer.execute.mockImplementationOnce(async (...args) => {
      await gate;
      return write(...args);
    });
    const first = world.answer(url, "Still working");
    await vi.waitFor(async () =>
      expect(await requests(world)).toMatchObject([{ state: "WRITING" }]),
    );
    // The same words twice are two messages, as they were in 1.18.6.
    const second = world.answer(url, "Still working");
    await new Promise((resolve) => setTimeout(resolve, 100));
    goOn();
    expect([(await first).status, (await second).status]).toEqual([200, 200]);
    expect(under(world, order.id)).toHaveLength(2);
    expect(await requests(world)).toMatchObject([
      ...[{ state: "DONE" }, { state: "DONE" }],
    ]);
  });

  it("without a key is another one after ten minutes", async () => {
    const { world, url, order } = await asked();
    vi.spyOn(console, "warn").mockReturnValue();
    loseReply(world);
    await world.answer(url, "Working on it");
    await world.later(11 * 60_000);
    expect((await world.answer(url, "Working on it")).status).toBe(200);
    expect(under(world, order.id)).toHaveLength(2);
  });

  it.each([
    // As Switchboard makes it: with a class that isn't the one of a package.
    [
      "the documents refuse it",
      rejectionGraphQLError({
        ...{ kind: "rejected", message: "A message needs some text." },
      } as never),
    ],
    ["it says so", new NotStored("the archive isn't ready")],
  ])("gives its place back when %s, and only then", async (_why, error) => {
    const { world, url, order } = await asked();
    vi.spyOn(console, "warn").mockReturnValue();
    const { outgoing } = world.current.api;
    const post = vi.spyOn(outgoing["deps"], "post");
    post.mockRejectedValueOnce(error);
    const failed = await world.answer(url, "Done.", KEY);
    expect(reasonIn(failed)).toMatch(/couldn't be stored/);
    expect(await requests(world)).toEqual([]);
    expect(await talkAt(world, order.id)).toMatchObject({ answers: 0 });
    // Nothing was written, so the key is free, for something else too.
    post.mockRejectedValueOnce(new Error("the line went dead"));
    expect((await world.answer(url, "Done at last.", KEY)).status).toBe(503);
    expect(await talkAt(world, order.id)).toMatchObject({ answers: 1 });
    // The first try may have written it, whatever happens to the second.
    post.mockRejectedValueOnce(error);
    const doubt = await world.answer(url, "Done at last.", KEY);
    expect(reasonIn(doubt)).toMatch(/isn't known yet/);
    expect(await talkAt(world, order.id)).toMatchObject({ answers: 1 });
    expect((await world.answer(url, "Done at last.", KEY)).status).toBe(200);
    expect(under(world, order.id)).toHaveLength(1);
  });

  it("is found although it was deleted or the webhook paused since", async () => {
    const { world, url, order, id } = await asked();
    vi.spyOn(console, "warn").mockReturnValue();
    loseReply(world);
    await world.answer(url, "Done.", KEY);
    const [{ message_id }] = await requests(world);
    const [bucketId] = [...world.documents.keys()];
    const found = under(world, order.id)[0];
    expect(found.id).toBe(message_id);
    const real = world.current.api.findMessage.bind(world.current.api);
    vi.spyOn(world.current.api, "findMessage").mockImplementation(
      async (one) =>
        one === message_id
          ? ({ ...found, channelId: world.general, deleted: true } as never)
          : real(one),
    );
    await world.writer.execute(bucketId, "main", [
      MessageBucket.actions.deleteMessage({
        id: message_id,
        deletedAt: "2026-12-27T10:00:00.000Z",
      }),
    ] as never);
    await world.change(id, { paused: true });
    expect((await world.answer(url, "Done.", KEY)).status).toBe(200);
    expect(under(world, order.id)).toHaveLength(1);
  });
});

describe("an answer to somebody who is out by now", () => {
  it.each([
    [
      "banned",
      ({ world, current }: World) => {
        world.banned.add(CLEO);
        current.api.door.forget("team");
      },
    ],
    [
      "removed",
      ({ world }: World) => {
        const team = world.chats.get("team")!;
        const removed = actions.removeMember({ id: CLEO });
        world.chats.set("team", reducer(team, removed));
      },
    ],
  ])("is refused, and the service is told: %s", async (_how, happens) => {
    const world = await setUp();
    const { id } = await world.make({ who: "EVERYONE" });
    const hers = await world.post("@fleet fix it", { as: CLEO });
    const mine = await world.post("@fleet fix that", { as: BOB });
    const [toHer, toMe] = world.to.bodies().map(({ answerUrl }) => answerUrl);
    expect((await world.answer(toHer, "On it")).status).toBe(200);
    const onIt = under(world, hers.id)[0];
    happens(world);
    const next = await addressFor(world, id, onIt.id);
    for (const url of [toHer, next]) {
      const refused = await world.answer(url, "Done.");
      expect(refused.status).toBe(403);
      expect(reasonIn(refused)).toBe(
        "Whoever asked this isn't in the chat any more.",
      );
    }
    expect(under(world, onIt.id)).toEqual([]);
    expect(await talkAt(world, hers.id)).toMatchObject({ answers: 1 });
    expect((await world.answer(toMe, "Done.")).status).toBe(200);
    expect(under(world, mine.id)).toHaveLength(1);
  });
});

describe("the thirty answers", () => {
  it("count at the person's message, also for an answer to an answer", async () => {
    const { world, id, order, url } = await asked();
    const { answer, db } = world;
    await answer(url, "One");
    const first = under(world, order.id)[0];
    expect(await talkAt(world, first.id)).toMatchObject({
      ...{ kind: "ANSWER", counts_for: order.id, root_id: order.id },
    });
    const second = await addressFor(world, id, first.id);
    expect((await answer(second, "Two")).status).toBe(200);
    const two = under(world, first.id)[0];
    expect(await talkAt(world, two.id)).toMatchObject({ counts_for: order.id });
    // One that 1.18.6 wrote doesn't say what it counts for.
    await (
      await db()
    )
      .updateTable("outgoing_talks")
      .set({ counts_for: null })
      .where("message_id", "=", first.id)
      .execute();
    expect((await answer(second, "Three")).status).toBe(200);
    expect(await talkAt(world, order.id)).toMatchObject({ answers: 3 });
    expect(await talkAt(world, first.id)).toMatchObject({ answers: 0 });
    const third = await addressFor(world, id, two.id);
    for (let i = 4; i <= 30; i++) {
      const to = [url, second, third][i % 3];
      expect((await answer(to, `${i}`)).status).toBe(200);
    }
    for (const to of [url, second, third]) {
      const refused = await answer(to, "31", { "idempotency-key": "late" });
      expect(refused.status).toBe(403);
      expect(reasonIn(refused)).toMatch(/30 times/);
    }
    // Nothing of those is noted.
    expect(await requests(world)).toHaveLength(30);
    expect(await talkAt(world, order.id)).toMatchObject({ answers: 30 });
  });

  it("aren't overrun by many at once", async () => {
    const { world, url, order } = await asked();
    await (
      await world.db()
    )
      .updateTable("outgoing_talks")
      .set({ answers: 27 })
      .execute();
    const all = await Promise.all(
      Array.from({ length: 8 }, (_, i) => world.answer(url, `${i}`)),
    );
    const taken = all.filter(({ status }) => status === 200);
    const refused = all.filter(({ status }) => status === 403);
    expect([taken.length, refused.length]).toEqual([3, 5]);
    expect(under(world, order.id)).toHaveLength(3);
  });

  it("don't go to those that were never stored", async () => {
    const { world, url, order } = await asked();
    vi.spyOn(console, "warn").mockReturnValue();
    const deps = world.current.api.outgoing["deps"];
    const real = deps.post.bind(deps);
    const post = vi.spyOn(deps, "post");
    // One arrives although its sender was told that nobody knows.
    post.mockImplementationOnce(async (...args) => {
      await real(...args);
      throw new Error("it took too long");
    });
    await world.answer(url, "0", { "idempotency-key": "0" });
    for (let i = 1; i < 30; i++) {
      post.mockRejectedValueOnce(new Error("the archive drive isn't ready"));
      const lost = await world.answer(url, `${i}`, {
        "idempotency-key": `${i}`,
      });
      expect(lost.status).toBe(503);
    }
    // They may still be on their way: no final no.
    const soon = await world.answer(url, "Done.");
    expect(soon).toMatchObject({
      status: 503,
      headers: { "retry-after": "10" },
    });
    expect(reasonIn(soon)).toMatch(/isn't known yet/);
    await world.later(61_000);
    expect((await world.answer(url, "Done.")).status).toBe(200);
    expect(await talkAt(world, order.id)).toMatchObject({ answers: 2 });
    // One that lost its place comes once, and has a place again.
    for (let i = 0; i < 2; i++) {
      const { status } = await world.answer(url, "7", {
        "idempotency-key": "7",
      });
      expect(status).toBe(200);
    }
    expect(await talkAt(world, order.id)).toMatchObject({ answers: 3 });
    const texts = under(world, order.id).map(({ content }) => content);
    expect(texts).toEqual(["0", "Done.", "7"]);
    // And none when they are all taken by others meanwhile.
    await (
      await world.db()
    )
      .updateTable("outgoing_talks")
      .set({ answers: 30 })
      .where("message_id", "=", order.id)
      .execute();
    const late = await world.answer(url, "8", { "idempotency-key": "8" });
    expect(late.status).toBe(403);
    expect(under(world, order.id)).toHaveLength(3);
  });

  it("are of its own talks only", async () => {
    const { world, id, order } = await asked();
    const { make, post, answer, to } = world;
    const { id: build } = await make({ word: "build", who: "EVERYONE" });
    const lunch = await post("Lunch?");
    const theirs = await post("@build do it", { replyToId: order.id });
    expect(to.bodies()[1].bot.id).toBe(build);
    for (const messageId of [theirs.id, lunch.id]) {
      const { status } = await answer(await addressFor(world, id, messageId));
      expect(status).toBe(403);
      expect(under(world, messageId)).toEqual([]);
    }
    const own = await addressFor(world, build, theirs.id);
    expect((await answer(own)).status).toBe(200);
  });
});

/**
 * The note and whom it is for; the document it goes to; the message. The
 * delivery, its talk and the last result; that it is on its way; the end and
 * the last result; the 📨, or the note and where it goes; that the chat knows.
 */
const WRITES = { taken: 12, refused: 13 };

describe("a server that stops before or after any write", () => {
  it.each([
    ["with a key", true],
    ["without one", false],
  ])(
    "has an answer %s come once",
    { timeout: 120_000 },
    async (_how, keyed) => {
      const world = await setUp();
      vi.spyOn(console, "warn").mockReturnValue();
      await world.make({ who: "EVERYONE" });
      const writes = await atEveryWrite(1, async (power, where) => {
        await world.later(61_000);
        const order = await world.post("@fleet fix it", { as: CLEO });
        const url = world.to.bodies().at(-1)!.answerUrl;
        const headers: Record<string, string> = keyed
          ? { "idempotency-key": where.replaceAll(" ", "-") }
          : {};
        await world.restart(power);
        const first = await world.answer(url, where, headers);
        await world.restart();
        // Nobody asks again after a yes.
        if (keyed || first.status !== 200) {
          const { status } = await world.answer(url, where, headers);
          expect([where, status]).toEqual([where, 200]);
        }
        if (keyed) {
          const { status } = await world.answer(url, where, headers);
          expect([where, status]).toEqual([where, 200]);
        }
        const answers = under(world, order.id);
        expect(answers.map(({ content }) => content)).toEqual([where]);
        expect(await talkAt(world, order.id)).toMatchObject({ answers: 1 });
        expect(await talkAt(world, answers[0].id)).toMatchObject({
          ...{ kind: "ANSWER", counts_for: order.id },
        });
      });
      // The request, its place, its talk, where the message goes, the message,
      // and that it is there.
      expect(writes).toBe(6);
      const doubts = (await requests(world)).filter(
        ({ state }) => state === "WRITING",
      );
      // One without a key is forgotten when its message is there. Where that
      // got lost and nobody asked again, it stays for a week and does nothing.
      expect(doubts).toHaveLength(keyed ? 0 : 1);
    },
  );

  it.each([
    ["taken", [202]],
    ["refused", [404, 404]],
  ])(
    "has an order that is %s sent, and the chat told of it once",
    { timeout: 120_000 },
    async (how, statuses) => {
      const world = await setUp();
      vi.spyOn(console, "warn").mockReturnValue();
      const { id: webhookId } = await world.make({ who: "EVERYONE" });
      await world.post("The channel has a place for messages now");
      let sentAgain = 0;
      const writes = await atEveryWrite(1, async (power, where) => {
        await world.later(61_000);
        world.to.answers.push(...statuses);
        const before = world.to.got.length;
        await world.restart(power);
        const id = `${how}-${where.replaceAll(" ", "-")}`;
        const order = () => world.post(`@fleet ${where}`, { as: BOB, id });
        const isSent = await order().then(
          () => true,
          () => false,
        );
        await world.restart();
        // Its app sends it again until it knows that it is there, and only
        // then: from the moment it is stored, nobody helps.
        const isStored = world.messages().some((one) => one.id === id);
        if (!isSent && !isStored) {
          sentAgain++;
          await order();
        }
        await world.later(61_000);
        await world.later(61_000);
        world.to.answers.length = 0;
        const got = world.to.bodies().slice(before);
        expect([where, new Set(got.map((one) => one.delivery)).size]).toEqual([
          where,
          1,
        ]);
        const said = world.messages().filter((one) => one.id === id);
        expect(said).toHaveLength(1);
        const notes = under(world, id).map(({ content }) => content);
        if (how === "taken") {
          expect([where, said[0].reactions]).toEqual([
            where,
            [{ emoji: "📨", userIds: [`webhook:${webhookId}`] }],
          ]);
          expect(notes).toEqual([]);
        } else {
          expect([where, notes]).toEqual([
            where,
            ["This didn't arrive: the service didn't take it."],
          ]);
        }
        if (!isSent && !isStored) return;
        // An app that didn't hear of it sends it all the same.
        await order();
        expect(world.to.bodies().slice(before)).toHaveLength(got.length);
      });
      expect(writes).toBe(WRITES[how as keyof typeof WRITES]);
      expect(sentAgain).toBeGreaterThan(3);
      const waiting = await (
        await world.db()
      )
        .selectFrom("outgoing_deliveries")
        .select("id")
        .where("next_at", "is not", null)
        .execute();
      expect(waiting).toEqual([]);
    },
  );

  it("shows the 📨 later when that failed", async () => {
    const { world } = await asked();
    const warned = vi.spyOn(console, "warn").mockReturnValue();
    const react = vi.spyOn(world.current.api.outgoing["deps"], "react");
    react.mockRejectedValueOnce(new Error("the archive drive isn't ready"));
    const { id } = await world.post("@fleet go");
    expect(warned).toHaveBeenCalledOnce();
    for (let i = 0; i < 3; i++) await world.later(61_000);
    const { reactions } = world.messages().find((one) => one.id === id)!;
    expect(reactions).toMatchObject([{ emoji: "📨" }]);
    expect(react).toHaveBeenCalledTimes(2);
    expect(world.to.got).toHaveLength(2);
  });

  it("says nothing days later when nobody looked meanwhile", async () => {
    const { world, id } = await asked();
    vi.spyOn(console, "warn").mockReturnValue();
    const post = vi.spyOn(world.current.api.outgoing["deps"], "post");
    post.mockRejectedValueOnce(new Error("no documents"));
    world.to.answers.push(404);
    const order = await world.post("@fleet hi");
    await world.later(5 * 24 * 60 * 60_000);
    await world.later(61 * 60_000);
    expect(under(world, order.id)).toEqual([]);
    expect(post).toHaveBeenCalledOnce();
    expect((await world.deliveries(id))[0]).toMatchObject({ result: "FAILED" });
  });

  it("writes its note, whose id no member can take", async () => {
    const { world, id } = await asked();
    world.to.answers.push(503);
    const order = await world.post("@fleet deploy it");
    // All that a member can know: the webhook, the message and the delivery.
    const [{ id: delivery }] = await world.deliveries(id);
    for (const known of [delivery, order.id, id]) {
      for (const prefix of ["out-", "wh-"]) {
        const taken = `${prefix}${known as string}`;
        await expect(
          world.post("Nothing to see", { as: CLEO, id: taken }),
        ).rejects.toThrow("Only a bot can write with such an id.");
      }
    }
    world.to.answers.push(404);
    await world.later(21_000);
    expect(under(world, order.id).map(({ content }) => content)).toEqual([
      "This didn't arrive: the service didn't take it.",
    ]);
  });

  it("doesn't tell of a message that can't be told of for ever", async () => {
    const { world, id } = await asked();
    vi.spyOn(console, "warn").mockReturnValue();
    const post = vi.spyOn(world.current.api.outgoing["deps"], "post");
    post.mockRejectedValue(new Error("no documents"));
    world.to.answers.push(404);
    await world.post("@fleet hi", { as: ANN });
    for (let i = 0; i < 40; i++) await world.later(61 * 60_000);
    expect(post.mock.calls.length).toBeGreaterThan(20);
    expect(post.mock.calls.length).toBeLessThan(30);
    expect((await world.deliveries(id))[0]).toMatchObject({ result: "FAILED" });
  });
});
