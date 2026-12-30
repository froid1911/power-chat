/** The open chat with its hooks, but no page. */
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hold } from "../lib/held-hooks.js";
import type { Channel, ServerState } from "../lib/server.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/held-hooks.js")).heldHooks,
}));
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => null,
  useRenownUrl: () => undefined,
  useAttachments: () => null,
}));
vi.mock("@tanstack/react-router", async (real) => ({
  ...(await real<object>()),
  useRouter: () => ({ history: { location: { state: {} } } }),
}));
const now = vi.hoisted(() => ({
  view: {} as object,
  loadLatest: vi.fn(),
  follows: { current: true },
  sent: vi.fn(),
  inHand: false,
  /** What "back" closes, the last one on top. */
  back: [] as Array<() => void>,
}));
vi.mock("../lib/back.js", () => {
  const useBack = (open: boolean, close: () => void) =>
    void (open && now.back.push(close));
  return {
    useBack,
    useBackInHand: (open: boolean, close: () => void) =>
      useBack(open && now.inHand, close),
  };
});
const nothing = () => undefined;
vi.mock("../lib/chat.js", async (real) => ({
  ...(await real<object>()),
  useChat: () => ({
    ...{ api: {}, serverId: "s", writer: "w", features: {}, works: {} },
    ...{ me: { id: "0x1", name: "Tom" }, rooms: {} },
  }),
  useOutbox: () => ({ send: now.sent }),
  useChannel: (_id: string, follows: { current: boolean }) => {
    now.follows = follows;
    return { state: now.view, loadLatest: now.loadLatest };
  },
  useTyping: () => [],
  useBotWork: () => [],
  useServicesIn: () => [],
  useTasksIn: () => [],
  useMeetsBots: nothing,
}));
vi.mock("../lib/use-pins.js", () => ({ usePins: () => ({ pins: null }) }));
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });

const { ChatView } = await import("./ChatView.js");
const { BotWorkLine } = await import("./BotWorkLine.js");
const { Composer } = await import("./Composer.js");
const { MenuButton } = await import("./MenuButton.js");

const channel = { id: "general", name: "general", kind: "TEXT" } as Channel;
const state = {
  ...{ members: [{ id: "0x1", name: "Tom", roleIds: [] }], roles: [] },
  ...{ categories: [], channels: [channel] },
} as unknown as ServerState;
const open = (more: object = {}) =>
  hold(() => {
    now.back = [];
    return ChatView({
      ...{ state, channel, stats: null, taskId: null, jumpRequest: null },
      ...{ membersOpen: true, scaleOpen: false, silenced: false },
      ...{ onJumpHandled: nothing, onToggleMembers: nothing },
      ...{ onToggleScale: nothing, onSearch: nothing, notify: nothing },
      ...{ onOpenNotifications: nothing, onTask: nothing, onShown: nothing },
      ...more,
    });
  });
const said = (chat: ReturnType<typeof open>) =>
  chat
    .elements()
    .flatMap(({ props }) => props.children)
    .filter((child) => typeof child === "string")
    .join(" ");
beforeEach(() => {
  now.loadLatest.mockClear();
  now.inHand = false;
  now.view = {
    ...{ messages: [], hasMore: false, hasNewer: false, loading: false },
    ...{ loadingOlder: false, loadingNewer: false, retrying: false },
    ...{ total: 0, tookMs: null, unseen: 0, error: null, highlightId: null },
  };
});

it("says that a channel begins here only where that is known", () => {
  expect(said(open())).toContain("This is the start of #general.");
  Object.assign(now.view, { error: "The database is busy." });
  const failed = said(open());
  expect(failed).toContain("The database is busy.");
  expect(failed).not.toContain("This is the start of");
  expect(failed).not.toContain("Welcome to");
});

it("loads the history again for whoever asks, and keeps the keyboard there", () => {
  Object.assign(now.view, { error: "The database is busy." });
  const chat = open();
  const focus = vi.fn();
  chat.find(({ props }) => "data-message-list" in props).props.ref.current = {
    focus,
  };
  chat.find(({ props }) => props.children === "Try again").props.onClick();
  expect(now.loadLatest).toHaveBeenCalledOnce();
  expect(focus).toHaveBeenCalledOnce();
});

