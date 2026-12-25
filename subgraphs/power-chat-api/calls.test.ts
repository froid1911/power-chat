import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  callEnded,
  callNoteId,
  isCallNote,
  wentUnanswered,
} from "../../editors/power-chat/lib/call-note.js";
import { type Call, CallBook, CallPush, RING_MS } from "./calls.js";
import { PowerChatApiSubgraph } from "./index.js";
import type { PushPayload } from "./push-send.js";
import type { Subscription } from "./push-store.js";

const START = 1_000_000;

describe("a call", () => {
  let now: number;
  let inside: string[];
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
    book = new CallBook({
      now: () => now,
      inside: () => inside,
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

  it("notifies again and again, but nobody who muted it", () => {
    start(["bob", "cleo"], false, ["cleo"]);
    arrive("ann");
    pass(40_000);
    expect(deps.ring.mock.calls.map((c) => c[1] as string)).toEqual(
      Array(4).fill("bob"),
    );
    pass(5_000);
    expect(deps.hush).toHaveBeenCalledTimes(1);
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
    ringing: new Map([
      ["bob", { until: START + RING_MS, remindAt: 0, quiet: false }],
    ]),
    declined: false,
    coming: new Map(),
    settled: 0,
  };
  const setUp = (devices: Subscription[], group: string | null = null) => {
    const state = { active: false, now: START };
    const sent: Array<[string, PushPayload, number]> = [];
    const push = new CallPush({
      now: () => state.now,
      names: async () => ({ caller: "Ann", group }),
      devices: async () => devices,
      isActive: () => state.active,
      isChiming: () => false,
      send: async (to, payload, ttl) => {
        sent.push([to.endpoint, payload, ttl]);
      },
    });
    const titles = () => sent.map(([to, { title }]) => [to.at(-1), title]);
    return { push, state, sent, titles };
  };

  it("ring a phone again, and an iPhone once, where they pile up", async () => {
    const { push, sent, titles } = setUp([android, iphone]);
    await push.ring(call, "bob");
    await push.ring(call, "bob");
    expect(titles()).toEqual([
      ["1", "Ann is calling"],
      ["2", "Ann is calling"],
      ["1", "Ann is calling"],
    ]);
    expect(sent[0][1]).toMatchObject({
      body: "Video call. Tap to answer.",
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
    expect(sent[3][1].silent).toBe(true);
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

  it("stay away while they look at the chat, and after the end", async () => {
    const { push, state, sent } = setUp([android]);
    state.active = true;
    await push.ring(call, "bob");
    await push.hush(call, "bob", "UNANSWERED");
    expect(sent).toEqual([]);
    state.active = false;
    state.now = START + RING_MS;
    await push.ring(call, "bob");
    expect(sent).toEqual([]);
  });

  it("name nobody where the text is hidden", async () => {
    const { push, sent } = setUp([{ ...android, hideText: true }], "Lunch");
    await push.ring(call, "bob");
    await push.hush(call, "bob", "UNANSWERED");
    expect(JSON.stringify(sent)).not.toMatch(/Ann|Lunch/);
    expect(sent.map(([, { title }]) => title)).toEqual([
      "Incoming call",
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
    Object.defineProperty(api, "glance", {
      value: (id: string) =>
        conversations[id]
          ? Promise.resolve({ conversation: conversations[id] })
          : Promise.reject(new Error("Couldn't be read.")),
    });
    const seen = await api.callsOf("bob");
    expect(seen.map(({ id, callerName }) => [id, callerName])).toEqual([
      ["call-mine", "ann"],
    ]);
  });
});
