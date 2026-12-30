import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TalkCall } from "./api.js";
import { createAudioSettings } from "./audio-settings.js";
import { callChannelOf } from "./call-note.js";
import { type CallPlace, createCalls } from "./calls.js";
import type { CallTarget, VoiceState } from "./voice.js";

vi.mock("@powerhousedao/reactor-browser", () => ({
  setSelectedDrive: vi.fn(),
}));
vi.mock("./push-browser.js", () => ({ pushDevice: {} }));

const call = (more: Partial<TalkCall> = {}): TalkCall => ({
  id: "call-1",
  conversationId: "c",
  kind: "DIRECT",
  title: "Ann",
  callerId: "ann",
  callerName: "Ann",
  callerColor: null,
  video: false,
  startedAt: "2026-12-25T10:00:00.000Z",
  answeredAt: null,
  ringing: ["me"],
  people: ["ann"],
  ...more,
});

/** The page's voice call, as far as calls look at it. */
function fakeVoice() {
  let state = { phase: "idle", target: null, others: 0 } as VoiceState;
  const listeners = new Set<() => void>();
  const set = (change: Partial<VoiceState>) => {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  };
  const voice = {
    windowId: "w",
    get: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    fails: false,
    join: vi.fn(async (target: CallTarget) => {
      // Told while the state still has the call from before, as the real one.
      if (state.cameraWarning) set({ cameraWarning: null });
      set({ phase: "connecting", target, others: 0 });
      await Promise.resolve();
      set({ phase: voice.fails ? "failed" : "connected" });
    }),
    leave: vi.fn(() => set({ phase: "idle", target: null, others: 0 })),
    setCamera: vi.fn(async () => undefined),
  };
  return { voice, set };
}

