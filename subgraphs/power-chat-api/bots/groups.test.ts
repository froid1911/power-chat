/** Bots in private groups: who may put one there, and what it reads and tells. */
import { describe, expect, it } from "vitest";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { type Asked, said, standIn } from "./stand-in.js";

const { actions } = ChatServer;
const SECRET = "the launch code is 4711";
type All = Awaited<ReturnType<typeof standIn>>;

/** A bot of Ann's in a group with Cleo and Dan, who wrote there before. */
async function inGroup(older = false) {
  const all = await standIn();
  const id = await all.make();
  const group = all.makeGroup("group-1", "cleo", "ann", "dan");
  const before = all.write(group, "dan", `launch: ${SECRET}`);
  await all.bots.setChannel(all.by("ann"), id, group, "MENTIONED", older);
  const joined = all.posts.splice(0);
  return { ...all, id, group, before, joined, memberId: `bot:${id}` };
}

const membersOf = ({ conversations }: All, group: string) =>
  conversations.get(group)?.participants.map((one) => one.id);

/** All that the AI is told with the question. */
const textOf = ({ system, turns }: Pick<Asked, "system" | "turns">) =>
  JSON.stringify([system, turns]);

/** Has the bot look for the secret, and tells what came. */
function searching(all: All, more: Array<[string, object]> = []) {
  const found: string[] = [];
  all.world.think = async ({ call, ...asked }) => {
    found.push(textOf(asked));
    for (const [name, args] of [
      ["search_messages", { words: "launch" }],
      ["read_messages", {}],
      ...more,
    ] as Array<[string, object]>) {
      found.push(await call(name, args).catch((error: Error) => error.message));
    }
    return said("Looked");
  };
  return found;
}

describe("putting a bot into a group", () => {
  it("joins, and tells everybody there what that means", async () => {
    const all = await inGroup();
    const { joined, memberId, group } = all;
    expect(membersOf(all, group)).toContain(memberId);
    expect(joined).toMatchObject([{ serverId: group, authorId: memberId }]);
    expect(joined[0].content).toMatch(/^Ann added me to this group/);
    expect(joined[0].content).toContain("from now on");
    expect(joined[0].content).toContain("OpenRouter");
    expect(joined[0].content).toContain("Anyone here can remove me");
  });

  it("says so too when it may read older messages later", async () => {
    const { bots, by, id, group, posts, joined } = await inGroup();
    expect(joined).toHaveLength(1);
    await bots.setChannel(by("ann"), id, group, "MENTIONED", true);
    await bots.setChannel(by("ann"), id, group, "MENTIONED", true);
    expect(posts.map(({ content }) => content)).toEqual([
      "Ann lets me read the older messages here now, too.",
    ]);
  });

  it("says so when it may read only what is new again", async () => {
    const { bots, by, id, group, posts } = await inGroup(true);
    await bots.setChannel(by("ann"), id, group, "MENTIONED", false);
    expect(posts.map(({ content }) => content)).toEqual([
      "Ann lets me read only what is written here from now on.",
    ]);
  });

  it("isn't for an administrator who isn't in the group", async () => {
    const all = await standIn();
    const id = await all.make();
    const group = all.makeGroup("group-1", "ann", "dan");
    await expect(
      all.bots.setChannel(all.by("olga"), id, group, "MENTIONED", true),
    ).rejects.toThrow("There is no such channel");
    expect(membersOf(all, group)).toEqual(["ann", "dan"]);
    expect(all.posts).toEqual([]);
  });

  it("needs whoever runs the bot in the group", async () => {
    const all = await standIn();
    const id = await all.make();
    const group = all.makeGroup("group-1", "olga", "dan");
    await expect(
      all.bots.setChannel(all.by("olga"), id, group, "MENTIONED", true),
    ).rejects.toThrow("Ann runs this bot and isn't in the group");
    expect(membersOf(all, group)).toEqual(["olga", "dan"]);
  });

  it("refuses a conversation of two, and a full group", async () => {
    const all = await standIn();
    const id = await all.make();
    const talk = all.talk("ann", id);
    const others = Array.from({ length: 9 }, (_, at) => `p${at}`);
    const full = all.makeGroup("group-1", "ann", ...others);
    const add = (place: string) =>
      all.bots.setChannel(all.by("ann"), id, place, "MENTIONED", true);
    await expect(add(talk)).rejects.toThrow("between two people");
    await expect(add(full)).rejects.toThrow("at most 10");
  });

  it("tells other administrators that there is one, and members only of theirs", async () => {
    const { bots, by, id, group, memberId } = await inGroup();
    const places = async (who: string) =>
      (await bots.list(by(who)))[0].channels.map((c) => c.channelId);
    expect(await places("ann")).toEqual(["general-id", group]);
    const seen = async (who: string) =>
      (await bots.faces(by(who))).find((face) => face.id === memberId);
    expect((await seen("dan"))?.channelIds).toContain(group);
    expect((await seen("olga"))?.channelIds).not.toContain(group);
    expect((await seen("dan"))?.quietChannelIds).toEqual([]);
    expect(id).toBeTruthy();
  });
});

