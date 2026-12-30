/** What a program writes with its key: whose it is, whom it mentions, once. */
import { describe, expect, it, vi } from "vitest";
import { setUp, ANN, BOB, CLEO } from "../outgoing-stand-in.js";
import { atEveryWrite } from "../stand-in-db.js";
import { withKey, type WithKey } from "./stand-in.js";

const idOf = (reply: { body: Record<string, unknown> }) =>
  reply.body.id as string;
const contentOf = ({ messages }: WithKey, id: string) =>
  messages().find((one) => one.id === id)?.content;
const edit = (world: WithKey, id: string, text: string) =>
  world.call(["PATCH", `messages/${id}`], { text });
const talkAt = async ({ db }: WithKey, id: string) =>
  (await db())
    .selectFrom("outgoing_talks")
    .selectAll()
    .where("message_id", "=", id)
    .executeTakeFirst();

describe("a message by itself", () => {
  it("needs the scope for it, and answering doesn't", async () => {
    const world = await withKey({ scopes: [] });
    const order = await world.order();
    const refused = { status: 403, body: { code: "NO_SCOPE" } };
    expect(await world.say({ text: "Alert!" })).toMatchObject(refused);
    const other = await world.post("Hello", { as: BOB });
    expect(await world.say({ text: "Hi", replyToId: other.id })).toMatchObject(
      refused,
    );
    const answer = await world.say({ text: "Done.", replyToId: order.id });
    expect(answer).toMatchObject({
      status: 200,
      body: { channelId: world.general, replyToId: order.id, text: "Done." },
    });
    expect(await edit(world, idOf(answer), "All done.")).toMatchObject({
      status: 200,
    });
    await world.change(world.id, { scopes: ["messages:write"] });
    const own = await world.say({ text: "Alert!" });
    expect(own).toMatchObject({ status: 200 });
    await world.change(world.id, { scopes: [] });
    expect(await edit(world, idOf(own), "x")).toMatchObject(refused);
  });

  it("carries the bot's name, and opens no talk", async () => {
    const world = await withKey();
    const id = idOf(await world.say({ text: "The build is red" }));
    expect(world.messages()).toMatchObject([
      { id, authorId: `webhook:${world.id}`, authorName: "The fleet" },
    ]);
    expect(await talkAt(world, id)).toBeUndefined();
    await world.post("Why?", { as: CLEO, replyToId: id });
    expect(await world.take()).toEqual([]);
  });

  it("may reply to what is there in the same channel", async () => {
    const world = await withKey();
    const { id } = await world.post("Is it red?", { as: CLEO });
    const reply = await world.say({ text: "Yes", replyToId: id });
    expect(reply).toMatchObject({ status: 200, body: { replyToId: id } });
    expect(await talkAt(world, idOf(reply))).toBeUndefined();
  });

  it("starts nothing, whatever it says and whoever it mentions", async () => {
    const world = await withKey({
      scopes: ["messages:write", "messages:mention"],
    });
    await world.make({ word: "other", name: "Other", who: "EVERYONE" });
    const own = await world.say({ text: "@other @fleet @Robo do it" });
    await world.settled();
    await edit(world, idOf(own), "@other do it now");
    await world.settled();
    expect(world.to.got).toEqual([]);
    expect(await world.rows()).toEqual([]);
    expect(world.world.askedOfBots).not.toHaveBeenCalled();
  });

  it("has a text that a message can have", async () => {
    const world = await withKey();
    for (const text of ["", "  \n", "x".repeat(4001), 7, undefined]) {
      expect(await world.say({ text })).toMatchObject({
        ...{ status: 400, body: { code: "INVALID" } },
      });
    }
    expect(await world.say({ text: "x".repeat(4000) })).toMatchObject({
      status: 200,
    });
    for (const more of [{ channelId: 5 }, { replyToId: {} }]) {
      const reply = await world.say({ text: "x", ...more });
      expect(reply).toMatchObject({ status: 400 });
    }
  });

  it("has nothing in it that hides or turns text, as an answer has none", async () => {
    const world = await withKey();
    const said = await world.say({ text: "a\u0000b\u202Ec\nd" });
    expect(said.body.text).toBe("abc\nd");
    const changed = await edit(world, idOf(said), "x\u0000\u2066y");
    expect(changed.body.text).toBe("xy");
    expect(await world.say({ text: "\u202E" })).toMatchObject({ status: 400 });
  });
});

