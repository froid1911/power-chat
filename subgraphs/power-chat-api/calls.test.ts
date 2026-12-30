import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  callEnded,
  callNoteId,
  isCallNote,
  wentUnanswered,
} from "../../editors/power-chat/lib/call-note.js";
import {
  type Call,
  CallBook,
  CallPush,
  FIND_MS,
  PUSH_MS,
  RING_MS,
} from "./calls.js";
import { PowerChatApiSubgraph } from "./stand-in-api.js";
import type { PushPayload } from "./push-send.js";
import type { Subscription } from "./push-store.js";

const START = 1_000_000;

describe("a call", () => {
  let now: number;
  let inside: string[];
  /** Who uses the chat right now. */
  let using: string[];
  let book: CallBook;
  const deps = {
    changed: vi.fn(),
    ring: vi.fn(),
    hush: vi.fn(),
    over: vi.fn(),
  };
  beforeEach(() => {
    vi.clearAllMocks();
    now = START;
    inside = [];
    using = [];
    book = new CallBook({
      now: () => now,
      inside: () => inside,
      inUse: (id) => using.includes(id),
      ...deps,
    });
  });
  const start = (others = ["bob"], direct = true, quiet: string[] = []) =>
    book.start({
      id: "call-1",
      conversationId: "c",
      direct,
      callerId: "ann",
      video: false,
      others: others.map((id) => ({ id, quiet: quiet.includes(id) })),
    });
  /** Lets time pass a second at a time, as the server's timer does. */
  const pass = (ms: number) => {
    for (const end = now + ms; now < end;) {
      now += 1000;
      book.tick();
    }
  };
  /** Someone's window is in the room and says so. */
  const arrive = (id: string, windowId = `${id}-1`) => {
    inside = [...inside, id];
    book.reported("c", id, windowId, true);
  };
  const leave = (id: string, windowId = `${id}-1`) => {
    inside = inside.filter((p) => p !== id);
    book.reported("c", id, windowId);
  };
  const outcome = () =>
    deps.over.mock.calls.map((c) => c.slice(1) as [string, number]);

  it("rings until someone takes it, and lasts from then on", () => {
    const call = start();
    arrive("ann");
    pass(5_000);
    expect([...call.ringing.keys()]).toEqual(["bob"]);
    expect(book.answer("c", "bob", true, "bob-1", "push://here")).toBe(true);
    expect(call.ringing.size).toBe(0);
    expect(deps.hush).toHaveBeenCalledWith(
      call,
      "bob",
      "ANSWERED",
      "push://here",
    );
    arrive("bob");
    pass(60_000);
    expect(deps.over).not.toHaveBeenCalled();
    leave("bob");
    expect(outcome()).toEqual([["ANSWERED", 60_000]]);
    expect(book.of("c")).toBeUndefined();
  });

  it("is missed when nobody takes it, or the caller gives up", () => {
    const call = start();
    arrive("ann");
    pass(RING_MS - 1000);
    expect(deps.over).not.toHaveBeenCalled();
    pass(1000);
    expect(outcome()).toEqual([["MISSED", 0]]);
    expect(deps.hush).toHaveBeenLastCalledWith(
      call,
      "bob",
      "UNANSWERED",
      undefined,
    );

    start();
    leave("ann");
    expect(outcome()).toHaveLength(2);
    expect(deps.hush).toHaveBeenCalledTimes(2);
    expect(book.answer("c", "bob", true, "bob-1")).toBe(false);
  });

  it("is declined once, on whichever device", () => {
    start();
    arrive("ann");
    expect(book.answer("c", "bob", false, "bob-1")).toBe(true);
    expect(outcome()).toEqual([["DECLINED", 0]]);
    expect(book.answer("c", "bob", false, "bob-2")).toBe(false);
  });

  it("ends for a caller who never got into the room", () => {
    start();
    pass(19_000);
    expect(deps.over).not.toHaveBeenCalled();
    pass(2_000);
    expect(outcome()).toEqual([["MISSED", 0]]);
  });

  it("goes on when someone takes it to another device", () => {
    start();
    arrive("ann");
    book.answer("c", "bob", true, "bob-1");
    arrive("bob", "bob-1");
    // The second device is let in, which throws the first one out.
    book.answer("c", "bob", true, "bob-2");
    leave("bob", "bob-1");
    expect(deps.over).not.toHaveBeenCalled();
    arrive("bob", "bob-2");
    pass(30_000);
    expect(deps.over).not.toHaveBeenCalled();
  });

  it("ends when the window on its way in is closed", () => {
    start();
    arrive("ann");
    book.answer("c", "bob", true, "bob-1");
    book.closed("bob-1");
    expect(outcome()).toEqual([["ANSWERED", 0]]);
  });

  it("goes on in a group until the last one leaves", () => {
    const call = start(["bob", "cleo", "dan"], false);
    arrive("ann");
    book.answer("c", "cleo", false, "cleo-1");
    book.answer("c", "bob", true, "bob-1");
    arrive("bob");
    expect([...call.ringing.keys()]).toEqual(["dan"]);
    leave("ann");
    pass(RING_MS);
    expect(call.ringing.size).toBe(0);
    expect(deps.over).not.toHaveBeenCalled();
    leave("bob");
    expect(outcome()).toEqual([["ANSWERED", 45_000]]);
  });

  it("rings who isn't in it when someone calls again", () => {
    const call = start(["bob", "cleo"], false);
    arrive("ann");
    book.answer("c", "bob", true, "bob-1");
    book.answer("c", "cleo", false, "cleo-1");
    expect(start(["bob", "cleo"], false)).toBe(call);
    expect([...call.ringing.keys()]).toEqual(["cleo"]);
    expect(deps.ring.mock.calls.map((c) => c[1] as string)).toEqual([
      "bob",
      "cleo",
      "cleo",
    ]);
  });

  it("notifies again and again, and takes it back from nobody who muted it", () => {
    start(["bob", "cleo"], false, ["cleo"]);
    arrive("ann");
    pass(40_000);
    const rung = deps.ring.mock.calls.map((c) => c[1] as string);
    expect(rung.filter((id) => id === "bob")).toHaveLength(6);
    pass(5_000);
    expect(deps.hush.mock.calls.map((c) => c[1] as string)).toEqual(["bob"]);
  });

  it("tells those in it whom it reached", () => {
    const call = start(["bob", "cleo", "dan"], false);
    arrive("ann");
    const reach = () =>
      Object.fromEntries(book.reach(call).map((r) => [r.userId, r.state]));
    expect(reach()).toEqual({
      bob: "FINDING",
      cleo: "FINDING",
      dan: "FINDING",
    });
    // Bob's window asks for his calls, as an app does that shows them.
    deps.changed.mockClear();
    book.shown("bob");
    expect(deps.changed).toHaveBeenCalledTimes(1);
    book.shown("bob");
    expect(deps.changed).toHaveBeenCalledTimes(1);
    // Two of Cleo's phones took the notification; Dan has none.
    book.notified(call, "cleo", 2);
    book.notified(call, "dan", 0);
    expect(reach()).toEqual({
      bob: "RINGING",
      cleo: "NOTIFIED",
      dan: "FINDING",
    });
    deps.changed.mockClear();
    pass(FIND_MS);
    expect(reach()).toEqual({
      bob: "RINGING",
      cleo: "NOTIFIED",
      dan: "NOWHERE",
    });
    // Time alone told it: the caller's window is asked to look again.
    expect(deps.changed).toHaveBeenCalledTimes(1);
    pass(5_000);
    expect(deps.changed).toHaveBeenCalledTimes(1);
  });

  it("waits for a slow push service before it says that it reached nobody", () => {
    const call = start();
    arrive("ann");
    pass(PUSH_MS - 1000);
    // Nobody knows yet whether his phone took it.
    expect(book.reach(call)[0].state).toBe("FINDING");
    book.notified(call, "bob", 1);
    expect(book.reach(call)[0].state).toBe("NOTIFIED");
    leave("ann");

    const next = start();
    arrive("ann");
    pass(PUSH_MS);
    expect(book.reach(next)[0].state).toBe("NOWHERE");
  });

  it("says when someone uses an app that doesn't show it", () => {
    const call = start(["bob", "cleo"], false);
    arrive("ann");
    using = ["bob", "cleo"];
    book.shown("cleo");
    expect(book.reach(call).map((r) => r.unheard)).toEqual([false, false]);
    book.notified(call, "bob", 0);
    pass(FIND_MS);
    expect(book.reach(call)).toEqual([
      { userId: "bob", state: "NOWHERE", unheard: true },
      { userId: "cleo", state: "RINGING", unheard: false },
    ]);
    book.notified(call, "bob", 1);
    expect(book.reach(call)[0]).toEqual({
      userId: "bob",
      state: "NOTIFIED",
      unheard: true,
    });
  });

  it("calls no app out of date that has shown calls before", () => {
    // Bob's phone was put away three seconds ago: it seems in use, and can't
    // ask for the call.
    book.shown("bob", "bob-1");
    using = ["bob"];
    const call = start();
    arrive("ann");
    book.notified(call, "bob", 1);
    pass(FIND_MS);
    expect(book.reach(call)).toEqual([
      { userId: "bob", state: "NOTIFIED", unheard: false },
    ]);
    pass(RING_MS);
    expect([...call.unheard]).toEqual([]);
  });

  it("remembers for whom it rang unheard to the end", () => {
    const call = start(["bob", "cleo", "dan"], false);
    arrive("ann");
    book.answer("c", "dan", true, "dan-1");
    arrive("dan");
    using = ["bob", "cleo"];
    pass(FIND_MS);
    // Cleo loads the app again in time, and sees it ring.
    book.shown("cleo");
    pass(RING_MS);
    expect([...call.unheard]).toEqual(["bob"]);
    // Rung again in the same call, Bob sees it this time.
    start(["bob"], false);
    book.shown("bob");
    pass(RING_MS);
    expect([...call.unheard]).toEqual([]);
  });

  it.each([
    ["in use, and shows it", { uses: true, shownAt: 1000, devices: 2 }],
    ["in use, in an app that is out of date", { uses: true, devices: 1 }],
    ["the same, without devices", { uses: true, devices: 0 }],
    ["away, with a phone", { devices: 1 }],
    ["away, without a device", { devices: 0 }],
    ["away, and opens it late", { devices: 1, shownAt: 40_000 }],
    ["away, and nobody knows of any devices", {}],
  ] as Array<[string, { uses?: true; shownAt?: number; devices?: number }]>)(
    "doesn't give away who muted it: %s",
    (_name, { uses, shownAt, devices }) => {
      /** All that Ann could see, second by second, until it is over. */
      const seenBy = (direct: boolean, isQuiet: boolean) => {
        vi.clearAllMocks();
        using = uses ? ["bob"] : [];
        inside = [];
        book = new CallBook({
          now: () => now,
          inside: () => inside,
          inUse: (id) => using.includes(id),
          ...deps,
        });
        const from = now;
        const call = start(
          direct ? ["bob"] : ["bob", "cleo"],
          direct,
          isQuiet ? ["bob"] : [],
        );
        arrive("ann");
        const seen: unknown[] = [];
        while (book.of("c")) {
          const at = now - from;
          if (at === 1000 && devices !== undefined) {
            book.notified(call, "bob", devices);
          }
          if (at === shownAt) book.shown("bob", "bob-1");
          seen.push([
            at,
            book.reach(call),
            [...call.ringing.keys()],
            deps.changed.mock.calls.length,
          ]);
          pass(1000);
        }
        return [...seen, now - from, outcome()];
      };
      for (const direct of [true, false]) {
        const open = seenBy(direct, false);
        expect(open.length).toBeGreaterThan(40);
        expect(seenBy(direct, true)).toEqual(open);
      }
    },
  );

  it("gives whoever comes to it late time to take it", () => {
    const call = start();
    arrive("ann");
    pass(RING_MS - 5_000);
    // From the notification, with five seconds left.
    book.shown("bob");
    pass(15_000);
    expect([...call.ringing.keys()]).toEqual(["bob"]);
    expect(deps.over).not.toHaveBeenCalled();
    pass(5_000);
    expect(outcome()).toEqual([["MISSED", 0]]);
  });

  it("gives that time to each window that comes to it late", () => {
    // His computer at home showed it all along; he opens the phone.
    start();
    arrive("ann");
    book.shown("bob", "home");
    pass(RING_MS - 5_000);
    book.shown("bob", "phone");
    // Neither asks for more by asking again.
    pass(10_000);
    book.shown("bob", "home");
    book.shown("bob", "phone");
    pass(9_000);
    expect(deps.over).not.toHaveBeenCalled();
    pass(1000);
    expect(outcome()).toEqual([["MISSED", 0]]);
  });

  it("rings for 75 seconds at most, however many windows come", () => {
    start();
    arrive("ann");
    for (let t = 5000; t < 75_000; t += 5000) {
      pass(5000);
      book.shown("bob", `bob-${t}`);
    }
    pass(4000);
    expect(deps.over).not.toHaveBeenCalled();
    pass(1000);
    expect(outcome()).toEqual([["MISSED", 0]]);
  });

  it("rings no longer for someone who was there from the start", () => {
    start();
    arrive("ann");
    book.shown("bob");
    pass(RING_MS - 1000);
    expect(deps.over).not.toHaveBeenCalled();
    pass(1000);
    expect(outcome()).toEqual([["MISSED", 0]]);
  });

  it("rings for someone who dropped out of the call before", () => {
    // Bob's browser died a moment ago, and nobody has noticed yet.
    now += 60_000;
    inside = ["bob"];
    const call = start();
    arrive("ann");
    pass(5_000);
    expect([...call.ringing.keys()]).toEqual(["bob"]);
    expect(book.people(call)).toEqual(["ann"]);
    book.reported("c", "bob", "bob-2", true);
    expect(call.ringing.size).toBe(0);
    expect(call.answeredAt).toBe(now);
  });

  it("isn't mistaken for one from before a restart", () => {
    arrive("ann");
    const call = start();
    expect(call.id).toBe("call-1");
    leave("ann");
    expect(outcome()).toEqual([["MISSED", 0]]);
  });

  it("is taken up after a restart, and not made up later", () => {
    arrive("ann");
    expect(book.of("c")?.answeredAt).toBe(START);
    // The other one's report may take a while.
    pass(15_000);
    arrive("bob");
    pass(60_000);
    expect(deps.over).not.toHaveBeenCalled();
    leave("bob");
    expect(book.of("c")).toBeUndefined();
    arrive("ann");
    expect(book.of("c")).toBeUndefined();
  });
});

