import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatEvent, Talk, TalkCall } from "./api.js";
import { can, canPostIn } from "./server.js";
import {
  botsIn,
  createTalkStore,
  crowdOf,
  otherIn,
  talkAsServer,
  type TalkSource,
  talkTitle,
} from "./talks.js";

const person = (userId: string) => ({
  userId,
  userName: userId.toUpperCase(),
  avatarColor: null,
  online: false,
  blocked: false,
  picture: null,
});
const talk = (id: string, more: Partial<Talk> = {}): Talk => ({
  id,
  kind: "DIRECT",
  name: null,
  createdBy: "me",
  createdAt: "2026-12-22T10:00:00.000Z",
  lastMessageAt: null,
  participants: [person("me"), person("ann")],
  unread: 0,
  muted: false,
  ...more,
});
const message = (serverId: string, authorId: string) =>
  ({
    kind: "MESSAGE_CREATED",
    serverId,
    message: { authorId, createdAt: "2026-12-22T11:00:00.000Z" },
  }) as unknown as ChatEvent;

describe("how a conversation looks", () => {
  it("keeps its name when a bot joins a group, and counts it apart", () => {
    const people = ["me", "ann", "bob", "bot:1"].map(person);
    const group = talk("g", { kind: "GROUP", participants: people });
    expect(talkTitle(group, "me")).toBe("ANN, BOB");
    expect(crowdOf(group)).toBe("3 people and a bot");
    expect(botsIn(group).map(({ userId }) => userId)).toEqual(["bot:1"]);
    const more = { ...group, participants: [...people, person("bot:2")] };
    expect(crowdOf(more)).toBe("3 people and 2 bots");
    const alone = { ...group, participants: [people[0], people[3]] };
    expect(crowdOf(alone)).toBe("1 person and a bot");
    const withBot = talk("d", { participants: [person("me"), people[3]] });
    expect(talkTitle(withBot, "me")).toBe("BOT:1");
    expect(botsIn(withBot)).toEqual([]);
  });

  it("is called by its name, or by who else is in it", () => {
    const group = talk("g", {
      kind: "GROUP",
      participants: ["me", "ann", "bob"].map(person),
    });
    expect(talkTitle(talk("a"), "me")).toBe("ANN");
    expect(talkTitle(group, "me")).toBe("ANN, BOB");
    expect(talkTitle({ ...group, name: "Launch" }, "me")).toBe("Launch");
    expect(talkTitle({ ...group, participants: [person("me")] }, "me")).toBe(
      "Just you",
    );
    expect(otherIn(talk("a"), "me")?.userId).toBe("ann");
    expect(otherIn(group, "me")).toBeUndefined();
  });
  it("lets those in it write, and nobody else", () => {
    const { state, channel } = talkAsServer(talk("a"), "me");
    expect(canPostIn(state, "ann", channel)).toBe(true);
    expect(canPostIn(state, "eve", channel)).toBe(false);
    expect(can(state, "ann", "MENTION_EVERYONE")).toBe(true);
  });
});

