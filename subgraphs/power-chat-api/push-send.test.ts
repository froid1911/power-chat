import { describe, expect, it } from "vitest";
import type { Level, Subscription } from "./push-store.js";
import {
  isGone,
  type Posted,
  type PushAnswer,
  type PushDeps,
  type PushPayload,
  PushSender,
} from "./push-send.js";

const START = Date.parse("2026-12-22T10:00:00.000Z");
const iso = (ms: number) => new Date(START + ms).toISOString();
const nameOf = ({ endpoint }: { endpoint: string }) =>
  endpoint.slice("https://push.example/".length);

type Asked =
  | "subscriptions"
  | "levels"
  | "lastRead"
  | "current"
  | "canSee"
  | "remove";

/**
 * A server with Ann (the author), Bob and Cleo, and a clock that is moved by
 * hand. Each has one device with their own name, unless told otherwise.
 */
function world() {
  let time = 0;
  let sleepers: { at: number; wake: () => void }[] = [];
  const settle = async () => {
    for (let i = 0; i < 60; i++) await Promise.resolve();
  };
  const sent: Array<{
    at: number;
    to: string;
    payload: PushPayload;
    ttl: number;
  }> = [];
  const w = {
    levels: { bob: "MENTIONS", cleo: "MENTIONS" } as Record<string, Level>,
    active: new Set<string>(),
    devices: {} as Record<string, string[]>,
    /** People with the chat open somewhere, in use or not. */
    open: new Set<string>(),
    /** What open pages told of: "bobs-laptop m1". */
    told: new Set<string>(),
    /** What pushes tell of, in the same form. */
    pushed: new Set<string>(),
    read: {} as Record<string, string>,
    deleted: new Set<string>(),
    /** What messages say since they were edited. */
    edited: {} as Record<string, string>,
    blind: new Set<string>(),
    hideText: false,
    answers: [] as Array<number | PushAnswer | Error | Promise<PushAnswer>>,
    /** Who is written down as still to be told, and of which message. */
    due: [] as string[],
    /** The same of what is meant for them. */
    meant: [] as string[],
    removed: [] as string[],
    /** How often the database can't answer this question. */
    fails: {} as Partial<Record<Asked, number>>,
    sent,
    async pass(ms: number) {
      const end = time + ms;
      await settle();
      for (;;) {
        const next = sleepers
          .filter((s) => s.at <= end)
          .sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        time = Math.max(time, next.at);
        sleepers = sleepers.filter((s) => s !== next);
        next.wake();
        await settle();
      }
      time = end;
    },
  };
  const answer = <T>(asked: Asked, it: T): Promise<T> => {
    const left = w.fails[asked] ?? 0;
    if (left === 0) return Promise.resolve(it);
    w.fails[asked] = left - 1;
    return Promise.reject(new Error("The database is away."));
  };
  const deps: PushDeps = {
    now: () => START + time,
    wait: (ms) => new Promise((wake) => sleepers.push({ at: time + ms, wake })),
    subscriptions: () =>
      answer(
        "subscriptions",
        ["ann", "bob", "cleo"].flatMap((userId) =>
          (w.devices[userId] ?? [userId]).map((device): Subscription => ({
            endpoint: `https://push.example/${device}`,
            userId,
            serverId: "s1",
            p256dh: "p",
            auth: "a",
            drivePath: "/d/chat",
            hideText: w.hideText,
          })),
        ),
      ),
    levels: (_server, _channel, ids) =>
      answer("levels", new Map(ids.map((id) => [id, w.levels[id] ?? "ALL"]))),
    isActive: (id) => w.active.has(id),
    isOpen: ({ userId }) => w.open.has(userId),
    isTold: (_userId, message, endpoint) =>
      [...w.told].some((it) =>
        endpoint === undefined
          ? it.endsWith(` ${message.id}`)
          : it === `${nameOf({ endpoint })} ${message.id}`,
      ),
    pushing: (device, messages, isOn) => {
      for (const { id } of messages) {
        if (isOn) w.pushed.add(`${nameOf(device)} ${id}`);
        else w.pushed.delete(`${nameOf(device)} ${id}`);
      }
    },
    lastRead: (id) => answer("lastRead", w.read[id] ?? null),
    current: (message) =>
      answer(
        "current",
        w.deleted.has(message.id)
          ? null
          : { ...message, content: w.edited[message.id] ?? message.content },
      ),
    canSee: (id) => answer("canSee", !w.blind.has(id)),
    send: (subscription, payload, ttl) => {
      sent.push({ at: time, to: nameOf(subscription), payload, ttl });
      const said = w.answers.shift() ?? 201;
      if (said instanceof Error) return Promise.reject(said);
      return Promise.resolve(
        typeof said === "number" ? { status: said } : said,
      );
    },
    due: (message, ids, mentioned) => {
      const waiting = ids.map((id) => `${id} ${message.id}`);
      w.due.push(...waiting);
      if (mentioned) w.meant.push(...waiting);
      return Promise.resolve();
    },
    done: (message, ids) => {
      const told = ids.map((id) => `${id} ${message.id}`);
      w.due = w.due.filter((entry) => !told.includes(entry));
      return Promise.resolve();
    },
    remove: async (endpoint) => {
      await answer("remove", null);
      w.removed.push(endpoint);
    },
  };
  const sender = new PushSender(deps);
  let n = 0;
  const post = (content: string, more: Partial<Posted> = {}, only?: string[]) =>
    sender.posted(
      {
        id: `m${++n}`,
        serverId: "s1",
        driveId: "drive-1",
        channelId: "c1",
        channelName: "general",
        authorId: "ann",
        authorName: "Ann",
        content,
        mentionsAll: true,
        createdAt: iso(time),
        replyToAuthorId: null,
        hasFiles: false,
        members: [
          { id: "ann", name: "Ann" },
          { id: "bob", name: "Bob" },
          { id: "cleo", name: "Cleo" },
        ],
        ...more,
      },
      only,
    );
  return { ...w, w, post, to: () => sent.map((s) => s.to) };
}

