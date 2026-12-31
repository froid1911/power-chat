/** What the open chat says that it shows, before and after the server answers. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChatEvent, ChatMessage, MessagePage } from "../lib/api.js";
import type { Channel, ServerState } from "../lib/server.js";
import { draw, nameOf } from "../lib/test-draw.js";
import type { MessageActions } from "./MessageItem.js";

const now = vi.hoisted(() => ({
  chat: {} as object,
  /** What stands for the list of messages, and tells of another size. */
  list: {} as object,
  sized: () => {},
}));
vi.mock("react", async (real) => {
  const { hooks } = await import("../lib/test-draw.js");
  return {
    ...(await real<object>()),
    ...hooks,
    // The chat's own context, which only its provider can fill.
    useContext: (context: { _currentValue: unknown }) =>
      hooks.useContext(context) ?? now.chat,
  };
});
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => null,
  useRenownUrl: () => undefined,
  useAttachments: () => null,
}));
const router = {
  history: { location: { state: {} } },
  subscribe: () => () => undefined,
};
vi.mock("@tanstack/react-router", async (real) => ({
  ...(await real<object>()),
  useRouter: () => router,
}));
vi.mock("../lib/back.js", () => ({
  useBack: () => undefined,
  useBackInHand: () => undefined,
}));
vi.mock("../lib/keep-place.js", async (real) => ({
  ...(await real<object>()),
  watchSizes: (_: unknown, sized: () => void) => void (now.sized = sized),
}));
vi.mock("../lib/use-pins.js", () => ({
  usePins: () => ({ pins: null, byMessage: new Map() }),
}));
vi.mock("../lib/uploads.js", async (real) => ({
  ...(await real<object>()),
  useUploads: () => ({ items: [] }),
}));
vi.mock("../lib/return-place.js", async (real) => ({
  ...(await real<object>()),
  placeLeft: () => null,
  forgetPlace: () => undefined,
}));
const { ChatApiError } = await import("../lib/api.js");
const { hearInTalk, missedInTalks, writerOf } = await import("../lib/chat.js");
const { ChatView } = await import("./ChatView.js");
const { RenownProfileDialog } = await import("./Dialogs.js");
const { drafts } = await import("../lib/drafts.js");
const { unsaved } = await import("../lib/unsaved.js");

const at = (minute: number) => `2026-12-30T10:0${minute}:00.000Z`;
/** Another conversation for each test, since a page remembers them. */
let talk = 0;
let id = "";
const said = (minute: number) =>
  ({
    ...{ id: `m${minute}`, serverId: id, channelId: id, authorId: "ben" },
    ...{ authorName: "Ben", content: "Hi", createdAt: at(minute) },
    ...{ reactions: [], attachments: [], deleted: false },
  }) as unknown as ChatMessage;
const page = (...minutes: number[]) =>
  ({
    ...{ messages: minutes.map(said), hasMore: false, hasNewer: false },
    ...{ totalInChannel: minutes.length, tookMs: 1 },
  }) as MessagePage;

const state = {
  ...{ members: [{ id: "me", name: "Ann", roleIds: [] }], roles: [] },
  ...{ categories: [], channels: [] },
} as unknown as ServerState;
const nothing = () => undefined;
const none: never[] = [];
const nobody = {
  ...{ subscribe: () => nothing, list: () => none, of: () => none },
  ...{ under: () => none, meet: nothing },
};

const messages = vi.fn<() => Promise<MessagePage>>();
const around = vi.fn<() => Promise<MessagePage>>();
const api = { graphqlBase: "http://x", messages, around } as never;
const heard = (minute: number) =>
  hearInTalk(
    { graphqlBase: "http://x", forViewer: () => ({}) } as never,
    "me",
    {
      ...{ kind: "MESSAGE_CREATED", serverId: id, channelId: id },
      message: said(minute),
    } as ChatEvent,
  );

/** Opens the conversation. */
function open(jumpRequest: string | null = null) {
  const onShown = vi.fn();
  const notify = vi.fn();
  const channel = { id, name: "Ben", kind: "TEXT" } as Channel;
  const node = () => Object.assign(now.list, { replaceChildren: nothing });
  const props = {
    ...{ state, channel, stats: null, taskId: null, jumpRequest },
    ...{ membersOpen: false, scaleOpen: false, silenced: false },
    ...{ onJumpHandled: nothing, onToggleMembers: nothing },
    ...{ onToggleScale: nothing, onSearch: nothing, notify, onShown },
    ...{ onOpenNotifications: nothing, onTask: nothing },
  };
  const view = draw(ChatView, props, node);
  const shown = () => onShown.mock.lastCall?.[0] as object | null;
  const parts = () => view.now().map(nameOf);
  const item = () => view.find(({ props }) => "grouped" in props)!.props;
  return {
    ...{ shown, notify, parts, leave: view.end, change: view.change },
    message: () => item().message as ChatMessage,
    today: () => item().today as string,
    actions: () => item().actions as MessageActions,
  };
}

