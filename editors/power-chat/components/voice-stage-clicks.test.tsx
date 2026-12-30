/** What a voice room keeps of what was pressed, without a browser. */
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
    all: (is: (element: Drawn) => boolean) => {
      page.elements();
      return page.elements().filter(is);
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

describe("two people with their cameras on", () => {
  /** p1 is oneself; whoever is named has a camera on. */
  const inView = (cameras: string[], everyone = ["p1", "p2"]) => {
    const room = inRoom("lounge", "p2");
    const videos = cameras.map((userId) => ({
      ...{ id: `${userId}/camera`, userId, kind: "camera" },
      ...{ mine: userId === "p1", show: () => nothing },
    }));
    return {
      ...room,
      presence: everyone.map(
        (userId) =>
          ({ ...room.presence[0], userId, userName: userId }) as never,
      ),
      call: { ...room.call, micUsed: true, videos } as unknown as VoiceState,
    };
  };
  const both = ["p1", "p2"];
  type Seen = { large: boolean; small: boolean; onSwap: () => void };
  const look = (page: ReturnType<typeof stage>) => {
    const tiles = page.all((e) => typeof e.props.onPick === "function");
    const menu = page.all((e) => "onView" in e.props).at(0)?.props;
    return {
      menu: menu as
        | { shown: boolean; onView: (change: object) => void }
        | undefined,
      tiles: Object.fromEntries(
        tiles.map(({ props }) => [
          idOf({ props } as Drawn),
          (props.pair
            ? { large: props.large, ...(props.pair as object) }
            : undefined) as Seen | undefined,
        ]),
      ),
    };
  };

  it("see the other one large and themselves small, and swap the two", () => {
    const page = stage(inView(both));
    const { tiles, menu } = look(page);
    expect(menu?.shown).toBe(true);
    expect(tiles.p2).toMatchObject({ large: true, small: false });
    expect(tiles.p1).toMatchObject({ large: false, small: true });
    tiles.p1!.onSwap();
    expect(look(page).tiles.p1).toMatchObject({ large: true, small: false });
    expect(look(page).tiles.p2).toMatchObject({ large: false, small: true });
    menu!.onView({ swapped: false, halves: true });
    expect(look(page).tiles.p1).toMatchObject({ large: false, small: false });
    expect(look(page).tiles.p2).toMatchObject({ large: false, small: false });
  });

  it("have the usual tiles again once a camera is off or a third one comes", () => {
    const page = stage(inView(both));
    for (const next of [
      inView(["p1"]),
      inView(["p2"]),
      inView([...both, "p3"], [...both, "p3"]),
    ]) {
      page.change(inView(both));
      expect(look(page).menu).toBeDefined();
      page.change(next);
      const { menu, tiles } = look(page);
      expect(menu).toBeUndefined();
      expect(Object.values(tiles).every((pair) => !pair)).toBe(true);
    }
  });

  it("have the layout they chose, if it isn't Auto", () => {
    voiceOptions.set({ layout: "tiled" });
    expect(look(stage(inView(both))).menu).toBeUndefined();
  });

  it("see each other the same way in the row above the messages", () => {
    const onResize = vi.fn();
    const page = stage({
      ...inView(both),
      inTalk: { waiting: [], large: false, onResize },
    });
    const { tiles, menu } = look(page);
    expect(tiles.p2).toMatchObject({ large: true });
    expect(menu).toMatchObject({ inTalk: { large: false, onResize } });
  });
});