describe("an answer with a key", () => {
  it("is one like any other: in the talk, and among the thirty", async () => {
    const world = await withKey();
    const order = await world.order();
    const [{ body }] = await world.take();
    const first = await world.say({ text: "Which?", replyToId: order.id });
    expect(await talkAt(world, idOf(first))).toMatchObject({
      ...{ kind: "ANSWER", root_id: order.id, counts_for: order.id },
    });
    expect(await world.answer(body.answerUrl!, "This?")).toMatchObject({
      status: 200,
    });
    const said = await talkAt(world, order.id);
    expect(said).toMatchObject({ answers: 2 });
    // Whoever replies to it goes on with the talk.
    const replyToId = idOf(first);
    const reply = await world.post("The red one", { as: CLEO, replyToId });
    expect(await world.take()).toMatchObject([
      { body: { reason: "reply", conversation: order.id, isFollowUp: true } },
    ]);
    expect(reply.id).toBeTruthy();
    await (
      await world.db()
    )
      .updateTable("outgoing_talks")
      .set({ answers: 30 })
      .where("message_id", "=", order.id)
      .execute();
    const full = await world.say({ text: "One more", replyToId: order.id });
    expect(full).toMatchObject({ status: 403 });
    expect(full.body.message).toContain("30 times");
  });

  it("isn't taken when answers are off, or for another service's talk", async () => {
    const world = await withKey();
    const order = await world.order();
    await world.change(world.id, { answers: false });
    expect(await world.say({ text: "x", replyToId: order.id })).toMatchObject({
      ...{ status: 403, body: { code: "ANSWERS_OFF" } },
    });
    await world.make({ word: "other", name: "Other", who: "EVERYONE" });
    const theirs = await world.post("@other go", { as: CLEO });
    const reply = await world.say({ text: "Me too", replyToId: theirs.id });
    // It writes by itself then, and is no part of that talk.
    expect(reply).toMatchObject({ status: 200 });
    expect(await talkAt(world, idOf(reply))).toBeUndefined();
    expect(await talkAt(world, theirs.id)).toMatchObject({ answers: 0 });
  });

  it("goes to the channel of what it answers, and to no other", async () => {
    const world = await withKey();
    const channelIds = [world.general, `${world.general}-2`];
    await world.change(world.id, { channelIds });
    const order = await world.order();
    const reply = { text: "x", replyToId: order.id, channelId: channelIds[1] };
    expect(await world.say(reply)).toMatchObject({
      ...{ status: 403, body: { code: "REPLY_GONE" } },
    });
    expect(await talkAt(world, order.id)).toMatchObject({ answers: 0 });
  });
});

describe("whom a text mentions", () => {
  const TEXT = "@everyone @Bob look, and @here";
  const isHarmless = (text = "") => !/@(?:everyone|Bob|here)/.test(text);

  it("is nobody without the scope, whichever way it comes, also after an edit", async () => {
    const world = await withKey();
    const order = await world.order();
    const [{ body }] = await world.take();
    const own = idOf(await world.say({ text: TEXT }));
    const answer = idOf(await world.say({ text: TEXT, replyToId: order.id }));
    await world.answer(body.answerUrl!, TEXT);
    const all = world
      .messages()
      .filter(({ authorId }) => authorId.startsWith("webhook:"));
    expect(all).toHaveLength(3);
    expect(all.every(({ content }) => isHarmless(content))).toBe(true);
    for (const id of [own, answer]) {
      const plain = await edit(world, id, "Nothing");
      expect(plain).toMatchObject({ status: 200 });
      expect(await edit(world, id, `${TEXT}!`)).toMatchObject({ status: 200 });
      expect(contentOf(world, id)).toMatch(/!$/);
      expect(isHarmless(contentOf(world, id))).toBe(true);
    }
  });

  it("is whoever it names with the scope, until that is taken away", async () => {
    const world = await withKey({
      scopes: ["messages:write", "messages:mention"],
    });
    const id = idOf(await world.say({ text: TEXT }));
    expect(contentOf(world, id)).toBe(TEXT);
    await world.change(world.id, { scopes: ["messages:write"] });
    // The same text once more is another one now.
    await edit(world, id, TEXT);
    expect(isHarmless(contentOf(world, id))).toBe(true);
  });
});

describe("an edit", () => {
  it("is of its own messages, and of nothing else", async () => {
    const world = await withKey();
    const { id: other } = await world.make({ word: "other", name: "Other" });
    const { secret: key } = await world.makeKey(other);
    await world.change(other, { scopes: ["messages:write"] });
    const { general: channelId } = world;
    const theirs = await world.call(
      ["POST", "messages"],
      { channelId, text: "Theirs" },
      { key },
    );
    const person = await world.post("Mine", { as: BOB });
    const order = await world.order();
    await world.later(16 * 60_000);
    const [note] = world.under(order.id);
    expect(note).toMatchObject({ authorId: `webhook:${world.id}` });
    const deleted = idOf(await world.say({ text: "Gone soon" }));
    await world.ask("powerChatDelete", ANN, {
      ...{ serverId: "team", messageId: deleted, actorId: ANN },
    });
    const before = world.messages();
    for (const id of [
      ...[idOf(theirs), person.id, order.id, note.id, deleted, "nothing"],
    ]) {
      expect([id, await edit(world, id, "Changed")]).toMatchObject([
        id,
        { status: 404, body: { code: "NOT_FOUND" } },
      ]);
    }
    expect(world.messages()).toEqual(before);
  });

  it("changes the text and says that it did, and nothing twice", async () => {
    const world = await withKey();
    const id = idOf(await world.say({ text: "10 %" }));
    expect(await edit(world, id, "50 %")).toMatchObject({
      ...{ status: 200, body: { id, text: "50 %" } },
    });
    const [message] = world.messages();
    expect(message).toMatchObject({ content: "50 %" });
    expect(message.editedAt).not.toBeNull();
    world.writer.execute.mockClear();
    expect(await edit(world, id, "50 %")).toMatchObject({ status: 200 });
    expect(world.writer.execute).not.toHaveBeenCalled();
  });

  it.each([
    ["with a key", { "idempotency-key": "progress" }],
    ["without one", undefined],
  ])("finds a message %s that isn't listed yet", async (_how, headers) => {
    const world = await withKey();
    const id = idOf(await world.say({ text: "10 %" }, headers));
    await world.restart(undefined, true);
    expect(await edit(world, id, "50 %")).toMatchObject({ status: 200 });
    expect(contentOf(world, id)).toBe("50 %");
  });
});