beforeEach(async () => {
  id = `talk-${++talk}`;
  now.list = {};
  vi.useFakeTimers();
  const events = { addEventListener: nothing, removeEventListener: nothing };
  vi.stubGlobal("window", { ...events, matchMedia: undefined });
  vi.stubGlobal("document", { ...events, getElementById: () => null });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: nothing });
  now.chat = {
    ...{ api, me: { id: "me", name: "Ann" }, serverId: id, connected: true },
    ...{ writer: writerOf(api, id, "me"), features: {} },
    ...{ bots: nobody, works: nobody, tasks: nobody, rooms: nobody },
    hub: { on: () => nothing },
  };
  // They were here before, and the server is slow from then on.
  messages.mockResolvedValueOnce(page(1));
  const { shown, leave } = open();
  expect(shown()).toBeNull();
  await vi.advanceTimersByTimeAsync(0);
  expect(shown()).toMatchObject({ id, upTo: at(1), atEnd: true });
  leave();
  messages.mockReturnValue(new Promise(() => undefined));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("says at once what it remembers, with what came meanwhile", () => {
  heard(2);
  const { shown } = open();
  expect(shown()).toMatchObject({ id, upTo: at(2), atEnd: true });
});

it("says apart how far down it shows with one's own messages", async () => {
  const mine = { ...said(3), authorId: "me" };
  const all = page(1, 2);
  messages.mockResolvedValueOnce({ ...all, messages: [...all.messages, mine] });
  const { shown } = open();
  await vi.advanceTimersByTimeAsync(0);
  expect(shown()).toMatchObject({ upTo: at(2), seenTo: at(3), atEnd: true });
});

it("says only what it surely has all of, after a break in the live events", async () => {
  missedInTalks(api, "me");
  // One in between was missed.
  heard(3);
  const first = open();
  expect(first.shown()).toMatchObject({ upTo: at(1), atEnd: false });
  // Still so when they left before the server answered.
  first.leave();
  messages.mockResolvedValueOnce(page(1, 2, 3));
  const { shown } = open();
  expect(shown()).toMatchObject({ upTo: at(1), atEnd: false });
  await vi.advanceTimersByTimeAsync(0);
  expect(shown()).toMatchObject({ upTo: at(3), atEnd: true });
});

it("is brought up to date though the message of a link is gone", async () => {
  around.mockRejectedValue(new ChatApiError("No.", "MESSAGE_NOT_FOUND"));
  const { shown, notify } = open("m0");
  messages.mockResolvedValueOnce(page(1, 2));
  await vi.advanceTimersByTimeAsync(10_000);
  expect(notify).toHaveBeenCalledWith("That message isn't here any more.");
  expect(shown()).toMatchObject({ upTo: at(2), atEnd: true });
});

it("says also after a link that newer messages can't be listed yet", async () => {
  around.mockResolvedValue({ ...page(1), catchingUp: true });
  const { parts } = open("m1");
  await vi.advanceTimersByTimeAsync(0);
  expect(parts()).toContain("CatchingUpNote");
  messages.mockResolvedValue({ ...page(1, 2), catchingUp: false });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(parts()).not.toContain("CatchingUpNote");
});

