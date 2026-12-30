/** Who shows in a call, from the server's list and the news since. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChatEvent, PresenceUser, Talk, TalkCall } from "../lib/api.js";
import { callChannelOf } from "../lib/call-note.js";
import { draw } from "../lib/test-draw.js";
import type { VoiceState } from "../lib/voice.js";

const chat = vi.hoisted(() => ({
  connected: true,
  hear: (_event: unknown): void => undefined,
}));
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
vi.mock("../lib/narrow.js", async (real) => ({
  ...(await real<object>()),
  useNarrow: () => false,
}));
vi.mock("../lib/chat.js", async (real) => ({
  ...(await real<object>()),
  useChat: () => chat,
  useChatEvents: (hear: typeof chat.hear) => void (chat.hear = hear),
}));
vi.mock("../lib/profiles.js", async (real) => ({
  ...(await real<object>()),
  useNames: () => (_id: string, name: string) => name,
}));

const { CallPanel } = await import("./TalkCall.js");

const person = (userId: string, more: Partial<PresenceUser> = {}) =>
  ({
    ...{ userId, userName: userId, avatarColor: null, muted: false },
    ...{ voiceChannelId: callChannelOf("t1"), handSince: null },
    ...{ lastSeen: "2026-12-30T10:00:00.000Z", ...more },
  }) as PresenceUser;

function panel() {
  const answers: Array<(list: PresenceUser[]) => void> = [];
  const presence = () =>
    new Promise<PresenceUser[]>((answer) => answers.push(answer));
  const view = draw(CallPanel, {
    talk: { id: "t1", kind: "DIRECT", participants: [] } as unknown as Talk,
    call: { id: "c1", people: [], ringing: [] } as unknown as TalkCall,
    here: { phase: "connected" } as VoiceState,
    ...{ title: "p2", me: { id: "p1" }, api: { presence }, muted: false },
    ...{ onToggleMute: vi.fn(), onAgain: vi.fn(), notify: vi.fn() },
  });
  return {
    ...view,
    /** The server's answer to the question asked last. */
    answer: async (...list: PresenceUser[]) => {
      answers.at(-1)!(list);
      await vi.advanceTimersByTimeAsync(0);
    },
    news: (user: PresenceUser) =>
      chat.hear({ kind: "PRESENCE", user } as unknown as ChatEvent),
    /** Everyone who shows, and whether their microphone is off. */
    people: () =>
      (
        view.find((e) => "inTalk" in e.props)!.props.presence as PresenceUser[]
      ).map((p) => `${p.userId}${p.muted ? " muted" : ""}`),
  };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("keeps what was heard while the list was on its way", async () => {
  const { answer, news, people, end } = panel();
  news(person("p2", { muted: true }));
  await answer(person("p1"), person("p2"));
  expect(people()).toEqual(["p1", "p2 muted"]);

  await vi.advanceTimersByTimeAsync(10_000);
  news(person("p2", { lastSeen: "" }));
  await answer(person("p1"), person("p2"));
  expect(people()).toEqual(["p1"]);

  // A list that was asked for since then knows better.
  await vi.advanceTimersByTimeAsync(10_000);
  await answer(person("p1"), person("p2"));
  expect(people()).toEqual(["p1", "p2"]);
  end();
});