describe("the notifications of a call", () => {
  const device = (endpoint: string, more: Partial<Subscription> = {}) => ({
    endpoint,
    userId: "bob",
    serverId: "",
    p256dh: "",
    auth: "",
    drivePath: "/d/chat",
    hideText: false,
    ...more,
  });
  const android = device("https://fcm.googleapis.com/1");
  const iphone = device("https://web.push.apple.com/2");
  const call: Call = {
    id: "call-1",
    conversationId: "c 1",
    direct: true,
    callerId: "ann",
    video: true,
    startedAt: START,
    answeredAt: null,
    ringing: new Map(),
    declined: false,
    coming: new Map(),
    settled: 0,
    told: "",
    unheard: new Set(),
  };
  const ring = () => call.ringing.get("bob")!;
  beforeEach(() => {
    call.ringing.set("bob", {
      since: START,
      until: START + RING_MS,
      remindAt: 0,
      quiet: false,
      shown: false,
      windows: new Set(),
      notified: null,
      unheard: false,
    });
    call.unheard.clear();
  });
  const setUp = (devices: Subscription[], group: string | null = null) => {
    const state = {
      active: false,
      showsCalls: false,
      chiming: false,
      now: START,
      status: 201,
      /** How long a push service takes. */
      takesMs: 0,
    };
    const removed: string[] = [];
    const sent: Array<[string, PushPayload, number]> = [];
    /** How many devices took each ring. */
    const took: number[] = [];
    const waited: number[] = [];
    /** Who hears of it by the message in the conversation. */
    const missed: string[] = [];
    const push = new CallPush({
      now: () => state.now,
      wait: async (ms) => {
        waited.push(ms);
      },
      names: async () => ({ caller: "Ann", group }),
      devices: async () => devices,
      isActive: () => state.active,
      showsCalls: () => state.showsCalls,
      isChiming: () => state.chiming,
      missed: async (_call, userId) => void missed.push(userId),
      send: async (to, payload, ttl) => {
        sent.push([to.endpoint, payload, ttl]);
        state.now += state.takesMs;
        return state.status;
      },
      remove: async (endpoint) => void removed.push(endpoint),
      sent: (_call, _userId, count) => took.push(count),
    });
    const titles = () => sent.map(([to, { title }]) => [to.at(-1), title]);
    return { push, state, sent, titles, took, waited, removed, missed };
  };

  it("ring a phone again, and an iPhone once, where they pile up", async () => {
    const { push, sent, titles } = setUp([android, iphone]);
    await push.ring(call, "bob");
    await push.ring(call, "bob");
    expect(titles()).toEqual([
      ["1", "📞 Incoming video call from Ann"],
      ["2", "📞 Incoming video call from Ann"],
      ["1", "📞 Incoming video call from Ann"],
    ]);
    expect(sent[0][1]).toMatchObject({
      body: "Tap to answer.",
      path: "/d/chat?dm=c%201",
      tag: "call:c 1",
      silent: false,
    });
    // Not shown once it would be too late to answer.
    expect(sent[0][2]).toBe(45);
    await push.hush(call, "bob", "UNANSWERED");
    expect(titles().slice(3)).toEqual([
      ["1", "Missed call from Ann"],
      ["2", "Missed call from Ann"],
    ]);
    expect(sent[3][1]).toMatchObject({
      body: "Tap to call back.",
      silent: true,
    });
  });

  it("say which group it is in, and who calls", async () => {
    const { push, sent } = setUp([android], "Lunch");
    await push.ring(call, "bob");
    await push.hush(call, "bob", "UNANSWERED");
    expect(sent.map(([, { title, body }]) => [title, body])).toEqual([
      ["📞 Incoming video call in Lunch", "Ann is calling. Tap to answer."],
      ["Missed call from Ann", "In Lunch. Tap to call back."],
    ]);
  });

  it("tell how many devices took them", async () => {
    const { push, state, took } = setUp([android, iphone]);
    await push.ring(call, "bob");
    // Gone, as a push service says of a browser that was uninstalled.
    state.status = 410;
    await push.ring(call, "bob");
    // The iPhone has its one notification, which counts on.
    expect(took).toEqual([2, 1]);
    const none = setUp([]);
    await none.push.ring(call, "bob");
    expect(none.took).toEqual([0]);
  });

  it("try an iPhone again until it took one", async () => {
    const { push, state, sent, took } = setUp([iphone]);
    state.status = 500;
    await push.ring(call, "bob");
    expect(took).toEqual([0]);
    state.status = 201;
    await push.ring(call, "bob");
    await push.ring(call, "bob");
    expect(sent).toHaveLength(2);
    expect(took).toEqual([0, 1, 1]);
  });

  it.each([404, 410])(
    "forget an address that has ended, but not at the first %i",
    async (status) => {
      const { push, state, sent, removed } = setUp([iphone, android]);
      state.status = status;
      const again = async (ms: number) => {
        state.now += ms;
        await push.ring(call, "bob");
      };
      for (const ms of [0, 8000, 8000, 8000]) await again(ms);
      expect(removed).toEqual([]);
      await again(8000);
      expect(removed).toEqual([iphone.endpoint, android.endpoint]);
      // Nor does it hear that the call was missed.
      sent.length = 0;
      await push.hush(call, "bob", "UNANSWERED");
      expect(sent).toEqual([]);
    },
  );

  it("keep an address that took one in between", async () => {
    const { push, state, removed } = setUp([android]);
    for (const status of [410, 410, 201, 410, 410]) {
      state.status = status;
      await push.ring(call, "bob");
      state.now += 8000;
    }
    expect(removed).toEqual([]);
  });

  it("go to nobody who muted it, which the caller can't tell", async () => {
    const { push, state, sent, took, waited } = setUp([android, iphone]);
    state.takesMs = 400;
    await push.ring(call, "bob");
    expect(sent).toHaveLength(2);
    ring().quiet = true;
    await push.ring(call, "bob");
    // As many took it, and no sooner than the last time in truth.
    expect(sent).toHaveLength(2);
    expect(took).toEqual([2, 2]);
    expect(waited).toEqual([800]);
    // In use, the window is waited for as well.
    state.active = true;
    await push.ring(call, "bob");
    expect(waited).toEqual([800, 2500, 800]);
    ring().shown = true;
    await push.ring(call, "bob");
    expect(took).toEqual([2, 2, 2]);
  });

  it("say so where it rang when it was answered elsewhere", async () => {
    const tablet = device("https://fcm.googleapis.com/3");
    const { push, sent } = setUp([android, iphone, tablet]);
    await push.ring(call, "bob");
    await push.hush(call, "bob", "ANSWERED", android.endpoint);
    expect(sent.slice(3).map(([to, { body }]) => [to.at(-1), body])).toEqual([
      ["3", "You answered on another device."],
    ]);
  });

  it("start anew where it rings again while they say how the last went", async () => {
    const { push, titles } = setUp([android, iphone]);
    await push.ring(call, "bob");
    const told = push.hush(call, "bob", "DECLINED");
    await Promise.all([told, push.ring(call, "bob")]);
    await push.hush(call, "bob", "UNANSWERED");
    expect(titles()).toEqual([
      ["1", "📞 Incoming video call from Ann"],
      ["2", "📞 Incoming video call from Ann"],
      ["1", "Call from Ann"],
      ["1", "📞 Incoming video call from Ann"],
      ["2", "📞 Incoming video call from Ann"],
      ["1", "Missed call from Ann"],
      ["2", "Missed call from Ann"],
    ]);
  });

  it("stay away while they see it ring in the chat, and after the end", async () => {
    const { push, state, sent, waited, missed } = setUp([android]);
    state.active = true;
    ring().shown = true;
    await push.ring(call, "bob");
    await push.hush(call, "bob", "ANSWERED");
    expect(missed).toEqual([]);
    // They may leave the chat and never learn of it: the conversation tells.
    await push.hush(call, "bob", "UNANSWERED");
    expect(sent).toEqual([]);
    expect(missed).toEqual(["bob"]);
    expect(waited).toEqual([]);
    state.active = false;
    state.now = START + RING_MS;
    await push.ring(call, "bob");
    expect(sent).toEqual([]);
  });

  it("reach someone who just left the desk where it rings", async () => {
    const desk = device("https://fcm.googleapis.com/4");
    const { push, state, titles, missed } = setUp([android]);
    state.active = true;
    ring().shown = true;
    state.now = START + 7_000;
    await push.ring(call, "bob");
    expect(titles()).toEqual([]);
    state.now = START + 8_000;
    await push.ring(call, "bob");
    expect(titles()).toEqual([["1", "📞 Incoming video call from Ann"]]);
    await push.hush(call, "bob", "UNANSWERED");
    expect(titles()[1]).toEqual(["1", "Missed call from Ann"]);
    expect(missed).toEqual([]);
    // The desk rings by itself.
    const there = setUp([desk]);
    Object.assign(there.state, { active: true, chiming: true });
    there.state.now = START + 8_000;
    await there.push.ring(call, "bob");
    expect(there.titles()).toEqual([]);
    expect(there.took).toEqual([0]);
  });

  it("don't give a mute away when someone left the desk where it rings", async () => {
    for (const quiet of [false, true]) {
      const { push, state, took } = setUp([android]);
      state.active = true;
      Object.assign(ring(), { shown: true, quiet });
      state.now = START + 7_000;
      await push.ring(call, "bob");
      expect(took).toEqual([]);
      state.now = START + 8_000;
      await push.ring(call, "bob");
      expect(took).toEqual([1]);
      state.chiming = true;
      await push.ring(call, "bob");
      expect(took).toEqual([1, 0]);
    }
  });

  it("come after all when the app they use doesn't show the call", async () => {
    // An app from before there were calls: in use, and asks for none.
    const { push, state, sent, waited, took } = setUp([android]);
    state.active = true;
    await push.ring(call, "bob");
    expect(waited).toEqual([2500]);
    expect(sent.map(([, { title, body }]) => [title, body])).toEqual([
      [
        "📞 Incoming video call from Ann",
        "Tap to answer. If no call shows, close Power Chat and open it again: it is out of date.",
      ],
    ]);
    expect(took).toEqual([1]);
  });

  it("don't call an app out of date that was just put away", async () => {
    const { push, state, sent } = setUp([android]);
    state.active = true;
    state.showsCalls = true;
    await push.ring(call, "bob");
    expect(sent.map(([, { body }]) => body)).toEqual(["Tap to answer."]);
  });

  it("say with the missed call that the app is out of date", async () => {
    const { push, state, sent } = setUp([iphone]);
    state.active = true;
    await push.ring(call, "bob");
    // It rang to the end, and no window of Bob's showed it.
    call.unheard.add("bob");
    await push.hush(call, "bob", "UNANSWERED");
    expect(sent.at(-1)![1]).toMatchObject({
      title: "Missed call from Ann",
      body: "It didn't ring: Power Chat is out of date on a device of yours. Close it there and open it again, then call back.",
    });
  });

  it("wait a moment for a window in use to show the call", async () => {
    const { push, state, sent } = setUp([android]);
    state.active = true;
    const pushing = new CallPush({
      now: () => START,
      wait: async () => {
        // The window asked for the call meanwhile.
        ring().shown = true;
      },
      names: async () => ({ caller: "Ann", group: null }),
      devices: async () => [android],
      isActive: () => true,
      showsCalls: () => true,
      isChiming: () => false,
      missed: async () => undefined,
      remove: async () => undefined,
      send: async (to, payload, ttl) => {
        sent.push([to.endpoint, payload, ttl]);
        return 201;
      },
      sent: vi.fn(),
    });
    await pushing.ring(call, "bob");
    expect(sent).toEqual([]);
    // Answered meanwhile, there is nothing to say either.
    call.ringing.delete("bob");
    await push.ring(call, "bob");
    expect(sent).toEqual([]);
  });

  it("name nobody where the text is hidden", async () => {
    const { push, sent } = setUp([{ ...android, hideText: true }], "Lunch");
    await push.ring(call, "bob");
    await push.hush(call, "bob", "UNANSWERED");
    expect(JSON.stringify(sent)).not.toMatch(/Ann|Lunch/);
    expect(sent.map(([, { title }]) => title)).toEqual([
      "📞 Incoming call",
      "Missed call",
    ]);
  });
});