describe("who hears of a message", () => {
  it("is whoever it mentions or answers, but never its author", async () => {
    const { w, post, to } = world();
    void post("hi @Bob and @Ann");
    await w.pass(5000);
    expect(to()).toEqual(["bob"]);
    void post("yes", { replyToAuthorId: "cleo" });
    await w.pass(5000);
    expect(to()).toEqual(["bob", "cleo"]);
    void post("hello @everyone");
    await w.pass(5000);
    expect(to().slice(2).sort()).toEqual(["bob", "cleo"]);
  });

  it("is everyone who can read the channel after @here, also when away", async () => {
    const { w, post, to } = world();
    w.levels = { bob: "MENTIONS", cleo: "NOTHING" };
    void post("@here lunch?");
    await w.pass(5000);
    expect(to()).toEqual(["bob"]);
    w.levels = {};
    w.blind.add("cleo");
    void post("@here secret");
    void post("npm i @here/pkg");
    await w.pass(5000);
    expect(to()).toEqual(["bob", "bob"]);
  });

  it("is everyone who asked for all messages, and nobody who asked for none", async () => {
    const { w, post, to } = world();
    w.levels = { bob: "ALL", cleo: "NOTHING" };
    void post("lunch?");
    void post("@Cleo lunch?");
    await w.pass(5000);
    expect(new Set(to())).toEqual(new Set(["bob"]));
  });

  it("is the one person whom a bot's task asks, with the way to its card", async () => {
    const { w, post, to, sent } = world();
    const ask = { taskId: "t", cardId: "bot-card-1", title: "Prices compared" };
    const more = { id: "ask", authorName: "Powpow", replyToAuthorId: "cleo" };
    void post("Euros or pounds?", { ...more, ask }, ["cleo"]);
    await w.pass(5000);
    expect(to()).toEqual(["cleo"]);
    expect(sent[0].payload).toMatchObject({
      title: "Powpow needs you: Prices compared",
      body: "Euros or pounds?",
      path: "/d/chat?channel=c1&message=bot-card-1",
    });
    w.hideText = true;
    void post("Euros or pounds?", { ...more, ask }, ["cleo"]);
    await w.pass(5000);
    expect(JSON.stringify(sent[1].payload)).not.toMatch(/Euros|Prices/);
    // Answered in time.
    w.deleted.add("ask");
    void post("Euros or pounds?", { ...more, ask }, ["cleo"]);
    await w.pass(5000);
    expect(sent).toHaveLength(2);
  });

  it("leaves out people who use Power Chat, or read it in time", async () => {
    const { w, post, to } = world();
    void post("@everyone");
    await w.pass(1000);
    w.active.add("bob");
    w.read.cleo = iso(0);
    await w.pass(4000);
    expect(to()).toEqual([]);
  });

  it("leaves out people who lost access while it waited", async () => {
    const { w, post, to } = world();
    void post("@everyone secret");
    await w.pass(4000);
    w.blind.add("bob");
    await w.pass(1000);
    expect(to()).toEqual(["cleo"]);
  });

  it("is nobody for a message deleted in time", async () => {
    const { w, post, to } = world();
    void post("@everyone oops");
    w.deleted.add("m1");
    await w.pass(5000);
    expect(to()).toEqual([]);
  });
});

