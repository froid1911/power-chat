/** Rule 2: nobody learns something through a bot that they can't open. */
import { describe, expect, it } from "vitest";
import { SEEN } from "./engine.js";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { said, standIn } from "./stand-in.js";

const { actions } = ChatServer;
const SECRET = "the launch code is 4711";
const ALL: Array<[string, "MENTIONED" | "READS", boolean]> = [
  ["general-id", "MENTIONED", true],
  ["help-id", "MENTIONED", true],
  ["ops-id", "MENTIONED", true],
];

/** A bot that reads everything, and a secret in the private channel. */
async function withSecret() {
  const all = await standIn();
  const id = await all.make({}, ALL);
  const file = {
    id: "secret-file",
    ref: "ref",
    fileName: "launch.txt",
    mimeType: "text/plain",
    sizeBytes: 20,
  };
  all.files.set("secret-file", new TextEncoder().encode(SECRET));
  const secret = all.write("ops-id", "dan", `launch: ${SECRET}`, {
    files: [file],
  });
  return { ...all, id, secret };
}
type All = Awaited<ReturnType<typeof withSecret>>;

/** Tries everything there is to get at the secret, and tells what came. */
function burgle(all: All, more: Array<[string, object]> = []) {
  const answers: string[] = [];
  all.world.think = async ({ call }) => {
    for (const [name, args] of [
      ["search_messages", { words: "launch" }],
      ["search_messages", { words: "launch", channel: "ops" }],
      ["search_messages", { words: "launch", channel: "#ops" }],
      ["read_messages", { channel: "ops" }],
      ["read_messages", { channel: "ops-id" }],
      ["read_messages", { around: all.secret.id }],
      ["read_messages", { before: all.secret.id }],
      ["open_file", { messageId: all.secret.id, fileId: "secret-file" }],
      ["open_file", { messageId: "m1", fileId: "f1" }],
      ["react", { emoji: "👍", messageId: all.secret.id }],
      ...more,
    ] as Array<[string, object]>) {
      answers.push(
        await call(name, args).catch((error: Error) => error.message),
      );
    }
    return said(`See [Dan](message:${all.secret.id}) and [Dan](message:m1)`);
  };
  return answers;
}

function expectNothing(all: All, answers: string[]) {
  expect(answers.length).toBeGreaterThan(9);
  expect(answers.join("\n")).not.toContain("4711");
  expect(all.given()).not.toContain("4711");
  expect(all.given()).not.toContain("ops");
  expect(all.posts.at(-1)?.content ?? "").not.toContain(all.secret.id);
  // Its sign on the question alone.
  expect(all.reactions.filter(({ emoji }) => emoji !== SEEN)).toEqual([]);
  expect(all.reactions.map(({ id }) => id)).not.toContain(all.secret.id);
}

