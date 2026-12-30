/** What of a call is drawn in each layout: only that is received. */
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PresenceUser } from "../lib/api.js";
import type { Channel } from "../lib/server.js";
import type { VideoFeed, VoiceState } from "../lib/voice.js";
import type { Waiting } from "../lib/waiting.js";

const has = vi.hoisted(() => ({
  narrow: false,
  size: { width: 1200, height: 600 },
}));
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
}));
vi.mock("../lib/back.js", () => ({
  useBack: () => undefined,
  useBackInHand: () => undefined,
}));
vi.mock("../lib/narrow.js", async (real) => ({
  ...(await real<object>()),
  useNarrow: () => has.narrow,
}));
vi.mock("../lib/use-room.js", () => ({
  useSize: () => [() => undefined, has.size],
}));
vi.mock("../lib/chat.js", () => ({
  useChat: () => ({ api: {}, serverId: "s1", me: { id: "p1" }, features: {} }),
  useChatEvents: () => undefined,
}));
vi.stubGlobal("document", { activeElement: null, documentElement: {} });

const { VoiceStage } = await import("./VoiceStage.js");
const { voiceOptions } = await import("../lib/voice-options.js");
const { WaitingElsewhere } = await import("../lib/waiting.js");

const channel = { id: "room", name: "Lounge", kind: "VOICE" } as Channel;
/** p1 is oneself. */
const people = (count: number) =>
  Array.from({ length: count }, (_, at): PresenceUser => ({
    userId: `p${at + 1}`,
    userName: `Person ${at + 1}`,
    avatarColor: null,
    voiceChannelId: "room",
    muted: false,
    handSince: null,
    lastSeen: "now",
  }));
const feed = (
  userId: string,
  kind: VideoFeed["kind"] = "camera",
): VideoFeed => ({
  id: `${userId}/${kind}`,
  userId,
  kind,
  mine: userId === "p1",
  show: () => () => undefined,
});

type Given = Partial<ComponentProps<typeof VoiceStage>> & {
  count?: number;
  videos?: VideoFeed[];
  speaking?: string[];
  phase?: VoiceState["phase"];
  waiting?: Waiting;
};
const draw = ({
  count = 3,
  videos,
  speaking = [],
  phase,
  waiting = { mentions: 0, direct: 0, unread: false },
  ...props
}: Given) => {
  const presence = people(count);
  const nothing = () => undefined;
  const html = renderToStaticMarkup(
    <WaitingElsewhere.Provider value={waiting}>
      <VoiceStage
        channel={channel}
        me={
          { id: "p1", name: "Person 1" } as ComponentProps<
            typeof VoiceStage
          >["me"]
        }
        members={[]}
        presence={presence}
        available
        call={
          {
            phase: phase ?? "connected",
            canTalk: true,
            speaking: new Set(speaking),
            videos: videos ?? presence.map((p) => feed(p.userId)),
            remoteScreens: [],
            routes: [],
          } as unknown as VoiceState
        }
        muted={false}
        onJoin={nothing}
        onLeave={nothing}
        onHear={nothing}
        onCamera={nothing}
        onFlipCamera={nothing}
        onScreen={nothing}
        onHand={nothing}
        onReact={nothing}
        onAgree={nothing}
        onToggleMute={nothing}
        onError={nothing}
        {...props}
      />
    </WaitingElsewhere.Provider>,
  );
  return {
    html,
    videos: html.match(/<video/g)?.length ?? 0,
    large: /aria-label="Show all: ([^"]*)"/.exec(html)?.[1],
    small: [...html.matchAll(/aria-label="Enlarge: ([^"]*)"/g)].map(
      ([, name]) => name,
    ),
  };
};
const row = { waiting: [], large: false, onResize: () => undefined };

beforeEach(() => {
  has.narrow = false;
  has.size = { width: 1200, height: 600 };
  voiceOptions.set({ layout: "auto", tiles: 9 });
});