describe("someone with several devices", () => {
  const withTwo = () => {
    const world_ = world();
    world_.w.levels = { bob: "ALL", cleo: "NOTHING" };
    world_.w.devices.bob = ["desk", "phone"];
    return world_;
  };

  it("hears of it on all of them while the chat is open nowhere", async () => {
    const { w, post, to } = withTwo();
    void post("lunch?");
    await w.pass(5000);
    expect(to().sort()).toEqual(["desk", "phone"]);
  });

  it("gets no push where its open page has told them", async () => {
    const { w, post, to } = withTwo();
    w.open.add("bob");
    w.told.add("desk m1");
    void post("lunch?");
    await w.pass(15_000);
    w.read.bob = iso(0);
    await w.pass(60_000);
    expect(to()).toEqual([]);
  });

  it("hears of it on the others when they don't look", async () => {
    const { w, post } = withTwo();
    w.open.add("bob");
    w.told.add("desk m1");
    void post("@Bob lunch?");
    await w.pass(29_000);
    expect(w.sent).toEqual([]);
    await w.pass(1000);
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]).toMatchObject({ to: "phone", at: 30_000 });
    expect(w.sent[0].payload.silent).toBe(false);
  });

  it("isn't kept waiting by an open page that said nothing", async () => {
    const { w, post } = withTwo();
    // Such as one that the browser has frozen, or without a connection.
    w.open.add("bob");
    void post("lunch?");
    await w.pass(5000);
    expect(
      w.sent.map(({ to, at, payload }) => [to, at, payload.silent]),
    ).toEqual([
      ["desk", 5000, false],
      ["phone", 5000, false],
    ]);
    expect([...w.pushed]).toEqual(["desk m1", "phone m1"]);
  });

  it("hears of a message once on a device, however many it was told of", async () => {
    const { w, post } = withTwo();
    w.open.add("bob");
    w.told.add("desk m1");
    void post("first");
    await w.pass(2000);
    // The page went to sleep.
    void post("second");
    await w.pass(60_000);
    const at = (device: string) =>
      w.sent.filter((s) => s.to === device).map((s) => s.payload);
    expect(at("desk").map(({ title, body }) => [title, body])).toEqual([
      ["#general: 2 new messages", "Ann: second"],
    ]);
    expect(at("phone")).toHaveLength(1);
  });

  it("lets a page tell of what the push service refused", async () => {
    const { w, post } = withTwo();
    w.devices.bob = ["desk"];
    w.answers = [503];
    void post("lunch?");
    await w.pass(6000);
    expect(w.pushed.size).toBe(0);
    w.told.add("desk m1");
    await w.pass(60_000);
    expect(w.sent).toHaveLength(1);
  });

  it("has time to look where the chat is open without notifications", async () => {
    const { w, post, to } = withTwo();
    w.devices.bob = ["phone"];
    w.open.add("bob");
    w.told.add("another m1").add("another m2");
    void post("lunch?");
    await w.pass(20_000);
    expect(to()).toEqual([]);
    w.active.add("bob");
    w.read.bob = iso(0);
    await w.pass(20_000);
    expect(to()).toEqual([]);
    w.active.clear();
    void post("still there?");
    await w.pass(30_000);
    expect(to()).toEqual(["phone"]);
  });

  it("hears of it soon on the others once the open chat is closed", async () => {
    const { w, post } = withTwo();
    w.open.add("bob");
    w.told.add("another m1").add("another m2");
    w.devices.bob = ["phone"];
    void post("lunch?");
    await w.pass(7000);
    w.open.clear();
    await w.pass(10_000);
    expect(w.sent.map(({ at }) => at)).toEqual([15_000]);
    // A reload is no reason to ring everywhere.
    w.open.add("bob");
    void post("@Bob dinner?");
    await w.pass(7000);
    w.open.clear();
    await w.pass(4000);
    w.open.add("bob");
    await w.pass(18_000);
    expect(w.sent).toHaveLength(1);
    await w.pass(1000);
    expect(w.sent).toHaveLength(2);
  });

  it("isn't told of a message that was deleted meanwhile", async () => {
    const { w, post, to } = withTwo();
    w.open.add("bob");
    w.told.add("desk m1");
    void post("oops");
    await w.pass(10_000);
    w.deleted.add("m1");
    await w.pass(60_000);
    expect(to()).toEqual([]);
  });

  it("isn't shown an older message after a newer one", async () => {
    const { w, post } = withTwo();
    w.devices.bob = ["phone"];
    w.open.add("bob");
    w.told.add("another m1").add("another m4");
    void post("first");
    await w.pass(10_000);
    // The window that was open is closed: the next one needs no more time.
    w.open.clear();
    void post("second");
    await w.pass(60_000);
    void post("third");
    await w.pass(60_000);
    expect(w.sent.map(({ at, payload }) => [at, payload.title])).toEqual([
      [15_000, "#general: 2 new messages"],
      [75_000, "#general: 3 new messages"],
    ]);
    expect(w.sent[0].payload.body).toBe("Ann: second");
    // But of an older one that mentions them.
    w.open.add("bob");
    void post("@Bob you too?");
    await w.pass(10_000);
    w.open.clear();
    void post("fourth");
    await w.pass(60_000);
    expect(w.sent.slice(2).map(({ payload }) => payload.body)).toEqual([
      "Ann: fourth",
      "@Bob you too?",
    ]);
  });

  it("gets every device's own count and pace", async () => {
    const { w, post } = withTwo();
    w.open.add("bob");
    // The desk is told by its page until that goes to sleep.
    w.told.add("desk m1").add("desk m2");
    for (let i = 0; i < 4; i++) {
      void post(`message ${i}`);
      await w.pass(3000);
    }
    await w.pass(60_000);
    const last = (name: string) => w.sent.filter((s) => s.to === name).at(-1);
    for (const name of ["desk", "phone"]) {
      expect(last(name)?.payload).toMatchObject({
        title: "#general: 4 new messages",
        body: "Ann: message 3",
      });
    }
    // One notification and one update of it, on each.
    expect(w.sent.map((s) => s.to).sort()).toEqual([
      "desk",
      "desk",
      "phone",
      "phone",
    ]);
  });
});