describe("the same message sent again", () => {
  const headers = { "idempotency-key": "alert-1" };

  it("comes once, and the key is for nothing else", async () => {
    const world = await withKey();
    const first = await world.say({ text: "Alert" }, headers);
    const again = await world.say({ text: "Alert" }, headers);
    expect(again.body).toEqual(first.body);
    expect(world.messages()).toHaveLength(1);
    expect(await world.say({ text: "Another" }, headers)).toMatchObject({
      ...{ status: 409, body: { code: "CONFLICT" } },
    });
    const bad = { "idempotency-key": "with a space" };
    expect(await world.say({ text: "Alert" }, bad)).toMatchObject({
      status: 400,
    });
  });

  it("tells which message it was, also when its reply can't be opened", async () => {
    const world = await withKey();
    const first = await world.say({ text: "Alert" }, headers);
    // As after a new PH_WORKFLOWS_SECRETS_MASTER_KEY.
    await (
      await world.db()
    )
      .updateTable("write_requests")
      .set({ reply_sealed: "sealed before" })
      .execute();
    const again = await world.say({ text: "Alert" }, headers);
    expect([again.status, again.body]).toEqual([200, first.body]);
    expect(world.messages()).toHaveLength(1);
  });

  it.each([
    ["by itself", false],
    ["as an answer", true],
  ])(
    "comes once %s, wherever the server stops",
    async (_what, isAnswer) => {
      const world = await withKey();
      const writes = await atEveryWrite(1, async (power, where) => {
        await world.later(61_000);
        const replyToId = isAnswer ? (await world.order(where)).id : undefined;
        const key = { "idempotency-key": where.replaceAll(" ", "-") };
        const say = () => world.say({ text: where, replyToId }, key);
        await world.restart(power);
        await say().catch(() => undefined);
        await world.restart(undefined, true);
        const reply = await say();
        expect([where, reply.status]).toEqual([where, 200]);
        const all = world.messages().filter(({ content }) => content === where);
        expect([where, all.map(({ id }) => id)]).toEqual([
          ...[where, [idOf(reply)]],
        ]);
        if (replyToId) {
          expect(await talkAt(world, replyToId)).toMatchObject({ answers: 1 });
        }
      });
      expect(writes).toBeGreaterThan(3);
    },
    300_000,
  );
});

describe("the limits", () => {
  it("are 60 a minute for a bot, edits and answers too, and others go on", async () => {
    const world = await withKey();
    const { id: other } = await world.make({ word: "other", name: "Other" });
    const { secret: key } = await world.makeKey(other);
    await world.change(other, { scopes: ["messages:write"] });
    const id = idOf(await world.say({ text: "0" }));
    for (let i = 1; i < 60; i++) {
      const reply = await (i % 2
        ? edit(world, id, `${i}`)
        : world.say({ text: `${i}` }));
      expect(reply).toMatchObject({ status: 200 });
    }
    for (const reply of [
      await world.say({ text: "more" }),
      await edit(world, id, "more"),
    ]) {
      expect(reply).toMatchObject({ status: 429, body: { code: "TOO_MANY" } });
      expect(reply.headers.get("retry-after")).toBe("10");
    }
    const { general: channelId } = world;
    const theirs = { channelId, text: "Still here" };
    expect(
      await world.call(["POST", "messages"], theirs, { key }),
    ).toMatchObject({ status: 200 });
    await world.later(61_000);
    expect(await world.say({ text: "again" })).toMatchObject({ status: 200 });
  });

  it("are a line for each chat, so that a slow one holds up no other", async () => {
    const { current } = await setUp();
    const { lines } = current.api.outgoing["answering"] as unknown as {
      lines: { of(id: string): { join: typeof join; isFull: boolean } };
    };
    const join = <T>(task: () => Promise<T>) => task();
    let finish!: () => void;
    const slow = lines
      .of("a")
      .join(() => new Promise<void>((resolve) => (finish = resolve)));
    for (let i = 1; i < 20; i++) {
      void lines.of("a").join(() => Promise.resolve());
    }
    expect(lines.of("a").isFull).toBe(true);
    expect(lines.of("b").isFull).toBe(false);
    expect(await lines.of("b").join(() => Promise.resolve("done"))).toBe(
      "done",
    );
    finish();
    await slow;
    await vi.waitFor(() => expect(lines.of("a").isFull).toBe(false));
  });
});
