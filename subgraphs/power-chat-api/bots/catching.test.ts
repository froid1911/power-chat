import { expect, it } from "vitest";
import { said, standIn, START } from "./stand-in.js";

const general = "general-id";
const hour = 3_600_000;
const ago = (hours: number) => ({ at: START - hours * hour });

async function ready() {
  const all = await standIn();
  const id = await all.make({}, [
    [general, "MENTIONED", true],
    ["help-id", "MENTIONED", true],
    ["ops-id", "MENTIONED", true],
  ]);
  const read = async (args: object[] = [{}], where = general) => {
    const answers: string[] = [];
    all.world.think = async ({ call }) => {
      for (const arg of args)
        answers.push(
          await call("catch_up", arg).catch((e: Error) => e.message),
        );
      return said("Done");
    };
    await all.ask(where, "cleo", "@Fred whats new since my last message?");
    return answers;
  };
  return { ...all, id, read };
}

it("looks past the hello and uses the asker's id, up to the question", async () => {
  const { write, read } = await ready();
  write(general, "cleo", "older", ago(4));
  write(general, "cleo", "I check the prices tonight. Bye", ago(3));
  for (let i = 0; i < 90; i++)
    write(general, "ann", `news ${i}`, ago(3 - (i + 1) / 31));
  write(general, "Cleo", "same name", ago(1));
  write(general, "cleo", "Hello hello", ago(1 / 60));
  write(
    general,
    "cleo",
    "A few hours out and thousands of messages",
    ago(1 / 60),
  );
  write(general, "ann", "too late", ago(-1));
  const [answer] = await read();
  expect(answer).toMatch(/2026-12-26T07:00.*about 3 hours ago.*Cleo/);
  expect(answer.match(/news \d+/g)).toEqual(
    Array.from({ length: 90 }, (_, i) => `news ${i}`),
  );
  expect(answer).toContain("Hello hello");
  // What they left with may hold a promise.
  expect(answer).toMatch(/first below[^]*I check the prices tonight/);
  expect(answer).not.toMatch(/older|too late|whats new/);
});

it("takes UTC days and moments, and refuses bad dates and future times", async () => {
  const { write, read } = await ready();
  write(general, "dan", "midnight", ago(10));
  write(general, "dan", "morning", ago(2));
  const [day, moment, future, ...bad] = await read(
    [
      "2026-12-26",
      "2026-12-26T08:00Z",
      "2026-12-27",
      "2026-02-30",
      "today",
      "2026-12-25T18:00",
      42,
      "",
    ].map((since) => ({ since })),
  );
  expect(day).toMatch(/asked for.*\n[^]*midnight[^]*morning/);
  expect(moment).toContain("morning");
  expect(moment).not.toContain("midnight");
  expect(future).toMatch(/future/);
  for (const error of bad) expect(error).toMatch(/UTC/);
});

it("defaults to here, or everywhere when asked directly", async () => {
  const { write, read, talk, id } = await ready();
  write("help-id", "cleo", "earlier visit", ago(5));
  write("help-id", "dan", "in help", ago(4));
  write(general, "dan", "in general", ago(2));
  const [here, all, help] = await read([
    {},
    { everywhere: true },
    { channel: "#help" },
  ]);
  expect(here).toMatch(/hasn't written.*\n[^]*in general/);
  expect(here).not.toContain("in help");
  expect(all).toMatch(/5 hours ago[^]*#help.*in help[^]*#general.*in general/);
  expect(help).toContain("in help");
  expect(help).not.toContain("in general");
  const [direct] = await read([{}], talk("cleo", id));
  expect(direct).toMatch(/in help[^]*in general/);
});

it("reads just the group by default", async () => {
  const { write, read, makeGroup, id, bots, by } = await ready();
  const group = makeGroup("group", "cleo", "ann", "dan");
  await bots.setChannel(by("ann"), id, group, "MENTIONED", true);
  write(group, "cleo", "leaving", ago(2));
  write(group, "dan", "group news", ago(1));
  write(general, "dan", "public news", ago(1));
  const [here] = await read([{}], group);
  expect(here).toMatch(/2 hours ago[^]*group news/);
  expect(here).not.toContain("public news");
});

it("learns neither words nor times outside its reach", async () => {
  const { write, read, bots, id, by } = await ready();
  await bots.setChannel(by("ann"), id, "help-id", "MENTIONED", false);
  write("ops-id", "cleo", "secret", ago(2));
  write("help-id", "cleo", "hidden", ago(3));
  write("help-id", "dan", "visible");
  const [all, none, denied] = await read([
    { everywhere: true },
    {},
    { channel: "ops" },
  ]);
  expect(denied).toMatch(/no such channel/);
  expect(all).toContain("visible");
  expect(all).not.toMatch(/secret|hidden|T0[78]:00|[23] hours ago/);
  expect(none).toMatch(/yesterday.*\n.*[Nn]o messages/);
});

it.each([0, 2])(
  "uses a job's last post or the past day (%i)",
  async (hours) => {
    const { write, bots, id, world } = await ready();
    write(general, "cleo", "ancient", ago(25));
    write(general, "dan", "earlier today", ago(4));
    write(general, "ann", "latest", ago(1));
    let answer = "";
    world.think = async ({ call }) => {
      answer = await call("catch_up");
      return said("Done");
    };
    await bots.startJob({
      id: "daily",
      botId: id,
      serverId: "team",
      channelId: general,
      conversationId: null,
      title: "News",
      task: "Catch up",
      askerId: "cleo",
      askerName: "Cleo",
      plannedAt: new Date(START).toISOString(),
      last: hours
        ? { at: new Date(ago(hours).at).toISOString(), text: "Previous" }
        : null,
    });
    await bots.settled();
    expect(answer).toContain("latest");
    expect(answer).not.toContain("ancient");
    expect(answer.includes("earlier today")).toBe(!hours);
  },
);

it.each([
  [400, 1],
  [453, 1],
  [400, 1000],
  [75, 1000],
])(
  "fits %i messages of length %i, shortening before dropping",
  async (count, size) => {
    const { write, read } = await ready();
    for (let i = 0; i < count; i++)
      write(general, "dan", `entry-${i} ${"x".repeat(size)}`);
    const [answer] = await read();
    expect(answer.length).toBeLessThanOrEqual(60000);
    const kept = answer.match(/entry-\d+/g) ?? [];
    expect(kept.at(-1)).toBe(`entry-${count - 1}`);
    if (size === 1 || count === 75)
      expect(kept).toHaveLength(Math.min(count, 400));
    else expect(kept.length).toBeLessThan(400);
    if (size > 1) expect(answer).toContain("…");
    if (kept.length < count) {
      expect(answer).toContain("There are older messages in that time");
      expect(answer).toMatch(/read_messages.*before/);
    } else expect(answer).not.toContain("read_messages");
  },
);

it("uses the trial user's messages in all readable channels, including a gap of exactly 30 minutes", async () => {
  const { write, bots, by, id, world, pass } = await ready();
  const last = write("help-id", "ann", "bye");
  write("help-id", "dan", "first");
  write(general, "dan", "after");
  pass(30 * 60_000 - 2000);
  let answer = "";
  world.think = async ({ call }) => {
    answer = await call("catch_up");
    return said("Done");
  };
  await bots.tryOut(by("ann"), id, "News?", null);
  expect(answer).toContain(last.createdAt);
  expect(answer).toMatch(
    /30 minutes ago.*Ann[^]*#help.*bye[^]*#help.*first[^]*#general.*after/,
  );
});