describe("someone who uses the chat when a message comes", () => {
  const inUse = () => {
    const world_ = world();
    world_.w.levels = { bob: "ALL", cleo: "NOTHING" };
    world_.w.active.add("bob");
    return world_;
  };

  it("hears of it once they stop without having read it", async () => {
    const { w, post } = inUse();
    void post("@Bob lunch?");
    await w.pass(20 * 60_000);
    expect(w.sent).toEqual([]);
    w.active.clear();
    await w.pass(10_000);
    expect(w.sent.map(({ to, at }) => [to, at])).toEqual([["bob", 1_210_000]]);
    expect(w.sent[0].payload.silent).toBe(false);
  });

  it("doesn't hear of what they read, or what was deleted", async () => {
    const { w, post } = inUse();
    void post("@Bob read");
    await w.pass(1000);
    void post("@Bob deleted", { channelId: "c2" });
    await w.pass(60_000);
    w.read.bob = iso(0);
    w.deleted.add("m2");
    w.active.clear();
    await w.pass(60_000);
    expect(w.sent).toEqual([]);
  });

  it("keeps one message waiting in a channel, however many come", async () => {
    const { w, post } = inUse();
    const over: string[] = [];
    for (const text of ["one", "two", "three"]) {
      void post(text).then(() => over.push(text));
      await w.pass(60_000);
    }
    // Some use a chat all day: what came before mustn't pile up in memory.
    expect(over).toEqual(["one", "two"]);
    expect(w.sent).toEqual([]);
    w.active.clear();
    await w.pass(10_000);
    expect(over).toEqual(["one", "two", "three"]);
    expect(w.sent.map(({ payload }) => payload.title)).toEqual([
      "#general: 3 new messages",
    ]);
  });

  it("isn't told when they only look away for a moment", async () => {
    const { w, post } = inUse();
    void post("@Bob lunch?");
    await w.pass(8000);
    w.active.clear();
    await w.pass(5000);
    w.active.add("bob");
    await w.pass(60_000);
    expect(w.sent).toEqual([]);
  });

  it("gets one notification for each channel, with what was meant for them", async () => {
    const { w, post } = inUse();
    void post("one");
    await w.pass(1000);
    void post("@Bob two");
    for (let i = 0; i < 9; i++) {
      await w.pass(1000);
      void post(`more ${i}`);
    }
    void post("elsewhere", { channelId: "c2", channelName: "random" });
    void post("and there", { channelId: "c2", channelName: "random" });
    await w.pass(30_000);
    w.active.clear();
    await w.pass(60_000);
    expect(w.sent.map(({ payload }) => payload.body)).toEqual([
      "@Bob two",
      "Ann: and there",
    ]);
    expect(w.sent[1].payload.title).toBe("#random: 2 new messages");
  });

  it("doesn't hear of what they muted since", async () => {
    const { w, post } = inUse();
    void post("chatter");
    void post("@Bob you too", { channelId: "c2" });
    await w.pass(60_000);
    w.levels.bob = "NOTHING";
    w.active.clear();
    await w.pass(60_000);
    expect(w.sent).toEqual([]);
    expect(w.due).toEqual([]);
  });

  it("is only told of mentions if they chose that meanwhile", async () => {
    const { w, post } = inUse();
    void post("chatter");
    void post("@Bob you too", { channelId: "c2" });
    await w.pass(60_000);
    w.levels.bob = "MENTIONS";
    w.active.clear();
    await w.pass(60_000);
    expect(w.sent.map(({ payload }) => payload.body)).toEqual(["@Bob you too"]);
  });

  it("reads a message as it is by then", async () => {
    const { w, post } = inUse();
    void post("@Bob the password is hunter2");
    void post("@Bob you too", { channelId: "c2" });
    await w.pass(60_000);
    w.edited = { m1: "@Bob never mind", m2: "you all" };
    w.levels.bob = "MENTIONS";
    w.active.clear();
    await w.pass(60_000);
    // The other one no longer names them.
    expect(w.sent.map(({ payload }) => payload.body)).toEqual([
      "@Bob never mind",
    ]);
  });

  it("hears one sound when there is news in many channels", async () => {
    const { w, post } = inUse();
    w.devices.bob = ["desk", "phone"];
    for (let i = 0; i < 20; i++) {
      void post(`news ${i}`, { channelId: `c${i}` });
    }
    await w.pass(60_000);
    w.active.clear();
    await w.pass(20_000);
    for (const device of ["desk", "phone"]) {
      const sent = w.sent.filter(({ to }) => to === device);
      expect(new Set(sent.map(({ payload }) => payload.tag)).size).toBe(20);
      expect(sent.map(({ payload }) => payload.silent)).toEqual([
        false,
        ...Array.from({ length: 19 }, () => true),
      ]);
    }
    // What comes later is heard again.
    void post("@Bob lunch?");
    await w.pass(5000);
    expect(w.sent.slice(40).map(({ payload }) => payload.silent)).toEqual([
      false,
      false,
    ]);
  });

  it("hears the sound with another when the one that made it was refused", async () => {
    const { w, post } = inUse();
    void post("one", { channelId: "c1" });
    void post("two", { channelId: "c2" });
    await w.pass(60_000);
    w.answers = [503];
    w.active.clear();
    await w.pass(30_000);
    expect(w.sent.map(({ payload }) => [payload.tag, payload.silent])).toEqual([
      ["s1:c1", false],
      ["s1:c2", true],
      ["s1:c1", false],
    ]);
  });

  it("hears of the rest once they read what was meant for them", async () => {
    const { w, post } = inUse();
    void post("@Bob one");
    await w.pass(1000);
    void post("two");
    await w.pass(1000);
    void post("three");
    await w.pass(20_000);
    w.read.bob = iso(0);
    w.deleted.add("m3");
    w.active.clear();
    await w.pass(20_000);
    // The only one left, and so not one of several.
    expect(w.sent.map(({ payload }) => payload)).toMatchObject([
      { title: "Ann in #general", body: "two" },
    ]);
  });

  it("hears how many are new without those that were deleted", async () => {
    const { w, post } = inUse();
    for (const text of ["one", "two", "three"]) {
      void post(text);
      await w.pass(1000);
    }
    await w.pass(20_000);
    w.deleted.add("m2");
    // Asked again after a failure, it is still one less and not two.
    w.fails.canSee = 1;
    w.active.clear();
    await w.pass(60_000);
    expect(w.sent.map(({ payload }) => payload)).toMatchObject([
      { title: "#general: 2 new messages", body: "Ann: three" },
    ]);
  });
});

