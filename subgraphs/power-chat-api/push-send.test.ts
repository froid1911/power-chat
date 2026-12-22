import { describe, expect, it } from "vitest";
import type { Level, Subscription } from "./push-store.js";
import {
  type Posted,
  type PushDeps,
  type PushPayload,
  PushSender,
} from "./push-send.js";

const START = Date.parse("2026-12-22T10:00:00.000Z");
const iso = (ms: number) => new Date(START + ms).toISOString();

/** A server with Ann (the author), Bob and Cleo, and a clock that is moved by hand. */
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
  }> = [];
  const w = {
    levels: { bob: "MENTIONS", cleo: "MENTIONS" } as Record<string, Level>,
    active: new Set<string>(),
    chiming: new Set<string>(),
    read: {} as Record<string, string>,
    deleted: new Set<string>(),
    blind: new Set<string>(),
    hideText: false,
    answers: [] as Array<number | Error>,
    removed: [] as string[],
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
  const deps: PushDeps = {
    now: () => START + time,
    wait: (ms) => new Promise((wake) => sleepers.push({ at: time + ms, wake })),
    subscriptions: () =>
      Promise.resolve(
        ["ann", "bob", "cleo"].map((userId): Subscription => ({
          endpoint: `https://push.example/${userId}`,
          userId,
          serverId: "s1",
          p256dh: "p",
          auth: "a",
          drivePath: "/d/chat",
          hideText: w.hideText,
        })),
      ),
    levels: (_server, _channel, ids) =>
      Promise.resolve(new Map(ids.map((id) => [id, w.levels[id] ?? "ALL"]))),
    isActive: (id) => w.active.has(id),
    isChiming: (device) => w.chiming.has(device.userId),
    lastRead: (id) => Promise.resolve(w.read[id] ?? null),
    isDeleted: (id) => Promise.resolve(w.deleted.has(id)),
    canSee: (id) => Promise.resolve(!w.blind.has(id)),
    send: (subscription, payload) => {
      sent.push({ at: time, to: subscription.userId, payload });
      const answer = w.answers.shift() ?? 201;
      return answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve(answer);
    },
    remove: (endpoint) => {
      w.removed.push(endpoint);
      return Promise.resolve();
    },
  };
  const sender = new PushSender(deps);
  let n = 0;
  const post = (content: string, more: Partial<Posted> = {}) => {
    const done = sender.posted({
      id: `m${++n}`,
      serverId: "s1",
      driveId: "drive-1",
      channelId: "c1",
      channelName: "general",
      authorId: "ann",
      authorName: "Ann",
      content,
      createdAt: iso(time),
      replyToAuthorId: null,
      hasFiles: false,
      members: [
        { id: "ann", name: "Ann" },
        { id: "bob", name: "Bob" },
        { id: "cleo", name: "Cleo" },
      ],
      ...more,
    });
    return done;
  };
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

  it("is everyone who asked for all messages, and nobody who asked for none", async () => {
    const { w, post, to } = world();
    w.levels = { bob: "ALL", cleo: "NOTHING" };
    void post("lunch?");
    void post("@Cleo lunch?");
    await w.pass(5000);
    expect(new Set(to())).toEqual(new Set(["bob"]));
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
      path: "/d/chat?channel=c1",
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

  it("is silent on a device where the open chat plays its own sound", async () => {
    const { w, post } = world();
    w.chiming.add("bob");
    void post("@Bob and @Cleo");
    await w.pass(5000);
    expect(
      Object.fromEntries(w.sent.map((s) => [s.to, s.payload.silent])),
    ).toEqual({ bob: true, cleo: false });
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
  it("gets one notification, then one quiet update with the count", async () => {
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
      silent: true,
    });
    expect(w.sent[1].at - w.sent[0].at).toBe(10_000);
  });

  it("sounds for a mention at once, and for others after 30 seconds", async () => {
    const { w, post } = world();
    w.levels = { bob: "ALL", cleo: "NOTHING" };
    void post("one");
    await w.pass(6000);
    void post("@Bob two");
    await w.pass(5000);
    expect(w.sent.map((s) => s.payload.silent)).toEqual([false, false]);
    await w.pass(30_000);
    void post("three");
    await w.pass(5000);
    expect(w.sent.at(-1)?.payload.silent).toBe(false);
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
  it("forgets a subscription that is gone twice, not once", async () => {
    const { w, post } = world();
    w.answers = [410, 410];
    void post("@Bob a");
    await w.pass(16_000);
    expect(w.removed).toEqual(["https://push.example/bob"]);
    w.answers = [404, 201];
    void post("@Cleo b");
    await w.pass(16_000);
    expect(w.removed).toHaveLength(1);
  });

  it("forgets one made for another key, which will never work", async () => {
    const { w, post } = world();
    w.answers = [403, 403];
    void post("@Bob a");
    await w.pass(16_000);
    expect(w.removed).toEqual(["https://push.example/bob"]);
  });

  it("tries a failure once more, keeps the subscription, and never throws", async () => {
    const { w, post } = world();
    w.answers = [500, new Error("timeout")];
    const done = post("@Bob a");
    await w.pass(16_000);
    await expect(done).resolves.toBeUndefined();
    expect(w.sent).toHaveLength(2);
    expect(w.removed).toEqual([]);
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
      path: "/d/chat?dm=c9",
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
