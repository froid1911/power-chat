import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cache } from "../core/cache.js";
import { setUp } from "../outgoing-stand-in.js";
import { Allowance } from "./allowance.js";

const CLEO = `0x${"c".repeat(40)}`;

describe("how much one person writes in a while", () => {
  it("is a lot at once, then one more whenever there is room again", () => {
    const allowance = new Allowance(3, 1_000);
    const takes = (at: number, who = "ann") => allowance.take(who, at);
    expect([takes(0), takes(0), takes(0)]).toEqual([0, 0, 0]);
    expect(takes(0)).toBe(1_000);
    // Asking takes nothing, and the answer is exact.
    expect(takes(400)).toBe(600);
    expect(takes(1_000)).toBe(0);
    expect(takes(1_000)).toBe(1_000);
    // Someone else has their own.
    expect(takes(1_000, "bob")).toBe(0);
    // It doesn't add up beyond what may come at once.
    const later = [1, 2, 3, 4].map(() => takes(3_600_000));
    expect(later).toEqual([0, 0, 0, 1_000]);
    // The clock was set back.
    expect(takes(0)).toBe(1_000);
    expect(takes(1_000)).toBe(0);
  });

  it("is remembered for the latest people only", () => {
    const allowance = new Allowance(1, 1_000);
    for (let i = 0; i < 10_000; i++) allowance.take(`guest-${i}`, 0);
    const { size } = (allowance as unknown as { people: Map<string, unknown> })
      .people;
    expect(size).toBe(2_000);
    expect(allowance.take("guest-9999", 0)).toBe(1_000);
  });
});

describe("in the chat", () => {
  let now = Date.parse("2026-12-31T10:00:00.000Z");
  beforeEach(() => {
    cache().allowances = undefined;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    vi.spyOn(console, "warn").mockReturnValue();
  });
  afterEach(() => vi.restoreAllMocks());

  it("takes sixty messages at once, and then tells an app when to come back", async () => {
    const world = await setUp();
    const send = (n: number) =>
      world.post(`message ${n}`, { id: `message-${n}` });
    for (let n = 1; n <= 60; n++) await send(n);
    expect(world.messages()).toHaveLength(60);
    // An app from before this one sends it again after this code, and no other.
    await expect(send(61)).rejects.toMatchObject({
      message: "That was a lot at once. Try again in a moment.",
      extensions: { code: "INTERNAL_SERVER_ERROR", retryAfterMs: 1_000 },
    });
    expect(world.messages()).toHaveLength(60);
    // One whose answer got lost is there already, and takes no room.
    expect(await send(60)).toMatchObject({ id: "message-60" });
    await world.post("Hello", { as: CLEO });
    now += 1_000;
    await send(61);
    await expect(send(62)).rejects.toThrow("a lot at once");
    expect(world.messages().at(-1)?.content).toBe("message 61");
  });

  it("leaves out what bots write, and what else isn't a person's", async () => {
    const world = await setUp();
    await world.make({ who: "EVERYONE" });
    await world.post("@fleet fix it");
    const url = world.to.bodies()[0].answerUrl;
    for (let n = 2; n <= 60; n++) await world.post(`message ${n}`);
    await expect(world.post("one more")).rejects.toThrow("a lot at once");
    await world.answer(url, "All done");
    expect(world.messages().at(-1)?.content).toBe("All done");
  });

  it("counts reactions apart from messages, and refuses them in plain words", async () => {
    const world = await setUp();
    const { id: messageId } = await world.post("Lunch?");
    const react = (n: number) =>
      world.ask("powerChatReact", CLEO, {
        ...{ serverId: "team", messageId, emoji: "👍", userId: CLEO },
        add: n % 2 === 0,
      });
    for (let n = 0; n < 100; n++) await react(n);
    await expect(react(100)).rejects.toMatchObject({
      message: "That was a lot at once. Try again in a moment.",
      extensions: { code: "TOO_MUCH_AT_ONCE", retryAfterMs: 500 },
    });
    await world.post("I'm in", { as: CLEO });
  });

  it("counts edits and deletions together", async () => {
    const world = await setUp();
    const { id: messageId } = await world.post("Lunch?");
    const given = { serverId: "team", messageId, actorId: CLEO };
    const mine = await world.post("Mine", { as: CLEO });
    const edit = (n: number) =>
      world.ask("powerChatEdit", CLEO, {
        ...{ ...given, messageId: mine.id, content: `Mine ${n}` },
      });
    // What isn't allowed takes no room.
    await expect(world.ask("powerChatDelete", CLEO, given)).rejects.toThrow();
    for (let n = 1; n <= 60; n++) await edit(n);
    const refusal = { extensions: { code: "TOO_MUCH_AT_ONCE" } };
    await expect(edit(61)).rejects.toMatchObject(refusal);
    await expect(
      world.ask("powerChatDelete", CLEO, { ...given, messageId: mine.id }),
    ).rejects.toMatchObject(refusal);
    expect(world.messages().at(-1)).toMatchObject({
      ...{ content: "Mine 60", deleted: false },
    });
  });
});