describe("what a call leaves in the conversation", () => {
  it("says how it went", () => {
    expect(callEnded("MISSED", 0)).toBe("Missed call");
    expect(callEnded("DECLINED", 0)).toBe("Declined call");
    expect(callEnded("ANSWERED", 300)).toBe("Call, 1 s");
    expect(callEnded("ANSWERED", 59_400)).toBe("Call, 59 s");
    expect(callEnded("ANSWERED", 12 * 60_000)).toBe("Call, 12 min");
    expect(callEnded("ANSWERED", 60 * 60_000)).toBe("Call, 1 h");
    expect(callEnded("ANSWERED", 65 * 60_000)).toBe("Call, 1 h 5 min");
    expect(wentUnanswered("Missed call")).toBe(true);
    expect(wentUnanswered("Call, 12 min")).toBe(false);
  });
  it("is told by its id", () => {
    expect(isCallNote(callNoteId("x"))).toBe(true);
    expect(isCallNote("9b2e7a30-call-")).toBe(false);
  });
});

describe("the calls in someone's conversations", () => {
  it("are told though one of them can't be read", async () => {
    const book = new CallBook({
      now: () => START,
      inside: () => [],
      inUse: () => false,
      changed: vi.fn(),
      ring: vi.fn(),
      hush: vi.fn(),
      over: vi.fn(),
    });
    for (const id of ["broken", "theirs", "mine"]) {
      const others = [{ id: "bob", quiet: false }];
      const about = { conversationId: id, direct: true, video: false };
      book.start({ id: `call-${id}`, callerId: "ann", others, ...about });
    }
    const api = Object.create(
      PowerChatApiSubgraph.prototype,
    ) as PowerChatApiSubgraph;
    const people = (...ids: string[]) => ({
      kind: "DIRECT",
      participants: ids.map((id) => ({ id, name: id })),
    });
    const conversations: Record<string, object> = {
      theirs: people("ann", "cleo"),
      mine: people("ann", "bob"),
    };
    Object.defineProperty(api, "calls", { value: book });
    Object.defineProperty(api, "lockouts", {
      value: { shutOut: () => Promise.resolve(false) },
    });
    Object.defineProperty(api, "glance", {
      value: (id: string) =>
        conversations[id]
          ? Promise.resolve({ conversation: conversations[id] })
          : Promise.reject(new Error("Couldn't be read.")),
    });
    const reached = async () =>
      (await api.callsOf("ann")).map((c) => c.reach.map((r) => r.state));
    expect(await reached()).toEqual([["FINDING"], ["FINDING"]]);
    const seen = await api.callsOf("bob");
    expect(seen.map(({ id, callerName }) => [id, callerName])).toEqual([
      ["call-mine", "ann"],
    ]);
    // Bob's app asked, so it shows his calls. Whom a call reached is for
    // those in it: for Ann, who called, and not for Bob.
    expect(seen[0].reach).toEqual([]);
    expect(await reached()).toEqual([["RINGING"], ["RINGING"]]);
  });
});