describe("calls on this page", () => {
  let list: TalkCall[] | null;
  let fresh: TalkCall[] | null;
  let look: () => void;
  /** Whom the store tells, each once, as the real one does. */
  let told: Set<() => void>;
  let voice: ReturnType<typeof fakeVoice>;
  let audio: ReturnType<typeof createAudioSettings>;
  const sounds = { ring: vi.fn(), ringEnds: vi.fn() };
  const tones = { tone: vi.fn(), toneEnds: vi.fn() };
  const openDrive = vi.fn();
  const unnotify = vi.fn();
  const remember = vi.fn();
  /** The page is looked at again. */
  let comeBack: () => void;
  const unseen = vi.fn();
  const refreshed = vi.fn();
  const api = {
    graphqlBase: "http://x",
    features: vi.fn(async () => ({ leavePath: "/leave" })),
    // The list this page has is from before for a moment longer.
    ring: vi.fn(async () => {
      look();
      fresh = [call({ callerId: "me", ringing: ["ann"], people: ["me"] })];
    }),
    answerCall: vi.fn(async () => true),
  };
  const place = (more: Partial<CallPlace> = {}) =>
    ({
      api,
      me: { id: "me", name: "Me", color: "", signedIn: true },
      driveId: "drive",
      open: true,
      pictures: null,
      ...more,
    }) as unknown as CallPlace;
  let calls: ReturnType<typeof createCalls>;
  /** What the server says now. */
  const says = (next: TalkCall[] | null) => {
    list = next;
    look();
  };
  beforeEach(() => {
    vi.clearAllMocks();
    list = [];
    fresh = null;
    told = new Set();
    look = () => told.forEach((listener) => listener());
    voice = fakeVoice();
    audio = createAudioSettings();
    calls = createCalls({
      store: {
        watch: (_source, listener) => {
          told.add(listener);
          return () => void told.delete(listener);
        },
        calls: () => list,
        refreshCalls: async () => {
          refreshed();
          look();
          await Promise.resolve();
          if (fresh) says(fresh);
        },
      },
      voice: voice.voice,
      audio,
      ring: () => (sounds.ring(), sounds.ringEnds),
      tone: () => (tones.tone(), tones.toneEnds),
      endpoint: async () => "push://here",
      unnotify,
      openDrive,
      remember,
      seen: (listener) => {
        comeBack = listener;
        return unseen;
      },
    });
  });
  const rings = () => calls.get().incoming.map((i) => i.call.id);

  it("ring until answered elsewhere, and only for whom they are for", () => {
    calls.follow(place());
    says([call({ ringing: ["bob"] })]);
    expect(rings()).toEqual([]);
    says([call()]);
    says([call({ people: ["ann", "cleo"] })]);
    expect(rings()).toEqual(["call-1"]);
    expect(sounds.ring).toHaveBeenCalledTimes(1);
    expect(sounds.ringEnds).not.toHaveBeenCalled();
    says([call({ ringing: [], people: ["ann", "me"] })]);
    expect(rings()).toEqual([]);
    expect(sounds.ringEnds).toHaveBeenCalledTimes(1);
  });

  it("ring again on a device whose own call broke off", async () => {
    calls.follow(place());
    voice.voice.fails = true;
    await calls.join(place(), { id: "c", title: "Ann" });
    expect(voice.voice.get().phase).toBe("failed");
    says([call()]);
    expect(rings()).toEqual(["call-1"]);
  });

  it("leave quietly where another device takes them over", async () => {
    calls.follow(place());
    says([call({ ringing: [], people: ["ann", "me"] })]);
    await calls.join(place(), { id: "c", title: "Ann" });
    voice.set({ phase: "failed", elsewhere: true });
    expect(voice.voice.get().phase).toBe("idle");
    expect(audio.get().muted).toBe(true);
    says([call({ id: "call-2" })]);
    expect(rings()).toEqual(["call-2"]);
  });

  it("ring once, though the chat and Connect's list both listen", () => {
    calls.follow(place({ open: false }));
    calls.follow(place());
    says([call()]);
    expect(calls.get().incoming.map((i) => i.place.open)).toEqual([true]);
  });

  it("still ring for Connect's list once the chat is closed", () => {
    calls.follow(place({ open: false }));
    const close = calls.follow(place());
    close();
    says([call()]);
    expect(rings()).toEqual(["call-1"]);
  });

  it("start with the mic on, and give it back as it was", async () => {
    calls.follow(place());
    says([call({ video: true })]);
    await calls.accept(calls.get().incoming[0], true);
    expect(api.answerCall).toHaveBeenCalledWith(
      "c",
      "me",
      true,
      "w",
      "push://here",
    );
    expect(unnotify).toHaveBeenCalledWith("c");
    expect(voice.voice.join.mock.calls[0][0]).toMatchObject({
      serverId: "c",
      serverName: "Ann",
      channelId: callChannelOf("c"),
      leavePath: "/leave",
    });
    expect(voice.voice.setCamera).toHaveBeenCalledWith(true);
    expect(audio.get()).toEqual({ muted: false, deafened: false });
    // The chat is on the page, and opens the conversation itself.
    expect(calls.get().wanted).toBe("c");
    expect(openDrive).not.toHaveBeenCalled();
    voice.voice.leave();
    expect(audio.get().muted).toBe(true);
  });

  it("are answered here too by joining or calling while they ring", async () => {
    calls.follow(place());
    const here = ["c", "me", true, "w", "push://here"];
    says([call()]);
    await calls.join(place(), { id: "c", title: "Ann" });
    expect(api.answerCall.mock.calls).toEqual([here]);
    expect(voice.voice.join).toHaveBeenCalledTimes(1);
    expect(voice.voice.setCamera).not.toHaveBeenCalled();
    voice.voice.leave();
    says([]);
    says([call({ id: "call-2" })]);
    await calls.call(place(), { id: "c", title: "Ann" }, true);
    expect(api.answerCall.mock.calls).toEqual([here, here]);
    expect(voice.voice.setCamera).toHaveBeenCalledWith(true);
    expect(api.ring).not.toHaveBeenCalled();
    voice.voice.leave();
    // One that doesn't ring here is only joined.
    says([call({ id: "call-3", ringing: ["bob"] })]);
    await calls.join(place(), { id: "c", title: "Ann" });
    expect(api.answerCall).toHaveBeenCalledTimes(2);
    expect(voice.voice.join).toHaveBeenCalledTimes(3);
  });

  it("bring up the chat when another app is open", async () => {
    calls.follow(place({ open: false }));
    says([call()]);
    await calls.accept(calls.get().incoming[0], false);
    expect(openDrive).toHaveBeenCalledWith("drive");
  });

  it("aren't joined when they are over, or the server is away", async () => {
    calls.follow(place());
    says([call()]);
    api.answerCall.mockResolvedValueOnce(false);
    await calls.accept(calls.get().incoming[0], false);
    expect(rings()).toEqual([]);
    says([]);
    says([call({ id: "call-2" })]);
    api.answerCall.mockRejectedValueOnce(new Error("Try again."));
    await calls.accept(calls.get().incoming[0], false);
    expect(calls.get().incoming[0].problem).toBe("Try again.");
    expect(voice.voice.join).not.toHaveBeenCalled();
  });

  it("stop ringing at once when declined, until someone calls again", async () => {
    calls.follow(place());
    says([call()]);
    await calls.decline(calls.get().incoming[0]);
    says([call({ people: ["ann", "bob"] })]);
    expect(rings()).toEqual([]);
    says([call({ ringing: [] })]);
    says([call()]);
    expect(rings()).toEqual(["call-1"]);
  });

  it("have a tone while it rings, and hang up when nobody takes it", async () => {
    calls.follow(place());
    await calls.call(place(), { id: "c", title: "Ann" }, false);
    expect(api.ring).toHaveBeenCalledWith("c", "me", false);
    expect(voice.voice.leave).not.toHaveBeenCalled();
    expect(tones.tone).toHaveBeenCalledTimes(1);
    expect(rings()).toEqual([]);
    says([]);
    expect(tones.toneEnds).toHaveBeenCalled();
    expect(voice.voice.leave).toHaveBeenCalledTimes(1);
  });

  it("have that tone only while it rings where someone hears it", async () => {
    calls.follow(place());
    const mine = (state: "FINDING" | "RINGING" | "NOTIFIED" | "NOWHERE") =>
      call({
        callerId: "me",
        ringing: ["ann"],
        people: ["me"],
        reach: [{ userId: "ann", state, unheard: false }],
      });
    api.ring.mockImplementationOnce(async () => {
      fresh = [mine("FINDING")];
    });
    await calls.call(place(), { id: "c", title: "Ann" }, false);
    says([mine("NOTIFIED")]);
    says([mine("NOWHERE")]);
    expect(tones.tone).not.toHaveBeenCalled();
    // She opened the app, from the notification.
    says([mine("RINGING")]);
    expect(tones.tone).toHaveBeenCalledTimes(1);
    expect(tones.toneEnds).not.toHaveBeenCalled();
  });

  it("hang up when the other one is gone, not when the server forgot", async () => {
    calls.follow(place());
    await calls.call(place(), { id: "c", title: "Ann" }, false);
    voice.set({ others: 1 });
    says([call({ callerId: "me", ringing: [], answeredAt: "x" })]);
    says([]);
    says(null);
    expect(voice.voice.leave).not.toHaveBeenCalled();
    says([]);
    voice.set({ others: 0 });
    expect(voice.voice.leave).toHaveBeenCalledTimes(1);
  });

  it("are asked for at once when the page is looked at again", () => {
    // Put away, a phone's page hears nothing; opened from the notification
    // of a call, it has 45 seconds at most.
    const stop = calls.follow(place());
    expect(refreshed).not.toHaveBeenCalled();
    comeBack();
    expect(refreshed).toHaveBeenCalledTimes(1);
    stop();
    expect(unseen).toHaveBeenCalledTimes(1);
  });

  it("keep whom they reached, for the line they leave", async () => {
    calls.follow(place());
    const mine = (reach: TalkCall["reach"]) =>
      call({ callerId: "me", ringing: ["ann"], people: ["me"], reach });
    api.ring.mockImplementationOnce(async () => {
      fresh = [mine([{ userId: "ann", state: "FINDING", unheard: false }])];
    });
    await calls.call(place(), { id: "c", title: "Ann" }, false);
    const nowhere = [
      { userId: "ann", state: "NOWHERE", unheard: true },
    ] as const;
    says([mine([...nowhere])]);
    expect(remember).toHaveBeenLastCalledWith("call-1", nowhere);
    // A server from before it knew says nothing, and nothing is made up.
    remember.mockClear();
    says([mine(undefined)]);
    expect(remember).not.toHaveBeenCalled();
  });

  it("can be called again after they failed", async () => {
    calls.follow(place());
    voice.voice.fails = true;
    await calls.call(place(), { id: "c", title: "Ann" }, false);
    expect(voice.voice.get().phase).toBe("failed");
    voice.voice.fails = false;
    api.ring.mockImplementationOnce(async () => {
      expect(voice.voice.get().phase).toBe("connected");
    });
    await calls.call(place(), { id: "c", title: "Ann" }, false);
    expect(api.ring).toHaveBeenCalledTimes(1);
    expect(voice.voice.join).toHaveBeenCalledTimes(2);
  });

  it("hang up when nobody takes them, also from a room with a camera warning", async () => {
    calls.follow(place());
    says([call({ id: "call-0", conversationId: "b", ringing: [] })]);
    await calls.join(place(), { id: "b", title: "Bob" });
    voice.set({ cameraWarning: "Nobody can see you" });
    await calls.call(place(), { id: "c", title: "Ann" }, false);
    expect(tones.tone).toHaveBeenCalledTimes(1);
    expect(audio.get().muted).toBe(false);
    says([]);
    expect(voice.voice.leave).toHaveBeenCalledTimes(1);
    // The microphone as it was before the first of them.
    expect(audio.get().muted).toBe(true);
  });

  it("ask again where a closing window says so, if that failed", async () => {
    api.features.mockRejectedValueOnce(new Error("offline"));
    calls.follow(place());
    await Promise.resolve();
    await Promise.resolve();
    let answer = (_: { leavePath: string }) => {};
    api.features.mockReturnValueOnce(new Promise((done) => (answer = done)));
    // The call is there at once, and rings, however long the answer takes.
    const called = calls.call(place(), { id: "c", title: "Ann" }, false);
    await Promise.resolve();
    expect(voice.voice.get().phase).not.toBe("idle");
    await called;
    expect(api.ring).toHaveBeenCalledTimes(1);
    answer({ leavePath: "/leave" });
    await vi.waitFor(() =>
      expect(voice.voice.get().target?.leavePath).toBe("/leave"),
    );
  });

  it("end where they can't ring", async () => {
    calls.follow(place());
    api.ring.mockRejectedValueOnce(new Error("Unblock them to call."));
    await expect(
      calls.call(place(), { id: "c", title: "Ann" }, false),
    ).rejects.toThrow("Unblock");
    expect(voice.voice.leave).toHaveBeenCalled();
    voice.voice.fails = true;
    api.ring.mockClear();
    await calls.call(place(), { id: "c", title: "Ann" }, false);
    expect(api.ring).not.toHaveBeenCalled();
    expect(audio.get().muted).toBe(true);
  });
});