describe("what was still to be told", () => {
  it("is written down until everyone was told, or needs no telling", async () => {
    const { w, post } = world();
    void post("@everyone");
    await w.pass(0);
    expect(w.due).toEqual(["bob m1", "cleo m1"]);
    w.active.add("cleo");
    await w.pass(5000);
    expect(w.due).toEqual(["cleo m1"]);
    w.read.cleo = iso(0);
    w.active.clear();
    await w.pass(10_000);
    expect(w.due).toEqual([]);
    void post("@everyone oops");
    w.deleted.add("m2");
    await w.pass(5000);
    expect(w.due).toEqual([]);
  });

  it("stays written down while an update waits, or a push is sent again", async () => {
    const { w, post } = world();
    w.levels = { bob: "ALL", cleo: "NOTHING" };
    void post("one");
    await w.pass(5000);
    void post("two");
    await w.pass(6000);
    expect(w.sent).toHaveLength(1);
    expect(w.due).toEqual(["bob m2"]);
    w.answers = [503];
    await w.pass(5000);
    expect(w.sent).toHaveLength(2);
    expect(w.due).toEqual(["bob m2"]);
    await w.pass(10_000);
    expect(w.sent).toHaveLength(3);
    expect(w.due).toEqual([]);
  });

  it("keeps what mentions someone, whatever comes after it", async () => {
    const { w, post } = world();
    w.levels = { bob: "ALL", cleo: "NOTHING" };
    w.active.add("bob");
    void post("@Bob lunch?");
    await w.pass(20_000);
    for (const text of ["one", "two"]) {
      void post(text);
      await w.pass(20_000);
    }
    expect(w.due).toEqual(["bob m1", "bob m3"]);
    expect(w.meant).toEqual(["bob m1"]);
    void post("@Bob dinner?");
    await w.pass(20_000);
    expect(w.due).toEqual(["bob m4"]);
    w.active.clear();
    await w.pass(20_000);
    expect(w.due).toEqual([]);
    expect(w.sent).toHaveLength(1);
  });

  it("is told after a restart, to nobody else", async () => {
    const { w, post, to } = world();
    w.due = ["bob m1", "cleo m1", "gone m1"];
    w.levels = { bob: "MENTIONS", cleo: "NOTHING" };
    void post("@everyone", {}, ["bob", "cleo", "gone"]);
    await w.pass(5000);
    expect(to()).toEqual(["bob"]);
    expect(w.due).toEqual([]);
    w.levels = { bob: "NOTHING", cleo: "MENTIONS" };
    w.due = ["bob m2"];
    void post("@everyone again", {}, ["bob"]);
    await w.pass(5000);
    expect(to()).toEqual(["bob"]);
    expect(w.due).toEqual([]);
  });
});

describe("what a notification says", () => {
  it("names the author and channel, and opens the channel", async () => {
    const { w, post } = world();
    void post(`@Bob ${"x".repeat(200)}`);
    await w.pass(5000);
    const { payload } = w.sent[0];
    expect(payload.title).toBe("Ann in #general");
    expect([...payload.body]).toHaveLength(140);
    expect(payload).toMatchObject({
      tag: "s1:c1",
      icon: "drive-1",
      path: "/d/chat?channel=c1&message=m1",
      silent: false,
    });
  });

  it("says when there are only files", async () => {
    const { w, post } = world();
    w.levels = { bob: "ALL", cleo: "NOTHING" };
    void post("", { hasFiles: true });
    await w.pass(5000);
    expect(w.sent[0].payload.body).toBe("Sent a file");
  });

  it("has the words of a message, and the title of a web page", async () => {
    for (const [content, body] of [
      [
        "## Plan\n- **call** [Ann](https://a.io)\n- `code`",
        "Plan\n• call Ann\n• code",
      ],
      ["<!doctype html><html><title>News</title><p>x</p></html>", "News"],
    ]) {
      const { w, post } = world();
      w.levels = { bob: "ALL", cleo: "NOTHING" };
      void post(content);
      await w.pass(5000);
      expect(w.sent[0].payload.body).toBe(body);
    }
  });

  it("keeps the text to itself when asked to", async () => {
    const { w, post } = world();
    w.hideText = true;
    void post("@Bob the password");
    await w.pass(5000);
    expect(JSON.stringify(w.sent[0].payload)).not.toMatch(/password|Ann/);
    expect(w.sent[0].payload.title).toBe("New message in #general");
  });
});

describe("a busy channel", () => {
  it("gets one notification, then one update with the count", async () => {
    const { w, post } = world();
    w.levels = { bob: "ALL", cleo: "NOTHING" };
    for (let i = 0; i < 5; i++) {
      void post(`message ${i}`);
      await w.pass(200);
    }
    await w.pass(20_000);
    expect(w.sent).toHaveLength(2);
    expect(w.sent[0].payload.silent).toBe(false);
    expect(w.sent[1].payload).toMatchObject({
      title: "#general: 5 new messages",
      body: "Ann: message 4",
      // Silent, it would replace the first without a sign.
      silent: false,
    });
    expect(w.sent[1].at - w.sent[0].at).toBe(10_000);
  });

  it("tells of a mention at once, and of others every 10 seconds", async () => {
    const { w, post } = world();
    w.levels = { bob: "ALL", cleo: "NOTHING" };
    void post("one");
    await w.pass(6000);
    void post("@Bob two");
    void post("three");
    await w.pass(20_000);
    expect(w.sent.map((s) => [s.at, s.payload.silent])).toEqual([
      [5000, false],
      [11_000, false],
      [21_000, false],
    ]);
  });

  it("lets nobody miss the message after one they have read", async () => {
    const { w, post } = world();
    w.levels = { bob: "ALL", cleo: "NOTHING" };
    void post("one");
    await w.pass(8000);
    w.read.bob = iso(8000);
    await w.pass(4000);
    void post("two");
    await w.pass(5000);
    expect(w.sent.map((s) => [s.at, s.payload.silent])).toEqual([
      [5000, false],
      [17_000, false],
    ]);
  });

  it("starts counting again once it was read", async () => {
    const { w, post } = world();
    w.levels = { bob: "ALL", cleo: "NOTHING" };
    void post("one");
    await w.pass(20_000);
    void post("two");
    w.read.bob = iso(19_000);
    await w.pass(5000);
    expect(w.sent[1].payload.title).toBe("Ann in #general");
  });

  it("drops the update when it is read, or access ends, before it goes out", async () => {
    const { w, post } = world();
    w.levels = { bob: "ALL", cleo: "ALL" };
    void post("one");
    await w.pass(1000);
    void post("two");
    await w.pass(6000);
    expect(w.sent).toHaveLength(2);
    w.read.bob = iso(1000);
    w.blind.add("cleo");
    await w.pass(30_000);
    expect(w.sent).toHaveLength(2);
  });
});

