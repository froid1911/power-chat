/** What a voice room keeps of what was pressed, without a browser. */
import type { ComponentProps } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { PresenceUser } from "../lib/api.js";
import { type Drawn, hold } from "../lib/held-hooks.js";
import type { Channel } from "../lib/server.js";
import type { VideoFeed, VoiceState } from "../lib/voice.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/held-hooks.js")).heldHooks,
}));
vi.mock("../lib/narrow.js", async (real) => ({
  ...(await real<object>()),
  useNarrow: () => false,
}));
vi.mock("../lib/use-room.js", () => ({
  useSize: () => [() => undefined, { width: 1200, height: 600 }],
}));
vi.mock("../lib/chat.js", () => ({
  useChat: () => ({ api: {}, serverId: "s1", me: { id: "p1" }, features: {} }),
  useChatEvents: () => undefined,
}));

const { VoiceStage } = await import("./VoiceStage.js");
const { voiceOptions } = await import("../lib/voice-options.js");

type Props = ComponentProps<typeof VoiceStage>;
const nothing = () => undefined;

/** Two people in it, one of whom shares a screen. p1 is oneself. */
const inRoom = (
  id: string,
  sharer: string,
  phase: VoiceState["phase"] = "connected",
) => {
  const video: VideoFeed = {
    ...{ id: `${sharer}/screen`, userId: sharer, kind: "screen" },
    ...{ mine: false, show: () => nothing },
  };
  return {
    channel: { id, name: id, kind: "VOICE" } as Channel,
    presence: ["p1", sharer].map(
      (userId) =>
        ({ userId, userName: userId, voiceChannelId: id }) as PresenceUser,
    ),
    call: {
      ...{ phase, canTalk: true, speaking: new Set(), videos: [video] },
      ...{ remoteScreens: [], routes: [] },
    } as unknown as VoiceState,
  };
};

function stage(first: Partial<Props>) {
  let given = first;
  const page = hold(() =>
    VoiceStage({
      ...{ me: { id: "p1", name: "p1" } as Props["me"], members: [] },
      ...{ available: true, muted: false },
      ...{ onJoin: nothing, onLeave: nothing, onHear: nothing },
      ...{ onCamera: nothing, onFlipCamera: nothing, onScreen: nothing },
      ...{ onHand: nothing, onReact: nothing, onAgree: nothing },
      ...{ onToggleMute: nothing, onError: nothing },
      ...given,
    } as Props),
  );
  const drawn = (is: (element: Drawn) => boolean) => {
    // What is set while it draws shows in the next one.
    page.elements();
    return page.elements().find(is);
  };
  const named = (element: Drawn) =>
    typeof element.type === "function" ? element.type.name : "";
  return {
    change: (next: Partial<Props>) => {
      given = next;
      page.elements();
    },
    large: () => drawn((e) => named(e) === "Tile" && e.props.large === true),
    reactions: () => drawn((e) => named(e) === "ReactionBar"),
    /** The open page, from 0, or nothing where all fit on one. */
    page: () => drawn((e) => named(e) === "PageButton")?.props.page,
    turn: () =>
      (
        drawn((e) => named(e) === "PageButton" && !e.props.back)!.props
          .onPage as (page: number) => void
      )(1),
    settings: () => page.find((e) => e.props.label === "Call settings"),
    arranged: () =>
      (
        drawn((e) => named(e) === "VoiceSettings")!.props.onLayout as () => void
      )(),
    react: () => page.find((e) => e.props.label === "React").props.onClick(),
  };
}

const idOf = (tile?: Drawn) => (tile?.props.item as { id: string })?.id;

beforeEach(() => voiceOptions.set({ layout: "auto", tiles: 9 }));

it("shows a screen in front in another room after one was put back here", () => {
  const { change, large } = stage(inRoom("lounge", "p2"));
  expect(idOf(large())).toBe("p2/screen");
  (large()!.props.onPick as () => void)();
  expect(large()).toBeUndefined();
  // The same room, with news of its people, keeps it.
  change(inRoom("lounge", "p2"));
  expect(large()).toBeUndefined();
  change(inRoom("garden", "p3"));
  expect(idOf(large())).toBe("p3/screen");
});

it("keeps what was picked and the page while one looks into another room", () => {
  voiceOptions.set({ tiles: 4 });
  const lounge = inRoom("lounge", "p2");
  for (const userId of ["p3", "p4", "p5", "p6"])
    lounge.presence.push({ ...lounge.presence[1], userId, userName: userId });
  const { change, large, page, turn } = stage(lounge);
  (large()!.props.onPick as () => void)();
  turn();
  expect(page()).toBe(1);
  // The call goes on in the lounge meanwhile.
  change({ ...inRoom("garden", "p7"), call: undefined });
  expect(page()).toBeUndefined();
  change(lounge);
  expect(large()).toBeUndefined();
  expect(page()).toBe(1);
});

it("shows a layout chosen in another room also in the room of the call", () => {
  const lounge = inRoom("lounge", "p2");
  const { change, large, settings, arranged } = stage(lounge);
  (large()!.props.onPick as () => void)();
  expect(large()).toBeUndefined();
  change({ ...inRoom("garden", "p7"), call: undefined });
  settings().props.onClick();
  voiceOptions.set({ layout: "spotlight" });
  arranged();
  change(lounge);
  expect(idOf(large())).toBe("p2/screen");
});

it("doesn't open the reactions by itself after joining again", () => {
  const { change, react, reactions } = stage(inRoom("lounge", "p2"));
  react();
  expect(reactions()).toBeDefined();
  change(inRoom("lounge", "p2", "reconnecting"));
  expect(reactions()).toBeDefined();
  change(inRoom("lounge", "p2", "failed"));
  change(inRoom("lounge", "p2"));
  expect(reactions()).toBeUndefined();
});