it("closes the search that opened over the header with back, on a tablet too", () => {
  now.inHand = true;
  const chat = open();
  const isThere = () =>
    chat
      .elements()
      .some(({ props }) => (props.label as string) === "Close search");
  chat.find(({ props }) => props.label === "Search messages").props.onClick();
  expect(isThere()).toBe(true);
  expect(now.back).toHaveLength(1);
  now.back[0]();
  expect(isThere()).toBe(false);
});

it("has the line for bots at work before one works, without the dots", () => {
  const { props } = open().find(({ type }) => type === Composer);
  expect(props.works).toMatchObject({ type: BotWorkLine });
  expect(props.working).toBe(false);
});

it("goes to the end for a message sent now, not for one that waited for its files", () => {
  Object.assign(now.view, { hasNewer: true });
  const send = open().find(({ type }) => type === Composer).props.onSend as (
    ...of: [string, object[], boolean]
  ) => void;
  now.follows.current = false;
  send("look", [], true);
  expect(now.sent).toHaveBeenCalledOnce();
  expect(now.loadLatest).not.toHaveBeenCalled();
  expect(now.follows.current).toBe(false);
  send("look", [], false);
  expect(now.sent).toHaveBeenCalledTimes(2);
  expect(now.loadLatest).toHaveBeenCalledOnce();
  expect(now.follows.current).toBe(true);
});

it("has the button to the channels that says what waits there", () => {
  const onOpenNav = vi.fn();
  const button = open({ onOpenNav }).find(({ type }) => type === MenuButton);
  button.props.onClick();
  expect(onOpenNav).toHaveBeenCalledOnce();
});

describe("the line over the box about @here", () => {
  const people = (...admins: string[]) =>
    ({
      ...state,
      members: [
        { id: "0x1", name: "Tom", roleIds: [] },
        ...admins.map((name) => ({ id: name, name, roleIds: ["admin"] })),
        { id: "bot:1", name: "Zoe", roleIds: ["admin"] },
      ],
      roles: [
        { id: "admin", name: "Admin", permissions: ["ADMINISTRATOR"] },
        { id: "everyone", name: "everyone", permissions: ["SEND_MESSAGES"] },
      ],
    }) as unknown as ServerState;
  /** What it says while somebody writes this. */
  const line = (text: string, more: object = {}) => {
    const box = open({ state: people("Ada", "Bob", "Cleo"), ...more }).find(
      ({ type }) => type === Composer,
    );
    const above = (box.props.above as (text: string) => ReactNode)(text);
    const hint = hold(() => above)
      .elements()
      .find(({ type }) => typeof type === "function" && /Here/.test(type.name));
    if (!hint) return "";
    const draw = hint.type as (props: object) => ReactNode;
    return said(hold(() => draw(hint.props)));
  };

  it("says before it is sent that it won't count, and who can allow it", () => {
    const why = "won't notify everyone in this channel.";
    expect(line("lunch? @here")).toBe(`@here ${why} Ada or Bob can allow it.`);
    expect(line("@everyone look")).toBe(
      `@everyone ${why} Ada or Bob can allow it.`,
    );
    expect(line("@here", { state: people("Ada") })).toContain(
      "Ada can allow it.",
    );
    // A bot with the role can't be asked.
    expect(line("@here", { state: people() })).toContain(
      "An admin can allow it.",
    );
  });

  it("goes with the word, and isn't there where the word doesn't count", () => {
    expect(line("> @here")).toContain("@here won't");
    for (const text of ["", "lunch?", "@her", "`@here`", "```\n@here\n```"])
      expect(line(text), text).toBe("");
    expect(line("npm i @here/pkg")).toBe("");
  });

  it("isn't there for who may use it, in a conversation, or who can't write", () => {
    const team = people("Ada");
    const may = {
      ...team,
      roles: [{ id: "everyone", permissions: ["MENTION_EVERYONE"] }],
    };
    expect(line("@here", { state: may })).toBe("");
    const talk = { withId: null, closed: null, note: "" };
    expect(line("@here", { talk })).toBe("");
    const news = { ...channel, kind: "ANNOUNCEMENT" };
    expect(line("@here", { channel: news })).toBe("");
  });
});