describe("the pictures of a call", () => {
  it("are as many as were chosen; the rest is on other pages", () => {
    expect(draw({ count: 12 }).videos).toBe(9);
    expect(draw({ count: 12 }).html).toContain("Page 1 of 2");
    voiceOptions.set({ tiles: 4 });
    expect(draw({ count: 12 }).videos).toBe(4);
    voiceOptions.set({ tiles: 16 });
    expect(draw({ count: 12 }).videos).toBe(12);
    expect(draw({ count: 12 }).html).not.toContain("Page 1");
  });

  it("are only one in Spotlight", () => {
    voiceOptions.set({ layout: "spotlight" });
    const { videos, large, small } = draw({ count: 5 });
    expect([videos, large, small]).toEqual([1, "Person 2", []]);
  });

  it("are one large and a strip in Sidebar, and in Auto beside a screen", () => {
    voiceOptions.set({ layout: "sidebar" });
    expect(draw({ count: 3 })).toMatchObject({
      large: "Person 2",
      small: ["Person 1", "Person 3"],
    });
    voiceOptions.set({ layout: "auto" });
    expect(draw({ count: 3 }).large).toBeUndefined();
    const videos = [feed("p3", "screen")];
    const { large, small } = draw({ count: 3, videos });
    expect(large).toContain("Person 3");
    expect(small).toHaveLength(3);
    voiceOptions.set({ layout: "tiled" });
    expect(draw({ count: 3, videos })).toMatchObject({ large: undefined });
    expect(draw({ count: 3, videos }).small).toHaveLength(4);
  });

  it("bring whoever speaks to the first page, also of the strip", () => {
    expect(draw({ count: 12, speaking: ["p11"] }).small).toContain("Person 11");
    voiceOptions.set({ layout: "sidebar" });
    const { small } = draw({ count: 12, speaking: ["p11"] });
    expect(small.length).toBeLessThan(8);
    expect(small).toContain("Person 11");
  });

  it("wait until the stage is measured", () => {
    has.size = { width: 0, height: 0 };
    expect(draw({ count: 3 }).videos).toBe(0);
  });

  it("glide to a new place, but not where less motion is wanted", () => {
    const { html } = draw({ count: 2 });
    expect(html).toContain("duration-200");
    expect(html).toContain("motion-reduce:transition-none!");
  });
});

it("gives everyone a tile with their name, with video or without", () => {
  const given = { count: 4, videos: [feed("p2")], speaking: ["p3"] };
  expect(draw(given).small).toHaveLength(4);
  expect(draw(given).html).not.toContain("Speaking:");
  expect(draw({ count: 4, videos: [] }).small).toHaveLength(4);
});

it("keeps the row for the pages from changing who fits", () => {
  // The whole height has room for seven beside the large one. With the row
  // below it, the strip would move to the side, need no row, and move back.
  voiceOptions.set({ layout: "sidebar" });
  has.size = { width: 800, height: 820 };
  const { html, small } = draw({ count: 8 });
  expect(small.length).toBeLessThanOrEqual(7);
  expect(html.includes("Page 1 of")).toBe(small.length < 7);
});

describe("the Layout button", () => {
  const button = /aria-label="Layout"/;

  it("stands in the call, but not where it has no effect", () => {
    expect(draw({}).html).toMatch(button);
    expect(draw({ inTalk: { ...row, large: true } }).html).toMatch(button);
    expect(draw({ inTalk: row }).html).not.toMatch(button);
    expect(draw({ phase: "idle" }).html).not.toMatch(button);
    // A phone has it too.
    has.narrow = true;
    expect(draw({}).html).toMatch(button);
  });
});

it("leaves the small row above the messages as it is", () => {
  voiceOptions.set({ layout: "spotlight", tiles: 4 });
  const given = { count: 12, videos: [feed("p2")], inTalk: row };
  expect(draw(given).small).toHaveLength(9);
  expect(draw(given).html).not.toContain("duration-200");
  const { large, small } = draw({ ...given, videos: [feed("p3", "screen")] });
  expect(large).toContain("Person 3");
  expect(small).toHaveLength(9);
});

it("shows everyone who is there before one joins", () => {
  voiceOptions.set({ layout: "spotlight" });
  expect(draw({ count: 5, phase: "idle" }).small).toHaveLength(5);
});

it("says on the button to the channels what waits there", () => {
  const waiting = { mentions: 2, direct: 0, unread: true };
  const { html } = draw({ onOpenNav: () => undefined, waiting });
  expect(html.includes('aria-label="Channels, 2 mentions"')).toBe(true);
});
