import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatEvent, Talk } from "./api.js";
import { canPostIn } from "./server.js";
import {
  createTalkStore,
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
    const store = createTalkStore(60_000, 250);
    const api = source as unknown as TalkSource;
    return {
      store,
      api,
      source,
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