describe("when the push service refuses", () => {
  it("forgets a subscription that is gone for a minute, not for a moment", async () => {
    const { w, post } = world();
    w.answers = [410, 410, 410];
    void post("@Bob a");
    await w.pass(70_000);
    expect(w.removed).toEqual([]);
    await w.pass(6000);
    expect(w.removed).toEqual(["https://push.example/bob"]);
    // As Google does with one that was made just now.
    w.answers = [410, 404, 201];
    void post("@Cleo b");
    await w.pass(80_000);
    expect(w.removed).toHaveLength(1);
    expect(w.sent.map(({ to }) => to).slice(3)).toEqual([
      "cleo",
      "cleo",
      "cleo",
    ]);
  });

  it("forgets one made for another key, which will never work", async () => {
    const { w, post } = world();
    w.answers = [403, 403, 403];
    void post("@Bob a");
    await w.pass(76_000);
    expect(w.removed).toEqual(["https://push.example/bob"]);
  });

  it("keeps a device when it is this server's token that is refused", async () => {
    // As Google and Apple say it, asked in December 2026.
    const byToken = [
      "permission denied: invalid JWT provided",
      "permission denied: exp claim MUST NOT be more than 24 hours from the time of the request",
      "BadJwtToken",
    ];
    const byKey = [
      "the VAPID credentials in the authorization header do not correspond to the credentials used to create the subscriptions.",
      "VapidPkHashMismatch",
      "",
    ];
    const gone = (reason: string) => isGone({ status: 403, reason });
    expect(byToken.map(gone)).toEqual([false, false, false]);
    expect(byKey.map(gone)).toEqual([true, true, true]);
    const { w, post } = world();
    // By then the token is another one, or the server's clock is right.
    w.answers = [401, { status: 403, reason: byToken[0] }];
    void post("@Bob a");
    await w.pass(10 * 60_000);
    expect(w.sent.map(({ at }) => at)).toEqual([5000, 15_000, 75_000]);
    expect(w.removed).toEqual([]);
  });

  it("tries failures again, keeps the subscription, and never throws", async () => {
    const { w, post } = world();
    w.answers = [500, new Error("timeout"), 503, 500];
    const done = post("@Bob a");
    await w.pass(60 * 60_000);
    await expect(done).resolves.toBeUndefined();
    expect(w.sent.map(({ at }) => at)).toEqual([5000, 15_000, 75_000, 375_000]);
    expect(w.removed).toEqual([]);
    // The next message starts from the beginning.
    w.answers = [500];
    void post("@Bob b");
    await w.pass(60_000);
    expect(w.sent.slice(4).map(({ payload }) => payload.body)).toEqual([
      "@Bob b",
      "@Bob b",
    ]);
  });

  it("waits as long as it is asked to, and still makes a sound then", async () => {
    const { w, post } = world();
    w.levels = { bob: "ALL", cleo: "NOTHING" };
    w.answers = [{ status: 429, retryAfterMs: 20_000 }];
    void post("a");
    await w.pass(24_000);
    expect(w.sent).toHaveLength(1);
    await w.pass(1000);
    expect(w.sent[1]).toMatchObject({ at: 25_000, payload: { silent: false } });
    w.answers = [{ status: 429, retryAfterMs: 24 * 60 * 60_000 }];
    void post("b");
    await w.pass(16 * 60_000);
    expect(w.sent).toHaveLength(4);
  });

  it("doesn't repeat one that was read, or that a later one stands for", async () => {
    const { w, post } = world();
    w.answers = [503];
    void post("@Bob read meanwhile");
    await w.pass(6000);
    w.read.bob = iso(0);
    await w.pass(60_000);
    expect(w.sent).toHaveLength(1);
    w.answers = [503];
    void post("@Bob first");
    await w.pass(6000);
    void post("@Bob second");
    await w.pass(60_000);
    expect(w.sent.slice(1).map(({ payload }) => payload.body)).toEqual([
      "@Bob first",
      "@Bob second",
    ]);
  });

  it("sends again on time, however many messages come meanwhile", async () => {
    for (const [content, conversation] of [
      ["hi", "DIRECT"],
      ["@Bob hi", undefined],
    ] as const) {
      const { w, post } = world();
      w.levels = { bob: "ALL", cleo: "NOTHING" };
      w.answers = [503, 503, 503];
      for (let i = 0; i < 4; i++) {
        void post(`${content} ${i}`, { conversation });
        await w.pass(8000);
      }
      await w.pass(10 * 60_000);
      // The same pauses as for one message, and the newest is told.
      expect(w.sent.map(({ at }) => at)).toEqual([
        5000, 15_000, 75_000, 375_000,
      ]);
      expect(w.sent.at(-1)?.payload.body).toMatch(/hi 3$/);
      expect(w.sent.at(-1)?.payload.silent).toBe(false);
      expect(w.due).toEqual([]);
    }
  });

  it("asks nothing of a service that wants a pause until it is over", async () => {
    const { w, post } = world();
    w.answers = [{ status: 429, retryAfterMs: 60_000 }];
    for (let i = 0; i < 4; i++) {
      void post(`@Bob ${i}`);
      await w.pass(2000);
    }
    await w.pass(10 * 60_000);
    expect(w.sent.map(({ at }) => at)).toEqual([5000, 65_000]);
  });

  it("tries a message as often as any, also one that came late", async () => {
    const { w, post } = world();
    w.answers = [503, 503, 503, 503, 503];
    void post("@Bob early");
    await w.pass(369_000);
    void post("@Bob late");
    await w.pass(20 * 60_000);
    // The early one is given up at 375 seconds, the late one isn't.
    expect(w.sent.map(({ at }) => at / 1000)).toEqual([
      5, 15, 75, 375, 675, 975,
    ]);
    expect(w.sent.at(-1)?.payload.body).toBe("@Bob late");
  });

  it("tells of what came while one was on its way", async () => {
    const { w, post } = world();
    w.levels = { bob: "ALL", cleo: "NOTHING" };
    let taken = () => {};
    w.answers = [
      new Promise<PushAnswer>((resolve) => {
        taken = () => resolve({ status: 201 });
      }),
    ];
    void post("@Bob one");
    await w.pass(5000);
    void post("@Bob two");
    void post("three", { channelId: "c2" });
    await w.pass(6000);
    expect(w.sent.map(({ payload }) => payload.body)).toEqual([
      "@Bob one",
      "three",
    ]);
    taken();
    await w.pass(0);
    expect(w.sent[2]).toMatchObject({ payload: { body: "@Bob two" } });
    expect(w.sent).toHaveLength(3);
  });

  it("doesn't send what was deleted, edited or muted meanwhile", async () => {
    const { w, post } = world();
    w.levels = { bob: "ALL", cleo: "NOTHING" };
    const tellOf = async (change: (id: string) => void) => {
      const before = w.sent.length;
      w.answers = [503];
      void post("the password is hunter2", { channelId: `c${before}` });
      await w.pass(6000);
      change(`m${w.due.at(-1)?.split(" m")[1]}`);
      await w.pass(60_000);
      return w.sent.slice(before + 1).map(({ payload }) => payload.body);
    };
    expect(await tellOf((id) => w.deleted.add(id))).toEqual([]);
    expect(
      await tellOf((id) => {
        w.edited[id] = "never mind";
      }),
    ).toEqual(["never mind"]);
    expect(
      await tellOf(() => {
        w.levels.bob = "NOTHING";
      }),
    ).toEqual([]);
  });

  it("believes that an address ended only after a minute", async () => {
    const { w, post } = world();
    w.answers = [410, 410, 410];
    for (let i = 0; i < 3; i++) {
      void post(`@Bob ${i}`);
      await w.pass(1000);
    }
    await w.pass(70_000);
    expect(w.removed).toEqual([]);
    await w.pass(3000);
    expect(w.removed).toEqual(["https://push.example/bob"]);
    expect(w.sent.map(({ at }) => at)).toEqual([5000, 15_000, 75_000]);
  });

  it("forgets an ended address the next time when that failed", async () => {
    const { w, post } = world();
    w.answers = [410, 410, 410, 410];
    w.fails.remove = 1;
    const failed = expect(post("@Bob a")).rejects.toThrow("away");
    await w.pass(76_000);
    await failed;
    expect(w.removed).toEqual([]);
    void post("@Bob b");
    await w.pass(5000);
    expect(w.removed).toEqual(["https://push.example/bob"]);
  });

  it("gives up on one that would be refused again", async () => {
    const { w, post } = world();
    w.answers = [413];
    void post("@Bob a");
    await w.pass(10 * 60_000);
    expect(w.sent).toHaveLength(1);
    expect(w.removed).toEqual([]);
  });
});

