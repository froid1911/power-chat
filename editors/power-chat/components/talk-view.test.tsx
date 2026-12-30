/** A conversation that is open: what it says of itself, and whom one can call. */
import type { ComponentProps, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { Talk } from "../lib/api.js";

// Drawn once, as on a server: a store is what it is now.
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
}));
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => null,
  useRenownUrl: () => undefined,
}));
vi.mock("../lib/back.js", () => ({
  useBack: () => undefined,
  useBackInHand: () => undefined,
}));
vi.mock("../lib/chat.js", async (real) => ({
  ...(await real<object>()),
  ChatProvider: ({ children }: { children: ReactNode }) => children,
  useChatEvents: () => undefined,
}));
vi.mock("../lib/use-talks.js", () => ({
  useTalkCalls: () => [],
  useTalkEvents: () => undefined,
  useTalksConnected: () => true,
}));
vi.mock("./ChatView.js", () => ({
  ChatView: ({ talk }: { talk: { welcome: string; actions: ReactNode } }) => (
    <>
      <p>{talk.welcome}</p>
      {talk.actions}
    </>
  ),
}));
vi.stubGlobal("window", {
  matchMedia: () => ({ matches: false, addEventListener: () => {} }),
  addEventListener: () => {},
});
vi.stubGlobal("document", {
  ...{ visibilityState: "visible", hasFocus: () => true, documentElement: {} },
  addEventListener: () => {},
});
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });

const { TalkView } = await import("./Talks.js");

type Props = ComponentProps<typeof TalkView>;
const nothing = () => undefined;

const open = (
  kind: Talk["kind"],
  others: string[],
  checksIdentity = true,
): string =>
  renderToStaticMarkup(
    <TalkView
      talk={
        {
          ...{ id: "t1", kind, name: null, createdAt: "", unread: 0 },
          participants: ["p1", ...others].map((userId) => ({
            userId,
            userName: userId === "bot:1" ? "Zoe" : userId,
          })),
        } as unknown as Talk
      }
      me={{ id: "p1", name: "Ada" } as Props["me"]}
      api={{} as Props["api"]}
      serverId="s1"
      state={{} as Props["state"]}
      checksIdentity={checksIdentity}
      onOpenNav={nothing}
      onOpen={nothing}
      notify={nothing}
      jumpRequest={null}
      onJump={nothing}
      callPlace={{ api: {} } as Props["callPlace"]}
      muted={false}
      onToggleMute={nothing}
      taskId={null}
      onTask={nothing}
    />,
  ).replaceAll("&#x27;", "'");

it("offers a call only where it rings for someone", () => {
  expect(open("DIRECT", ["p2"])).toContain('aria-label="Call"');
  expect(open("GROUP", ["p2", "bot:1"])).toContain('aria-label="Call"');
  for (const html of [
    open("GROUP", ["bot:1"]),
    open("DIRECT", ["bot:1"]),
    open("GROUP", []),
  ]) {
    expect(html).not.toContain('aria-label="Call');
    expect(html).toContain('aria-label="Conversation settings"');
  }
});

it("promises that others can't read it only where that is so", () => {
  expect(open("DIRECT", ["p2"])).toContain("Only the two of you can read it.");
  expect(open("GROUP", ["p2", "p3"])).toContain(
    "Only the people in it can read it.",
  );
  const honest =
    "This Switchboard doesn't check who people are, so nothing here is private.";
  for (const html of [
    open("DIRECT", ["p2"], false),
    open("GROUP", ["p2", "p3"], false),
    open("GROUP", ["p2", "bot:1"], false),
  ]) {
    expect(html).toContain(honest);
    expect(html).not.toContain("can read it");
  }
  expect(open("GROUP", ["p2", "bot:1"], false)).toContain(
    `${honest} What is written here also goes to the company whose AI Zoe uses.`,
  );
});