describe("the list", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const setUp = () => {
    let answer: Talk[] = [talk("a"), talk("b")];
    let behind: boolean | Error = false;
    let emit: (event: ChatEvent) => void = () => undefined;
    let status: (connected: boolean) => void = () => undefined;
    const stopEvents = vi.fn();
    const source = {
      graphqlBase: "http://x",
      viewerId: "me",
      talks: vi.fn(async () => answer),
      calls: vi.fn(async (): Promise<TalkCall[] | null> => null),
      talksCatchingUp: vi.fn(async () => {
        if (behind instanceof Error) throw behind;
        return behind;
      }),
      markRead: vi.fn(async () => true),
      myEvents: vi.fn((onEvent: typeof emit, onStatus: typeof status) => {
        emit = onEvent;
        status = onStatus;
        return stopEvents;
      }),
    };
    /** The notifications it would take down. */
    const down: string[] = [];
    const store = createTalkStore(60_000, 250, 10_000, {
      async askTidily(ask, isRead) {
        const talks = await ask();
        const tags = ["a:a", "b:b", "s:a", "call:a"];
        down.push(...tags.filter((tag) => isRead(talks, tag)));
        return talks;
      },
      takeDown: async (tag) => void down.push(tag),
    });
    const api = source as unknown as TalkSource;
    return {
      store,
      api,
      source,
      down,
      stopEvents,
      emit: (event: ChatEvent) => emit(event),
      connect: (on: boolean) => status(on),
      answerWith: (talks: Talk[]) => (answer = talks),
      behindIs: (value: boolean | Error) => (behind = value),
      ids: () => store.get(api)?.map((t) => `${t.id}:${t.unread}`),
    };
  };
  const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

  it("moves a conversation up with a message, and counts it", async () => {
    const { store, api, emit, ids } = setUp();
    store.watch(api, () => undefined);
    await settle();
    emit(message("b", "ann"));
    emit(message("b", "ann"));
    expect(ids()).toEqual(["b:2", "a:0"]);
    emit(message("a", "me"));
    expect(ids()).toEqual(["a:0", "b:2"]);
    store.markRead(api, "b");
    expect(ids()).toEqual(["a:0", "b:0"]);
  });

  it("counts nothing that is read as it arrives", async () => {
    const { store, api, emit, ids } = setUp();
    store.watch(api, () => undefined);
    await settle();
    store.onEvent(api, (event) => store.markRead(api, event.serverId));
    emit(message("a", "ann"));
    expect(ids()).toEqual(["a:0", "b:0"]);
  });

  it("follows what was read on another device", async () => {
    const { store, api, source, down, emit, answerWith, ids } = setUp();
    answerWith([talk("a", { unread: 2 }), talk("b", { unread: 1 })]);
    store.watch(api, () => undefined);
    await settle();
    expect(down).toEqual([]);
    // Its missed call too, but not one that rings.
    source.calls.mockResolvedValue([{ conversationId: "b" } as TalkCall]);
    emit({ kind: "CALL", serverId: "b" } as ChatEvent);
    answerWith([talk("a"), talk("b", { unread: 1 })]);
    emit({ kind: "READ", serverId: "a" } as ChatEvent);
    // A channel of a server: nothing to do with these.
    emit({ kind: "READ", serverId: "s", channelId: "a" } as ChatEvent);
    await settle(300);
    expect(ids()).toEqual(["a:0", "b:1"]);
    expect(down).toEqual(["a:a", "call:a"]);
    expect(source.talks).toHaveBeenCalledTimes(2);
    // Read here, it needs no asking.
    store.markRead(api, "b");
    emit({ kind: "READ", serverId: "b" } as ChatEvent);
    await settle(300);
    expect(ids()).toEqual(["a:0", "b:0"]);
    expect(down).toEqual(["a:a", "call:a", "b:b"]);
    expect(source.talks).toHaveBeenCalledTimes(2);
  });

  it("asks again for one it doesn't know, once for several events", async () => {
    const { store, api, source, emit, answerWith, ids } = setUp();
    store.watch(api, () => undefined);
    await settle();
    answerWith([talk("new", { unread: 1 })]);
    emit(message("new", "ann"));
    emit({ kind: "CONVERSATION_UPDATED", serverId: "new" } as ChatEvent);
    await settle(300);
    expect(source.talks).toHaveBeenCalledTimes(2);
    expect(ids()).toEqual(["new:1"]);
  });

  it("says while the server is catching up, and asks again soon until it has", async () => {
    const { store, api, source, answerWith, behindIs, ids } = setUp();
    behindIs(true);
    const stop = store.watch(api, () => undefined);
    await settle();
    expect(store.catchingUp(api)).toBe(true);
    await settle(10_000);
    expect(source.talks).toHaveBeenCalledTimes(2);

    answerWith([talk("late")]);
    behindIs(false);
    await settle(10_000);
    expect(store.catchingUp(api)).toBe(false);
    expect(ids()).toEqual(["late:0"]);
    await settle(20_000);
    expect(source.talks).toHaveBeenCalledTimes(3);

    behindIs(true);
    await settle(60_000);
    stop();
    const asked = source.talks.mock.calls.length;
    await settle(120_000);
    expect(source.talks).toHaveBeenCalledTimes(asked);
  });

  it("stops saying so when that can't be asked, and still lists", async () => {
    const { store, api, behindIs, ids } = setUp();
    behindIs(true);
    store.watch(api, () => undefined);
    await settle();
    behindIs(new Error("unknown field"));
    await settle(10_000);
    expect(store.catchingUp(api)).toBe(false);
    expect(ids()).toEqual(["a:0", "b:0"]);
  });

  it("knows the calls as they are after the last word of them", async () => {
    const { store, api, source, emit } = setUp();
    const told = vi.fn();
    const ringing = { id: "call-1", conversationId: "a" } as TalkCall;
    source.calls.mockResolvedValue([]);
    store.watch(api, told);
    await settle();
    // Asked just before it rang: that answer says nothing about it.
    let late = (_: TalkCall[]) => undefined as void;
    source.calls.mockImplementationOnce(
      () => new Promise<TalkCall[]>((resolve) => (late = resolve)),
    );
    source.calls.mockResolvedValue([ringing]);
    emit({ kind: "CALL", serverId: "a" } as ChatEvent);
    const known = store.refreshCalls(api).then(() => store.calls(api));
    late([]);
    expect(await known).toEqual([ringing]);
    // While there is one, a lost word of its end isn't missed for long.
    source.calls.mockResolvedValue([]);
    await settle(5_000);
    expect(store.calls(api)).toEqual([]);
    const asked = source.calls.mock.calls.length;
    await settle(20_000);
    expect(source.calls).toHaveBeenCalledTimes(asked);
  });

  it("shows nothing any more to someone who is banned, but keeps it while offline", async () => {
    const { store, api, source, ids } = setUp();
    source.calls.mockResolvedValue([
      { id: "call-1", conversationId: "a" } as TalkCall,
    ]);
    store.watch(api, () => undefined);
    await settle();
    const refuse = (code: string) => {
      const error = Object.assign(new Error(), { code });
      source.talks.mockRejectedValueOnce(error);
      source.calls.mockRejectedValueOnce(error);
      return Promise.all([store.refresh(api), store.refreshCalls(api)]);
    };
    await refuse("UNREACHABLE");
    expect(ids()).toEqual(["a:0", "b:0"]);
    expect(store.calls(api)).toHaveLength(1);
    await refuse("BANNED");
    expect(ids()).toEqual([]);
    expect(store.calls(api)).toEqual([]);
  });

  it("stays read when a list that was asked for before the server knew says otherwise", async () => {
    const { store, api, source, answerWith, ids } = setUp();
    answerWith([talk("a", { unread: 2 })]);
    store.watch(api, vi.fn());
    await settle();
    let known = (_: boolean): void => undefined;
    source.markRead.mockReturnValueOnce(new Promise((done) => (known = done)));
    store.markRead(api, "a");
    // The app opens: it asks for the list again, and the answer is quicker.
    void store.refresh(api);
    await settle();
    expect(ids()).toEqual(["a:0"]);
    // Something new came while the server heard of it: that one counts.
    answerWith([talk("a", { unread: 1 })]);
    known(true);
    await settle(300);
    expect(ids()).toEqual(["a:1"]);
  });

  it("keeps counting what came after the mark, whatever an older list says", async () => {
    const { store, api, source, emit, answerWith, ids } = setUp();
    answerWith([talk("a", { unread: 2 })]);
    store.watch(api, vi.fn());
    await settle();
    source.markRead.mockReturnValueOnce(new Promise(() => undefined));
    store.markRead(api, "a", "2026-12-22T10:30:00.000Z");
    emit(message("a", "ann"));
    answerWith([talk("a", { unread: 3 })]);
    void store.refresh(api);
    await settle();
    expect(ids()).toEqual(["a:1"]);
  });

  it("asks again where a mark leaves something further down", async () => {
    const { store, api, source, answerWith, ids } = setUp();
    const lastMessageAt = "2026-12-22T11:00:00.000Z";
    answerWith([talk("a", { unread: 3, lastMessageAt })]);
    store.watch(api, vi.fn());
    await settle();
    answerWith([talk("a", { unread: 1, lastMessageAt })]);
    store.markRead(api, "a", "2026-12-22T10:30:00.000Z");
    await settle(300);
    expect(ids()).toEqual(["a:1"]);
    // Up to the last one there is nothing to ask.
    const asked = source.talks.mock.calls.length;
    store.markRead(api, "a", lastMessageAt);
    await settle(300);
    expect(ids()).toEqual(["a:0"]);
    expect(source.talks).toHaveBeenCalledTimes(asked);
  });

  it("keeps the number while someone reads down, until the server says the new one", async () => {
    const { store, api, answerWith, ids } = setUp();
    const lastMessageAt = "2026-12-22T11:00:00.000Z";
    const seen: (string[] | undefined)[] = [];
    answerWith([talk("a", { unread: 9, lastMessageAt })]);
    store.watch(api, () => seen.push(ids()));
    await settle();
    for (const [minute, unread] of [
      [10, 6],
      [20, 3],
    ]) {
      answerWith([talk("a", { unread, lastMessageAt })]);
      store.markRead(api, "a", `2026-12-22T10:${minute}:00.000Z`);
      await settle(300);
      expect(ids()).toEqual([`a:${unread}`]);
    }
    expect(seen.flat()).not.toContain("a:0");
    // The end shows: gone at once.
    store.markRead(api, "a", lastMessageAt);
    expect(ids()).toEqual(["a:0"]);
  });

  it("goes at once at the end, also where one's own message is the last", async () => {
    const { store, api, source, answerWith, ids } = setUp();
    const lastMessageAt = "2026-12-22T11:00:00.000Z";
    const others = "2026-12-22T10:50:00.000Z";
    answerWith([talk("a", { unread: 3, lastMessageAt })]);
    store.watch(api, vi.fn());
    await settle();
    // Not where it shows only what was there before.
    store.markRead(api, "a", others, others);
    expect(ids()).toEqual(["a:3"]);
    store.markRead(api, "a", others, lastMessageAt);
    expect(ids()).toEqual(["a:0"]);
    expect(source.markRead).toHaveBeenLastCalledWith("a", "a", others);
  });

  it("asks for the number also where the mark before got lost", async () => {
    const { store, api, source, answerWith, ids } = setUp();
    const lastMessageAt = "2026-12-22T11:00:00.000Z";
    answerWith([talk("a", { unread: 9, lastMessageAt })]);
    store.watch(api, vi.fn());
    await settle();
    source.markRead.mockRejectedValueOnce(new Error("offline"));
    store.markRead(api, "a", "2026-12-22T10:10:00.000Z");
    await settle(300);
    expect(ids()).toEqual(["a:9"]);
    answerWith([talk("a", { unread: 3, lastMessageAt })]);
    store.markRead(api, "a", "2026-12-22T10:20:00.000Z");
    await settle(300);
    expect(ids()).toEqual(["a:3"]);
  });

  it("asks again where a mark overtook the list that was on its way", async () => {
    const { store, api, source, answerWith, ids } = setUp();
    answerWith([talk("a", { unread: 1 }), talk("b")]);
    store.watch(api, vi.fn());
    await settle();
    answerWith([talk("a"), talk("b", { unread: 1 })]);
    void store.refresh(api);
    store.markRead(api, "a");
    await settle(300);
    expect(ids()).toEqual(["a:0", "b:1"]);
    expect(source.talks).toHaveBeenCalledTimes(3);
  });

  it("counts again what the server never heard was read", async () => {
    const { store, api, source, answerWith, ids } = setUp();
    answerWith([talk("a", { unread: 2 })]);
    store.watch(api, vi.fn());
    await settle();
    source.markRead.mockRejectedValueOnce(new Error("offline"));
    store.markRead(api, "a");
    expect(ids()).toEqual(["a:0"]);
    await settle();
    void store.refresh(api);
    await settle();
    expect(ids()).toEqual(["a:2"]);
  });

  it("isn't undone by an answer that was on its way", async () => {
    const { store, api, source, emit, ids } = setUp();
    store.watch(api, () => undefined);
    await settle();
    let late = (_: Talk[]) => undefined as void;
    source.talks.mockImplementationOnce(
      () => new Promise<Talk[]>((resolve) => (late = resolve)),
    );
    void store.refresh(api);
    emit(message("b", "ann"));
    late([talk("a"), talk("b")]);
    await settle();
    expect(ids()).toEqual(["b:1", "a:0"]);
  });

  it("asks again when a message overtook the list that was on its way", async () => {
    const { store, api, source, emit, answerWith, ids } = setUp();
    const stop = store.watch(api, () => undefined);
    await settle();
    const overtaken = async () => {
      let late = (_: Talk[]) => undefined as void;
      source.talks.mockImplementationOnce(
        () => new Promise<Talk[]>((resolve) => (late = resolve)),
      );
      void store.refresh(api);
      emit(message("b", "ann"));
      late([talk("a"), talk("b"), talk("new")]);
      await settle();
    };
    await overtaken();
    expect(ids()).toEqual(["b:1", "a:0"]);
    answerWith([talk("b", { unread: 1 }), talk("a"), talk("new")]);
    await settle(300);
    expect(ids()).toEqual(["b:1", "a:0", "new:0"]);
    // Not where nobody looks any more.
    await overtaken();
    const asked = source.talks.mock.calls.length;
    stop();
    await settle(120_000);
    expect(source.talks).toHaveBeenCalledTimes(asked);
  });

  it("is there with the first answer, however many questions follow", async () => {
    const { store, api, source, connect, ids } = setUp();
    const late = <T>(value: T) =>
      new Promise<T>((done) => setTimeout(() => done(value), 3000));
    source.talks.mockImplementation(() => late([talk("a")]));
    source.calls.mockImplementation(() => late(null));
    store.watch(api, () => undefined);
    await settle(1000);
    // Everything is asked for once more when the live stream is up.
    connect(true);
    await settle(1999);
    expect(ids()).toBeUndefined();
    await settle(1);
    expect(ids()).toEqual(["a:0"]);
  });

  it("isn't undone by the answer to an earlier question", async () => {
    const { store, api, source, ids } = setUp();
    store.watch(api, () => undefined);
    await settle();
    let late = (_: Talk[]) => undefined as void;
    source.talks.mockImplementationOnce(
      () => new Promise<Talk[]>((resolve) => (late = resolve)),
    );
    void store.refresh(api);
    await store.refresh(api);
    late([talk("gone")]);
    await settle();
    expect(ids()).toEqual(["a:0", "b:0"]);
  });

  it("isn't asked for again when that was just done", async () => {
    const { store, api, source, answerWith } = setUp();
    const opened = Date.now();
    store.watch(api, () => undefined);
    store.renew(api, opened);
    expect(source.talks).toHaveBeenCalledTimes(1);
    expect(store.listedAt(api)).toBe(0);
    await settle(1000);
    expect(store.listedAt(api)).toBe(opened);
    answerWith([talk("a")]);
    store.renew(api, opened + 1000);
    await settle(500);
    expect(source.talks).toHaveBeenCalledTimes(2);
    expect(store.listedAt(api)).toBe(opened + 1000);
  });

  it("catches up after the stream was down, and stops with its last viewer", async () => {
    const { store, api, source, stopEvents, connect } = setUp();
    const stops = [store.watch(api, vi.fn()), store.watch(api, vi.fn())];
    await settle();
    connect(true);
    await settle(300);
    connect(false);
    connect(true);
    await settle(300);
    expect(source.talks).toHaveBeenCalledTimes(3);
    expect(source.myEvents).toHaveBeenCalledTimes(1);
    stops[0]();
    expect(stopEvents).not.toHaveBeenCalled();
    stops[1]();
    expect(stopEvents).toHaveBeenCalled();
    await settle(120_000);
    expect(source.talks).toHaveBeenCalledTimes(3);
  });
});