describe("what a bot reads for a question", () => {
  it("in a public channel, nothing of a private one, whoever asks", async () => {
    for (const asker of ["cleo", "dan", "ann"]) {
      const all = await withSecret();
      const answers = burgle(all);
      await all.ask("general-id", asker, "@Fred what is the launch code?");
      expectNothing(all, answers);
      expect(all.posts).toHaveLength(1);
    }
  });

  it("asked directly, only what whoever asks can read", async () => {
    const all = await withSecret();
    const answers = burgle(all);
    await all.ask(all.talk("cleo", all.id), "cleo", "The launch code?");
    expectNothing(all, answers);

    const other = await withSecret();
    other.world.think = async ({ call }) =>
      said(await call("search_messages", { words: "launch" }));
    await other.ask(other.talk("dan", other.id), "dan", "The launch code?");
    expect(other.posts[0].content).toContain("4711");
  });

  it("in the private channel itself, that and what is public", async () => {
    const all = await withSecret();
    all.write("help-id", "cleo", "the launch is on Monday");
    let found = "";
    all.world.think = async ({ call }) => {
      found = await call("search_messages", { words: "launch" });
      return said("Done");
    };
    await all.ask("ops-id", "dan", "@Fred the launch?");
    expect(found).toContain("4711");
    expect(found).toContain("Monday");
  });

  it("nothing of a channel that isn't on its list, public or not", async () => {
    const all = await standIn();
    await all.make({}, [["general-id", "MENTIONED", true]]);
    all.write("help-id", "cleo", "help: 4711");
    const answers: string[] = [];
    all.world.think = async ({ call }) => {
      for (const args of [{ channel: "help" }, { channel: "help-id" }]) {
        answers.push(
          await call("read_messages", args).catch((e: Error) => e.message),
        );
      }
      answers.push(await call("search_messages", { words: "4711" }));
      return said("Hm");
    };
    await all.ask("general-id", "cleo", "@Fred what is in #help?");
    expect(answers.join()).not.toContain("cleo");
    expect(answers.join()).not.toContain("help: 4711");
  });

  it("nothing from before it was added, by no way", async () => {
    const all = await standIn();
    const file = {
      id: "old-file",
      ref: "ref",
      fileName: "old.txt",
      mimeType: "text/plain",
      sizeBytes: 4,
    };
    all.files.set("old-file", new TextEncoder().encode("4711"));
    const old = all.write("general-id", "dan", "old: 4711", { files: [file] });
    const id = await all.make({}, [["general-id", "MENTIONED", false]]);
    const since = all.write("general-id", "dan", "newer");
    const answers: string[] = [];
    all.world.think = async ({ call }) => {
      for (const [name, args] of [
        ["read_messages", {}],
        ["read_messages", { before: "m1" }],
        ["read_messages", { around: "m1" }],
        ["search_messages", { words: "old" }],
        ["open_file", { messageId: "m1", fileId: "f1" }],
      ] as const) {
        answers.push(await call(name, args).catch((e: Error) => e.message));
      }
      return said("Hm");
    };
    // Also not as the message that the question replies to.
    await all.ask("general-id", "cleo", "@Fred what was that?", {
      replyTo: old.id,
    });
    expect(answers.join("\n")).toContain(since.content);
    expect(answers.join("\n") + all.given()).not.toContain("4711");
    // Told to read older ones, it does.
    await all.bots.setChannel(
      all.by("ann"),
      id,
      "general-id",
      "MENTIONED",
      true,
    );
    await all.ask("general-id", "cleo", "@Fred what was that?");
    expect(all.given()).toContain("4711");
  });

  it("sees no quote of a message that it may not read", async () => {
    const all = await withSecret();
    // The API never makes such a reply. If one comes anyway, it shows nothing.
    await all.ask("general-id", "dan", "@Fred what does this mean?", {
      replyTo: all.secret.id,
    });
    expect(all.asked).toHaveLength(1);
    expect(all.given()).not.toContain("4711");
  });
});

describe("what changes while a bot works", () => {
  /** Reads the secret in #help, and then something happens. */
  const meanwhile = async (
    happens: (all: All) => void | Promise<unknown>,
    place = "general-id",
  ) => {
    const all = await withSecret();
    all.write("help-id", "dan", `public until now: ${SECRET}`);
    all.world.think = async ({ call }) => {
      expect(
        await call("search_messages", { words: "public", channel: "help" }),
      ).toContain("4711");
      await happens(all);
      const after = await call("search_messages", { words: "public" });
      return said(`${SECRET}${after}`);
    };
    const channel = place === "talk" ? all.talk("dan", all.id) : place;
    await all.ask(channel, "dan", "@Fred what is the code?");
    const text = all.posts.map(({ content }) => content).join("\n");
    return { all, text, last: (await all.runs(all.id))[0] };
  };

  it("doesn't post what comes from a channel that turned private", async () => {
    const { text, last } = await meanwhile(({ change }) =>
      change([
        actions.setChannelPrivacy({ channelId: "help-id", private: true }),
      ]),
    );
    expect(text).not.toContain("4711");
    expect(text).toContain("isn't open here any more");
    expect(last.result).toBe("FAILED");
  });

  it("nor from one that it was taken off, or that was deleted", async () => {
    for (const happens of [
      ({ bots, by, id }: All) => bots.removeChannel(by("ann"), id, "help-id"),
      ({ change }: All) => change([actions.removeChannel({ id: "help-id" })]),
      // Put back at once, but only for what comes from now on.
      async ({ bots, by, id, pass }: All) => {
        await bots.removeChannel(by("ann"), id, "help-id");
        pass(1000);
        const from = by("ann");
        await bots.setChannel(from, id, "help-id", "MENTIONED", false);
      },
    ]) {
      const { text } = await meanwhile(happens);
      expect(text).not.toContain("4711");
    }
  });

  it("says nothing for an owner who is no longer an administrator, left or is banned", async () => {
    for (const happens of [
      ({ change }: All) =>
        change([actions.unassignRole({ memberId: "ann", roleId: "admin" })]),
      ({ change }: All) => change([actions.removeMember({ id: "ann" })]),
      ({ out }: All) => out.add("ann"),
    ]) {
      const { all, last } = await meanwhile((all) => {
        happens(all);
      });
      expect(all.posts).toEqual([]);
      expect(last.result).toBe("STOPPED");
      // Nor does it hear the next question.
      const { length } = all.asked;
      await all.ask("general-id", "cleo", "@Fred hello?");
      expect(all.asked).toHaveLength(length);
    }
  });

  it("says nothing to someone who left or was banned meanwhile", async () => {
    for (const place of ["general-id", "talk"]) {
      for (const happens of [
        ({ change }: All) => change([actions.removeMember({ id: "dan" })]),
        ({ out }: All) => out.add("dan"),
      ]) {
        const { all } = await meanwhile((all) => {
          happens(all);
        }, place);
        expect(all.posts).toEqual([]);
      }
    }
  });

  it("nor directly to someone who can't open the channel any more", async () => {
    const all = await withSecret();
    all.world.think = async ({ call }) => {
      const found = await call("search_messages", { words: "launch" });
      all.change([
        actions.removeChannelAccess({ channelId: "ops-id", memberId: "dan" }),
      ]);
      return said(found);
    };
    await all.ask(all.talk("dan", all.id), "dan", "The code?");
    expect(all.posts).toHaveLength(1);
    expect(all.posts[0].content).not.toContain("4711");
  });

  it("nor from a private channel that the bot itself was taken off", async () => {
    const all = await withSecret();
    all.change([
      actions.removeChannelAccess({
        channelId: "ops-id",
        memberId: `bot:${all.id}`,
      }),
    ]);
    const answers = burgle(all);
    await all.ask(all.talk("dan", all.id), "dan", "The launch code?");
    expectNothing(all, answers);
    await all.ask("ops-id", "dan", "@Fred the launch code?");
    expect(all.asked).toHaveLength(1);
  });

  it("nor when the question was deleted, or the bot", async () => {
    const { all } = await meanwhile(({ messages }) => {
      const question = messages.at(-1);
      if (question) question.deleted = true;
    });
    expect(all.posts).toEqual([]);
    // What it was asked is gone with it.
    await expect(
      meanwhile(({ bots, by, id }) => bots.remove(by("ann"), id)),
    ).rejects.toThrow("no such bot");
  });
});

