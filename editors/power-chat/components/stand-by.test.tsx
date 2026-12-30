/** When a voice room has the microphone ready for a recording. */
import type { ComponentProps } from "react";
import { expect, it, vi } from "vitest";
import type { Channel } from "../lib/server.js";
import { draw } from "../lib/test-draw.js";
import type { VoiceState } from "../lib/voice.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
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
/** The rooms in which a recording runs that one agreed to. */
const recorded = vi.hoisted(() => new Set<string>());
vi.mock("../lib/recordings.js", async (real) => ({
  ...(await real<object>()),
  useRecordings: (id: string) => ({
    recordings: {
      canRecord: true,
      items: recorded.has(id)
        ? [{ id: "r1", state: "RECORDING", agreed: true, people: [] }]
        : [],
    },
    refresh: () => undefined,
  }),
}));

const { VoiceStage } = await import("./VoiceStage.js");
type Props = ComponentProps<typeof VoiceStage>;

const nothing = () => undefined;
const room = (id: string) => ({ id, name: id, kind: "VOICE" }) as Channel;
const call = {
  ...{ phase: "connected", canTalk: true, speaking: new Set(), videos: [] },
  ...{ remoteScreens: [], routes: [] },
} as unknown as VoiceState;

it("keeps the microphone ready while one looks into another room", () => {
  recorded.add("lounge");
  const onAgree = vi.fn();
  const inLounge = { channel: room("lounge"), call };
  const { change, end } = draw(VoiceStage, {
    ...{ me: { id: "p1", name: "p1" } as Props["me"], members: [] },
    ...{ presence: [], available: true, muted: true, onAgree },
    ...{ onJoin: nothing, onLeave: nothing, onHear: nothing },
    ...{ onCamera: nothing, onFlipCamera: nothing, onScreen: nothing },
    ...{ onHand: nothing, onReact: nothing, onToggleMute: nothing },
    ...{ onError: nothing, ...inLounge },
  } satisfies Props);
  expect(onAgree).toHaveBeenLastCalledWith(true);
  // The call goes on in the lounge meanwhile.
  change({ channel: room("garden"), call: null });
  expect(onAgree).toHaveBeenLastCalledWith(true);
  // Back there once the recording is over, it isn't needed any more.
  recorded.clear();
  change(inLounge);
  expect(onAgree).toHaveBeenLastCalledWith(false);
  end();
});