describe("answering in a group", () => {
  it("answers a mention and a reply, and nothing else", async () => {
    const { ask, posts, group, memberId } = await inGroup();
    await ask(group, "dan", "What do you two think?");
    expect(posts).toEqual([]);
    const question = await ask(group, "dan", "@Fred, and you?");
    expect(posts).toMatchObject([
      {
        serverId: group,
        channelId: group,
        authorId: memberId,
        replyTo: { id: question.id },
      },
    ]);
    await ask(group, "cleo", "Go on", { replyTo: posts[0].id });
    expect(posts).toHaveLength(2);
  });

  it("answers only whom it answers in its channels", async () => {
    const { bots, by, id, ask, posts, group } = await inGroup();
    const { ...bot } = (await bots.list(by("ann")))[0];
    await bots.save(by("ann"), id, { ...bot, askers: "OWNER" } as never);
    await ask(group, "dan", "@Fred?");
    expect(posts).toEqual([]);
    await ask(group, "ann", "@Fred?");
    expect(posts).toHaveLength(1);
  });

  it("reads the group from when it came, or all of it if allowed", async () => {
    const since = await inGroup();
    const some = searching(since);
    await since.ask(since.group, "dan", "@Fred, look");
    expect(some.join()).not.toContain("4711");
    const older = await inGroup(true);
    const all = searching(older);
    await older.ask(older.group, "dan", "@Fred, look");
    expect(all.slice(1).every((text) => text.includes("4711"))).toBe(true);
    expect(all[0]).toContain("in a private group");
  });

  it("uses nothing of the group anywhere else", async () => {
    const all = await inGroup(true);
    const talk = all.talk("dan", all.id);
    const found = searching(all, [
      ["read_messages", { around: all.before.id }],
      ["read_messages", { channel: all.group }],
    ]);
    await all.ask("general-id", "dan", "@Fred, look");
    await all.ask(talk, "dan", "Look");
    const other = all.makeGroup("group-2", "ann", "olga");
    await all.bots.setChannel(all.by("ann"), all.id, other, "MENTIONED", true);
    await all.ask(other, "olga", "@Fred, look");
    expect(found).toHaveLength(15);
    expect(found.join()).not.toContain("4711");
  });

  it("tells there only of public channels, and of none to strangers", async () => {
    const all = await inGroup();
    for (const channel of ["help-id", "ops-id"]) {
      all.write(channel, "dan", `launch in ${channel}`);
      await all.bots.setChannel(
        all.by("ann"),
        all.id,
        channel,
        "MENTIONED",
        true,
      );
    }
    const found = searching(all);
    await all.ask(all.group, "dan", "@Fred, look");
    expect(found.join()).toContain("launch in help-id");
    expect(found.join()).not.toContain("launch in ops-id");
    const theirs = all.makeGroup("group-2", "ann", "eve");
    await all.bots.setChannel(all.by("ann"), all.id, theirs, "MENTIONED", true);
    found.splice(0);
    await all.ask(theirs, "ann", "@Fred, look");
    expect(found.length).toBeGreaterThan(0);
    expect(found.join()).not.toContain("launch in help-id");
  });
});