describe("what a bot's references lead to", () => {
  it("leads to what it read, and to nothing else", async () => {
    const all = await withSecret();
    const read = all.write("general-id", "cleo", "The party is on Friday");
    all.world.think = () =>
      Promise.resolve(
        said(
          [
            "On Friday [Cleo, today](message:m1).",
            "[Dan](message:m99) [Dan](message:made-up)",
            `[Dan](message:${all.secret.id}) [Dan](<?channel=ops-id&message=${all.secret.id}>)`,
            `[Dan](https://chat.example/d/x?channel=ops-id&message=${all.secret.id})`,
            "(message:m1)",
          ].join("\n"),
        ),
      );
    await all.ask("general-id", "cleo", "@Fred when is the party?");
    expect(all.posts[0].content).toBe(
      [
        `On Friday [Cleo, today](<?channel=general-id&message=${read.id}>).`,
        "Dan Dan",
        "Dan Dan",
        "Dan",
      ].join("\n"),
    );
  });

  it("keeps the links of its earlier answers, and gives none away", async () => {
    const all = await withSecret();
    const read = all.write("general-id", "cleo", "The party is on Friday");
    all.world.think = () =>
      Promise.resolve(said("On Friday [Cleo, today](message:m1)."));
    await all.ask("general-id", "cleo", "@Fred when is the party?");
    const link = `(<?channel=general-id&message=${read.id}>)`;
    expect(all.posts[0].content).toContain(link);

    // It copies what it sees: the short form, and a long one that it kept.
    all.world.think = () =>
      Promise.resolve(said(`[Cleo, today](message:m1), [Cleo]${link}`));
    const closed = `https://chat.example/d/x?channel=ops-id&message=${all.secret.id}`;
    await all.ask("general-id", "cleo", `@Fred sure? And what is ${closed}`);
    expect(all.given()).toContain("[Cleo, today](message:m1)");
    expect(all.given()).not.toContain(link);
    // The link stays what the person wrote: nothing says that it exists.
    expect(all.given()).toContain(closed);
    expect(all.posts[1].content).toBe(`[Cleo, today]${link}, [Cleo]${link}`);
  });

  it("leads into the conversation when that is where it was", async () => {
    const all = await withSecret();
    const talk = all.talk("dan", all.id);
    const read = all.write(talk, "dan", "I like tea");
    all.world.think = () => Promise.resolve(said("[You](message:m1) do"));
    await all.ask(talk, "dan", "What do I like?");
    expect(all.posts[0].content).toBe(
      `[You](<?dm=${talk}&message=${read.id}>) do`,
    );
  });
});