describe("when the database fails for a moment", () => {
  const ASKED: Asked[] = [
    "subscriptions",
    "levels",
    "lastRead",
    "current",
    "canSee",
  ];

  it.each(ASKED)(
    "tells of it a little later: %s, as it goes out",
    async (it) => {
      const { w, post, to } = world();
      void post("@Bob lunch?");
      await w.pass(4999);
      w.fails[it] = 1;
      await w.pass(1);
      expect(to()).toEqual([]);
      await w.pass(10_000);
      expect(to()).toEqual(["bob"]);
      expect(w.due).toEqual([]);
    },
  );

  it.each(ASKED.slice(0, 2))("also as it is posted: %s", async (it) => {
    const { w, post, to } = world();
    w.fails[it] = 1;
    void post("@Bob lunch?");
    await w.pass(15_000);
    expect(to()).toEqual(["bob"]);
  });

  it("tells nobody who lost access or read it meanwhile", async () => {
    const { w, post, to } = world();
    void post("@everyone secret");
    await w.pass(4999);
    // Asked after whether they read it, and once for each of them.
    w.fails.subscriptions = 2;
    await w.pass(1);
    w.blind.add("bob");
    w.read.cleo = iso(6000);
    await w.pass(20_000);
    expect(w.fails.subscriptions).toBe(0);
    expect(to()).toEqual([]);
    expect(w.due).toEqual([]);
  });

  it("tells of it together with what came meanwhile", async () => {
    const { w, post, sent } = world();
    w.levels = { bob: "ALL", cleo: "NOTHING" };
    void post("one");
    await w.pass(4999);
    w.fails.lastRead = 1;
    await w.pass(1);
    void post("two");
    await w.pass(30_000);
    expect(sent.map(({ payload }) => payload.title)).toEqual([
      "#general: 2 new messages",
    ]);
  });

  it("keeps nothing waiting that comes once it answers again", async () => {
    const { w, post, sent } = world();
    w.levels = { bob: "ALL", cleo: "NOTHING" };
    void post("one");
    await w.pass(4999);
    w.fails.lastRead = Infinity;
    await w.pass(75_001);
    w.fails = {};
    // The next try would be at 125 s.
    await w.pass(10_000);
    void post("@Bob two");
    await w.pass(5000);
    expect(sent.map(({ at, payload }) => [at, payload.body])).toEqual([
      [95_000, expect.stringContaining("two")],
    ]);
    await w.pass(10 * 60_000);
    expect(sent).toHaveLength(1);
    expect(w.due).toEqual([]);
  });

  it("tells of it within a minute once it answers again", async () => {
    const { w, post, sent } = world();
    void post("@Bob lunch?");
    await w.pass(4999);
    w.fails.lastRead = Infinity;
    await w.pass(200_001);
    w.fails = {};
    await w.pass(60_000);
    expect(sent).toHaveLength(1);
  });

  it("pauses briefly again after one that nobody had to hear of", async () => {
    const { w, post, to } = world();
    void post("@Bob lunch?");
    await w.pass(4999);
    w.fails.lastRead = 3;
    await w.pass(1);
    w.read.bob = iso(0);
    await w.pass(60_000);
    expect(w.due).toEqual([]);
    void post("@Bob dinner?");
    await w.pass(4999);
    w.fails.lastRead = 1;
    await w.pass(10_001);
    expect(to()).toEqual(["bob"]);
  });

  it("isn't given up sooner for all that comes meanwhile", async () => {
    const { w, post, to } = world();
    w.levels = { bob: "ALL", cleo: "NOTHING" };
    void post("@Bob lunch?");
    await w.pass(4999);
    w.fails.lastRead = Infinity;
    for (let i = 0; i < 8; i++) {
      void post("and more");
      await w.pass(6000);
    }
    w.fails = {};
    await w.pass(60_000);
    expect(to()).toEqual(["bob"]);
    expect(w.sent[0].payload.body).toContain("lunch?");
  });

  it("keeps it for the next start where the database stays away", async () => {
    const { w, post, to } = world();
    const failed = expect(post("@Bob lunch?")).rejects.toThrow("away");
    await w.pass(4999);
    w.fails.lastRead = Infinity;
    await w.pass(10 * 60_000);
    await failed;
    expect(to()).toEqual([]);
    expect(w.due).toEqual(["bob m1"]);
    w.fails = {};
    void post("@Bob dinner?");
    await w.pass(5000);
    expect(to()).toEqual(["bob"]);
  });
});