it("takes back only the reaction that was refused, not what came meanwhile", async () => {
  let refuse!: (error: Error) => void;
  const react = () => new Promise((_, reject) => (refuse = reject));
  const listeners = new Set<(event: ChatEvent) => void>();
  Object.assign(now.chat, {
    api: { ...(api as object), react },
    hub: {
      on: (listener: (event: ChatEvent) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  });
  messages.mockResolvedValueOnce(page(1));
  const { notify, message, actions } = open();
  await vi.advanceTimersByTimeAsync(0);
  actions().onReact(message(), "🎉", true);
  expect(message().reactions).toMatchObject([{ emoji: "🎉", count: 1 }]);
  const theirs = { emoji: "👍", count: 1, userIds: ["ben"] };
  const edited = { ...said(1), content: "Hello", reactions: [theirs] };
  for (const listener of listeners)
    listener({
      ...{ kind: "MESSAGE_UPDATED", serverId: id, channelId: id },
      message: edited,
    } as ChatEvent);
  refuse(new Error("No."));
  await vi.advanceTimersByTimeAsync(0);
  expect(notify).toHaveBeenCalledWith(
    "We couldn't save your reaction. Please try again.",
  );
  expect(message()).toMatchObject({ content: "Hello", reactions: [theirs] });
  // And where nothing came, it is gone again.
  actions().onReact(message(), "🎉", true);
  expect(message().reactions).toHaveLength(2);
  refuse(new Error("No."));
  await vi.advanceTimersByTimeAsync(0);
  expect(message().reactions).toEqual([theirs]);
  // One that was taken back returns to its place in the row.
  const mine = { emoji: "🎉", count: 1, userIds: ["me"] };
  const row = { ...said(1), reactions: [mine, theirs] };
  for (const listener of listeners)
    listener({
      ...{ kind: "MESSAGE_UPDATED", serverId: id, channelId: id },
      message: row,
    } as ChatEvent);
  actions().onReact(message(), "🎉", false);
  expect(message().reactions).toEqual([theirs]);
  refuse(new Error("No."));
  await vi.advanceTimersByTimeAsync(0);
  expect(message().reactions).toEqual([mine, theirs]);
});

it("shows the message that one changes when a phone's keyboard comes for it", () => {
  /** Where the message stands on the screen. */
  let top = 600;
  const field = {
    scrollIntoView: vi.fn(),
    getBoundingClientRect: () => ({ top, bottom: top + 80 }),
  };
  const list = {
    ...{ clientHeight: 700, scrollTop: 0, scrollHeight: 3000 },
    getBoundingClientRect: () => ({ top: 60 }),
  };
  now.list = Object.assign(list, { querySelector: () => field });
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  messages.mockResolvedValueOnce(page(1));
  const { leave } = open();
  // The message grows with its text: nothing goes out of sight for that.
  now.sized();
  expect(field.scrollIntoView).not.toHaveBeenCalled();
  list.clientHeight = 412;
  now.sized();
  expect(field.scrollIntoView).toHaveBeenCalledOnce();
  // Who scrolled away from it to read stays there, whatever takes room.
  top = -300;
  list.clientHeight = 380;
  now.sized();
  expect(field.scrollIntoView).toHaveBeenCalledOnce();
  leave();
});

it("has Reload say what becomes of the reply that one begins here, not of files", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  /** What the profile says over it. */
  const reload = () => {
    const profile = draw(RenownProfileDialog, {
      ...{ userId: "0xab12", name: "Ann", color: "#ffb547", names: none },
      ...{ chosen: null, editUrl: null, onChoose: nothing, onClose: nothing },
    });
    const field = profile.find((part) => nameOf(part) === "ReloadField")!;
    return draw(field.type, field.props).find(
      ({ props }) => props.role === "status",
    )!.props.children;
  };
  const REPLY =
    "A reply you began forgets which message it answers. Text you haven't sent is kept.";
  messages.mockResolvedValueOnce(page(1));
  const { actions, message, leave } = open();
  await vi.advanceTimersByTimeAsync(0);
  const before = reload();
  actions().onReply(message());
  expect(reload()).toBe(REPLY);
  // Still nothing that loads the page by itself while one answers.
  expect(unsaved.any()).toBe(true);
  const chat = `${writerOf(api, id, "me")}|${id}`;
  drafts.set(chat, "Yes");
  expect(reload()).toBe(REPLY);
  drafts.set(chat, "");
  leave();
  expect(reload()).toBe(before);
});

it("draws no message again for another way to forward", () => {
  const first = vi.fn();
  const latest = vi.fn();
  const { change, actions, message } = open();
  change({ onForward: first });
  const before = actions();
  change({ onForward: latest });
  expect(actions()).toBe(before);
  before.onForward!(message());
  expect(first).not.toHaveBeenCalled();
  expect(latest).toHaveBeenCalledWith(message());
});

it("draws the messages again on another day, and not before", () => {
  vi.setSystemTime(new Date(2026, 11, 30, 23, 50));
  const { today } = open();
  const before = today();
  vi.advanceTimersByTime(9 * 60_000);
  expect(today()).toBe(before);
  vi.advanceTimersByTime(2 * 60_000);
  expect(today()).not.toBe(before);
});
