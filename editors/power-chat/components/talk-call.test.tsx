/** A call in a conversation: the bar and the strip above its messages. */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Talk, TalkCall } from "../lib/api.js";
import { type Drawn, hold } from "../lib/held-hooks.js";
import type { VoiceState } from "../lib/voice.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/held-hooks.js")).heldHooks,
}));
vi.mock("../lib/narrow.js", async (real) => ({
  ...(await real<object>()),
  useNarrow: () => narrow.now,
}));
const narrow = vi.hoisted(() => ({ now: true }));
vi.mock("../lib/chat.js", () => ({
  useChat: () => ({ connected: true }),
  useChatEvents: () => undefined,
  withPresence: (people: unknown) => people,
}));
vi.mock("../lib/profiles.js", () => ({
  useNames: () => (_id: string, name: string) => name,
}));

type InTalk = import("./VoiceStage.js").InTalk;
const { CallPanel, CallStrip } = await import("./TalkCall.js");

const me = { id: "p1", name: "Ada" } as Parameters<typeof CallPanel>[0]["me"];
const talk = {
  ...{ id: "t1", kind: "DIRECT" },
  participants: ["p1", "p2"].map((userId) => ({ userId, userName: userId })),
} as unknown as Talk;
const call = {
  ...{ id: "call-1", conversationId: "t1", callerId: "p2", callerName: "p2" },
  ...{ people: ["p2"], ringing: [], reach: [] },
  answeredAt: "2026-12-30T10:00:00.000Z",
} as unknown as TalkCall;

const textOf = (node: unknown): string =>
  Array.isArray(node)
    ? node.map(textOf).join("")
    : typeof node === "string"
      ? node
      : typeof node === "object" && node && "props" in node
        ? textOf((node as Drawn).props.children)
        : "";
const isClock = (e: Drawn) =>
  typeof e.type === "function" && e.type.name === "Since";

/** The call made small on a phone. */
function bar(more: Partial<VoiceState>) {
  const onAgain = vi.fn();
  let here = { phase: "connected", problem: null } as VoiceState;
  const page = hold(() =>
    CallPanel({
      ...{ talk, title: "p2", call, me, here, onAgain, muted: false },
      ...{ api: {} as never, onToggleMute: vi.fn(), notify: vi.fn() },
    }),
  );
  const stage = page.find((e) => "inTalk" in e.props).props;
  (stage.inTalk as { onResize: () => void }).onResize();
  here = { ...here, ...more };
  return { page, onAgain, button: () => page.find((e) => e.type === "button") };
}

it("says on a phone how a call stands that was made small", () => {
  const says = (phase: VoiceState["phase"]) => textOf(bar({ phase }).button());
  expect(says("connected")).toBe("In the call");
  expect(says("connecting")).toBe("Connecting…");
  expect(says("reconnecting")).toBe("Reconnecting…");
});

it("says there why a call failed, and tries again", () => {
  const problem = "The connection to the voice server was lost.";
  const { page, button, onAgain } = bar({ phase: "failed", problem });
  expect(textOf(button())).toBe("Not connected. Try again");
  expect(page.elements().some(isClock)).toBe(false);
  expect(textOf(page.find((e) => e.props.role === "status"))).toBe(problem);
  button().props.onClick();
  expect(onAgain).toHaveBeenCalledOnce();
});

it("has the clock of a call outside of what is read aloud", () => {
  const strip = hold(() => CallStrip({ talk, call, me, onJoin: vi.fn() }));
  expect(strip.elements().some(isClock)).toBe(true);
  const spoken = strip.find((e) => e.props.role === "status");
  expect(textOf(spoken)).toBe("p2 is in a call");
  expect(
    hold(() => spoken)
      .elements()
      .some(isClock),
  ).toBe(false);
});

describe("a call in which the two begin to see each other", () => {
  /** On a computer, where it begins above the messages. */
  const onComputer = (id: string, focused: string | null) => {
    narrow.now = false;
    vi.stubGlobal("document", {
      activeElement: focused && { matches: () => focused === "text" },
    });
    const page = hold(() =>
      CallPanel({
        ...{ talk, title: "p2", call: { ...call, id }, me, muted: false },
        ...{ here: { phase: "connected", problem: null } as VoiceState },
        ...{ api: {} as never, onToggleMute: vi.fn(), notify: vi.fn() },
        onAgain: vi.fn(),
      }),
    );
    const inTalk = () =>
      page.find((e) => "inTalk" in e.props).props.inTalk as InTalk;
    return { large: () => inTalk().large, inTalk };
  };
  afterEach(() => {
    narrow.now = true;
    vi.unstubAllGlobals();
  });

  it("becomes large by itself, and small again with the cameras", () => {
    const { large, inTalk } = onComputer("c1", "button");
    expect(large()).toBe(false);
    inTalk().onPair?.(true);
    expect(large()).toBe(true);
    inTalk().onPair?.(false);
    expect(large()).toBe(false);
    // Once is enough.
    inTalk().onPair?.(true);
    expect(large()).toBe(false);
  });

  it("stays as one left it, also after one was elsewhere", () => {
    const first = onComputer("c2", null);
    first.inTalk().onPair?.(true);
    first.inTalk().onResize();
    expect(first.large()).toBe(false);
    const back = onComputer("c2", null);
    back.inTalk().onPair?.(true);
    expect(back.large()).toBe(false);
  });

  it("doesn't cover a message that is being written", () => {
    const { large, inTalk } = onComputer("c3", "text");
    inTalk().onPair?.(true);
    expect(large()).toBe(false);
  });
});