describe("a device that is off", () => {
  it("gets what is meant for someone in person for longer", async () => {
    const { w, post } = world();
    w.levels = { bob: "ALL", cleo: "NOTHING" };
    void post("for everyone");
    void post("@Bob for you", { channelId: "c2" });
    void post("for you", { channelId: "c3", conversation: "DIRECT" });
    await w.pass(5000);
    expect(w.sent.map(({ ttl }) => ttl / 3600)).toEqual([4, 12, 12]);
  });
});

describe("a message in a conversation", () => {
  const show = async (more: Partial<Posted>, hideText = false) => {
    const { w, post } = world();
    // Whoever is in it hears of every message.
    w.levels = { bob: "ALL", cleo: "NOTHING" };
    w.hideText = hideText;
    const done = post("the plan", { serverId: "c9", channelId: "c9", ...more });
    await w.pass(60_000);
    await done;
    expect(w.sent.map((s) => s.to)).toEqual(["bob"]);
    return w.sent[0].payload;
  };
  it("names who wrote, and the group", async () => {
    expect(
      await show({ conversation: "DIRECT", channelName: "Ann, Bob" }),
    ).toMatchObject({
      title: "Ann",
      body: "the plan",
      path: "/d/chat?dm=c9&message=m1",
    });
    expect(
      await show({ conversation: "GROUP", channelName: "Launch" }),
    ).toMatchObject({ title: "Ann in Launch" });
  });
  it("says neither where the text is hidden", async () => {
    const payload = await show(
      { conversation: "GROUP", channelName: "Launch" },
      true,
    );
    expect(payload).toMatchObject({ title: "New message", body: "" });
    expect(JSON.stringify(payload)).not.toMatch(/Launch|Ann|plan/);
  });
});

describe("what others sent to a bot's own address", () => {
  const bot = { authorId: "webhook:o1", authorName: "Fleet" };

  it("is marked Incoming, unlike what the bot itself wrote", async () => {
    const { w, post } = world();
    w.levels = { ann: "NOTHING", bob: "ALL", cleo: "NOTHING" };
    void post("The disk is full", { ...bot, id: "wh-bot-1" });
    await w.pass(5000);
    expect(w.sent[0].payload).toMatchObject({
      title: "Fleet · Incoming in #general",
      body: "The disk is full",
      tag: "s1:c1",
      silent: false,
    });
    // What the bot writes itself keeps its plain name and the same channel tag.
    await w.pass(10_000);
    void post("I'm on it", { ...bot, id: "out-1" });
    await w.pass(5000);
    expect(w.sent[1].payload).toMatchObject({
      title: "#general: 2 new messages",
      body: "Fleet: I'm on it",
      tag: "s1:c1",
      silent: false,
    });
  });

  it("stays marked Incoming when grouped, and hidden when text is hidden", async () => {
    const { w, post } = world();
    w.levels = { ann: "NOTHING", bob: "ALL", cleo: "NOTHING" };
    void post("first");
    await w.pass(1000);
    void post("The disk is full", { ...bot, id: "wh-bot-2" });
    await w.pass(20_000);
    expect(w.sent.at(-1)?.payload).toMatchObject({
      title: "#general: 2 new messages",
      body: "Fleet · Incoming: The disk is full",
      tag: "s1:c1",
    });

    const hidden = world();
    hidden.w.levels = { ann: "NOTHING", bob: "ALL", cleo: "NOTHING" };
    hidden.w.hideText = true;
    void hidden.post("The disk is full", { ...bot, id: "wh-bot-3" });
    await hidden.w.pass(5000);
    expect(hidden.w.sent[0].payload).toMatchObject({
      title: "New message in #general",
      body: "",
    });
    expect(JSON.stringify(hidden.w.sent[0].payload)).not.toMatch(
      /Fleet|Incoming|disk/,
    );
  });
});