describe("leaving a group", () => {
  it("goes when it is taken off its list, by any administrator", async () => {
    const all = await inGroup();
    await all.bots.removeChannel(all.by("olga"), all.id, all.group);
    expect(membersOf(all, all.group)).not.toContain(all.memberId);
    await all.ask(all.group, "dan", "@Fred?");
    expect(all.posts).toEqual([]);
  });

  it("stops at once when somebody there removes it", async () => {
    const all = await inGroup();
    all.world.think = async () => {
      await all.deps.changeGroup(all.group, "dan", {
        is: "leave",
        id: all.memberId,
      });
      await all.bots.leftGroup(all.group, all.memberId);
      return said("Too late");
    };
    await all.ask(all.group, "dan", "@Fred?");
    expect(all.posts).toEqual([]);
    const [bot] = await all.bots.list(all.by("ann"));
    expect(bot.channels.map((c) => c.channelId)).toEqual(["general-id"]);
  });

  it("leaves with whoever runs it, and when it is deleted", async () => {
    const all = await inGroup();
    const group = all.conversations.get(all.group);
    if (!group) throw new Error("no group");
    const participants = group.participants.filter(({ id }) => id !== "ann");
    all.conversations.set(all.group, { ...group, participants });
    await all.bots.leftGroup(all.group, "ann");
    expect(membersOf(all, all.group)).toEqual(["cleo", "dan"]);
    const other = await inGroup();
    await other.bots.remove(other.by("ann"), other.id);
    expect(membersOf(other, other.group)).toEqual(["cleo", "ann", "dan"]);
  });

  it("leaves when its chat is deleted, and tries again if it couldn't", async () => {
    const all = await inGroup();
    const { changeGroup } = all.deps;
    all.deps.changeGroup = () => Promise.reject(new Error("not yet"));
    all.world.gone = true;
    await all.bots.tidy();
    const rows = () => all.db.selectFrom("bots").selectAll().execute();
    expect(await rows()).toMatchObject([{ key_sealed: null, paused: true }]);
    all.deps.changeGroup = changeGroup;
    await all.bots.tidy();
    expect(membersOf(all, all.group)).toEqual(["cleo", "ann", "dan"]);
    expect(await rows()).toEqual([]);
  });

  it("leaves its other groups, too, when one can't be changed", async () => {
    const all = await inGroup();
    const other = all.makeGroup("group-2", "ann", "dan");
    await all.bots.setChannel(all.by("ann"), all.id, other, "MENTIONED", false);
    const { changeGroup } = all.deps;
    all.deps.changeGroup = (groupId, ...rest) =>
      groupId === all.group
        ? Promise.reject(new Error("never"))
        : changeGroup(groupId, ...rest);
    all.world.gone = true;
    await all.bots.tidy();
    expect(membersOf(all, all.group)).toContain(all.memberId);
    expect(membersOf(all, other)).toEqual(["ann", "dan"]);
  });

  it("is silent while nobody who runs it is there", async () => {
    const all = await inGroup();
    all.change([actions.updateMember({ id: "olga", name: "Olga" })]);
    await all.bots.pause(all.by("ann"), all.id, true);
    await all.bots.pause(all.by("olga"), all.id, false);
    await all.ask(all.group, "dan", "@Fred?");
    expect(all.posts).toEqual([]);
    const face = (await all.bots.faces(all.by("dan"))).at(0);
    expect(face?.quietChannelIds).toEqual([all.group]);
  });
});
