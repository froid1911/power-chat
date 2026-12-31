import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as backgrounds from "./background.js";
import { createAudioSettings } from "./audio-settings.js";
import { type CallTarget, createVoice, micMessage } from "./voice.js";
import type { Route, RouteWay } from "./sound-route.js";
import { createVoiceOptions } from "./voice-options.js";

/** Stands in for LiveKit's track of a phone's camera. */
class FakeCamera {
  /** The cameras the phone has, and the ones that don't start. */
  static has = ["user", "environment"];
  static broken: string[] = [];
  pauseUpstream = vi.fn(async () => {});
  resumeUpstream = vi.fn(async () => {});
  processor?: backgrounds.BackgroundProcessor;
  getProcessor = () => this.processor;
  setProcessor = vi.fn(async (effect: backgrounds.BackgroundProcessor) => {
    this.processor = effect;
  });
  stopProcessor = vi.fn(async () => {
    this.processor = undefined;
  });
  facing = "user";
  getSourceTrackSettings = () => ({ facingMode: this.facing });
  attach = vi.fn();
  detach = vi.fn(() => []);
  stop = vi.fn();
  attachedElements = [{ play: vi.fn(async () => undefined) }];
  mediaStreamTrack = { getSettings: () => ({ facingMode: this.facing }) };
  restartTrack = vi.fn(async ({ facingMode }: { facingMode: string }) => {
    if (FakeCamera.broken.includes(facingMode)) {
      throw Object.assign(new Error("no"), { name: "NotReadableError" });
    }
    if (FakeCamera.has.includes(facingMode)) this.facing = facingMode;
  });
}
class FakeScreen {
  stop = vi.fn();
}
const video = () => Object.assign(new FakeCamera(), { kind: "video" });
const picture = (source: string) => ({
  source,
  trackSid: `sid-${source}`,
  isMuted: false,
  videoTrack: new FakeCamera(),
});

type Handler = (...args: never[]) => void;
/** Stands in for LiveKit's room. */
class FakeRoom {
  static all: FakeRoom[] = [];
  static micError: Error | null = null;
  handlers = new Map<string, Handler>();
  canPlaybackAudio = true;
  gone = false;
  localParticipant = {
    identity: "me",
    trackPublications: new Map<string, unknown>(),
    isMicrophoneEnabled: false,
    getTrackPublication: (source: string) =>
      this.localParticipant.trackPublications.get(source),
    createTracks: vi.fn((options?: { video?: object }) => {
      if (options?.video) {
        if (FakeRoom.cameraError) return Promise.reject(FakeRoom.cameraError);
        const camera = new FakeCamera();
        camera.facing =
          (options.video as { facingMode?: string }).facingMode ?? "user";
        return Promise.resolve([camera]);
      }
      if (FakeRoom.micError) return Promise.reject(FakeRoom.micError);
      return Promise.resolve([new FakeMic()]);
    }),
    publishTrack: vi.fn(async (track: FakeCamera | FakeMic | FakeScreen) => {
      if (track instanceof FakeScreen)
        return this.publish("screen_share", true);
      if (track instanceof FakeCamera) {
        this.localParticipant.trackPublications.set("camera", {
          ...picture("camera"),
          videoTrack: track,
        });
        return;
      }
      this.localParticipant.isMicrophoneEnabled = !track.isMuted;
      this.localParticipant.trackPublications.set("microphone", {
        audioTrack: track,
      });
    }),
    unpublishTrack: vi.fn(async () => this.publish("camera", false)),
    setCameraEnabled: vi.fn(
      async (on: boolean, options?: { facingMode: string }) => {
        this.publish("camera", on);
        if (on && options) this.camera.facing = options.facingMode;
      },
    ),
    /** What the browser's picker gives. */
    createScreenTracks: vi.fn((_options?: object) =>
      Promise.resolve([new FakeScreen()]),
    ),
    setScreenShareEnabled: vi.fn(async (on: boolean) =>
      this.publish("screen_share", on),
    ),
    setMicrophoneEnabled: vi.fn(async (on: boolean) => {
      if (on && FakeRoom.micError) throw FakeRoom.micError;
      const has = this.localParticipant.trackPublications.get("microphone") as
        | { audioTrack: FakeMic }
        | undefined;
      // LiveKit announces it before the browser gives it: see voice.ts.
      if (!has) throw new Error("announced without a microphone");
      this.localParticipant.isMicrophoneEnabled = on;
      has.audioTrack.isMuted = !on;
    }),
  };
  remoteParticipants = new Map<string, unknown>();
  get camera() {
    const { trackPublications } = this.localParticipant;
    return (trackPublications.get("camera") as ReturnType<typeof picture>)
      .videoTrack;
  }
  static cameraError: Error | null = null;
  publish(source: string, on: boolean) {
    if (on && FakeRoom.cameraError) throw FakeRoom.cameraError;
    const { trackPublications } = this.localParticipant;
    if (on) trackPublications.set(source, picture(source));
    else trackPublications.delete(source);
  }
  /** What goes wrong with the next ways in, one after the other. */
  static closed: Error[] = [];
  connect = vi.fn(async (_url: string, _token: string, _options?: object) => {
    const problem = FakeRoom.closed.shift();
    // Like LiveKit, a way in that fails also says that it is disconnected.
    if (problem) this.emit("Disconnected", 1);
    if (problem) throw problem;
  });
  /** Like LiveKit's: it opens an open microphone anew, and no other. */
  static deviceError: Error | null = null;
  switchActiveDevice = vi.fn(async (_kind: string, id: string) => {
    if (FakeRoom.deviceError && id !== "default") throw FakeRoom.deviceError;
    return true;
  });
  constructor(
    readonly options: {
      audioCaptureDefaults?: object;
      videoCaptureDefaults?: { resolution: object };
    } = {},
  ) {
    FakeRoom.all.push(this);
  }
  on(event: string, handler: Handler) {
    this.handlers.set(event, handler);
    return this;
  }
  emit(event: string, ...args: unknown[]) {
    this.handlers.get(event)?.(...(args as never[]));
  }
  async disconnect() {
    this.gone = true;
    this.emit("Disconnected", 1);
  }
}
const RoomEvent = new Proxy({}, { get: (_t, name) => name });
const DisconnectReason = {
  DUPLICATE_IDENTITY: 2,
  PARTICIPANT_REMOVED: 4,
  ROOM_DELETED: 5,
};
const load = vi.fn(
  async () =>
    ({
      Room: FakeRoom,
      RoomEvent,
      DisconnectReason,
      VideoQuality: { LOW: 0, HIGH: 2 },
    }) as never,
);

const settle = () => vi.advanceTimersByTimeAsync(0);
/** Stands in for LiveKit's track of the own microphone. */
class FakeMic {
  isMuted = false;
  stopOnMute = true;
  mute = vi.fn(async () => {
    this.isMuted = true;
  });
  restartTrack = vi.fn(async () => undefined);
  applyConstraints = vi.fn(async () => undefined);
  stop = vi.fn();
  processor: FakePipeline | undefined;
  getProcessor = () => this.processor;
  setProcessor = vi.fn(async (next: FakePipeline) => {
    this.processor = next;
  });
  stopProcessor = vi.fn(async () => {
    this.processor = undefined;
  });
  getSourceTrackSettings = () => ({
    echoCancellation: "all",
    noiseSuppression: true,
  });
}
class FakePipeline {
  static all: FakePipeline[] = [];
  static working = true;
  working = FakePipeline.working;
  heard: unknown[] = [];
  setStages = vi.fn(async () => {});
  constructor(readonly onBroken: () => void) {
    FakePipeline.all.push(this);
  }
  works = () => this.working;
  hear = (others: Iterable<unknown>) => (this.heard = [...others]);
}

const listed = (kind: MediaDeviceKind, labels: string[]) =>
  labels.map((label) => ({ kind, label, deviceId: `id of ${label}` }));
const ANDROID = ["Speakerphone", "Headset earpiece"];
const IPHONE = ["Speaker", "Receiver"];
/** Stands in for a phone's places to play a call. */
class FakeSpeakers {
  changed = () => {};
  relays: FakeRelay[] = [];
  constructor(
    readonly way: RouteWay | null,
    public labels: string[],
  ) {}
  list = async () =>
    listed(
      this.way === "microphone" ? "audioinput" : "audiooutput",
      this.labels,
    );
  onChange = (listener: () => void) => (this.changed = listener);
  relay = (onBroken: () => void) => {
    const next = new FakeRelay(onBroken);
    this.relays.push(next);
    return next;
  };
}
class FakeRelay {
  static error: Error | null = null;
  heard: unknown[] = [];
  constructor(readonly onBroken: () => void) {}
  to = vi.fn(async (_route: Route) => {
    if (FakeRelay.error) throw FakeRelay.error;
  });
  hear = (tracks: Iterable<unknown>) => void (this.heard = [...tracks]);
  wake = vi.fn(async () => undefined);
  mute = vi.fn();
  volume = vi.fn();
  again = vi.fn();
  rest = vi.fn();
  close = vi.fn();
}

const setUp = (phone = false, speakers = new FakeSpeakers(null, [])) => {
  const settings = createAudioSettings();
  const sound = vi.fn();
  const beats: Array<Record<string, unknown>> = [];
  let shownIn: string | null | undefined;
  const api = {
    joinVoice: vi.fn(
      async (
        _server: string,
        channelId: string,
        _me: unknown,
        _window: string,
        _back?: boolean,
      ) => ({
        url: "ws://voice",
        token: `pass for ${channelId}`,
        canTalk: true,
      }),
    ),
    heartbeat: vi.fn(async (beat: Record<string, unknown>) => {
      beats.push(beat);
      const voiceChannelId =
        shownIn === undefined ? beat.voiceChannelId : shownIn;
      return [{ userId: "me", voiceChannelId }] as never;
    }),
    leave: vi.fn(),
  };
  const options = createVoiceOptions(phone);
  const loadStages = vi.fn(async () => undefined);
  const voice = createVoice({
    load,
    settings,
    sound,
    windowId: "w",
    options,
    pipeline: (onBroken) => new FakePipeline(onBroken) as never,
    loadStages,
    speakers,
  });
  const target = (channelId = "lounge"): CallTarget => ({
    api,
    me: { id: "me", name: "Me", color: "#fff", signedIn: true },
    serverId: "s",
    serverName: "Server",
    driveId: "d",
    channelId,
    channelName: channelId,
    leavePath: "/leave",
  });
  const showIn = (value: string | null) => (shownIn = value);
  return {
    settings,
    sound,
    beats,
    api,
    voice,
    target,
    showIn,
    options,
    loadStages,
  };
};

beforeEach(() => {
  vi.useFakeTimers();
  FakeRoom.all = [];
  FakeRoom.micError = null;
  FakeRoom.closed = [];
  FakeRoom.cameraError = null;
  FakeRoom.deviceError = null;
  FakeRelay.error = null;
  FakeCamera.has = ["user", "environment"];
  FakeCamera.broken = [];
  FakePipeline.all = [];
  FakePipeline.working = true;
});
afterEach(() => vi.useRealTimers());

describe("a call", () => {
  it("has what it needs loaded before it starts, as far as it can", async () => {
    const { voice, options, loadStages, target } = setUp();
    load.mockClear();
    options.set({ denoise: false });
    await voice.prepare();
    expect(load).toHaveBeenCalledTimes(1);
    expect(loadStages).toHaveBeenLastCalledWith(false);
    options.set({ denoise: true });
    // It can't be loaded now: the page goes on, and the call tries itself.
    load.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    loadStages.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await voice.prepare();
    expect(loadStages).toHaveBeenLastCalledWith(true);
    expect(voice.get().phase).toBe("idle");
    await voice.join(target());
    expect(voice.get().phase).toBe("connected");
  });

  it("starts with the mic off, and shows up only once connected", async () => {
    const { voice, target, beats, sound } = setUp();
    const joining = voice.join(target());
    expect(voice.get().phase).toBe("connecting");
    expect(beats).toEqual([]);
    await joining;
    await settle();
    const [room] = FakeRoom.all;
    expect(room.connect).toHaveBeenCalledWith("ws://voice", "pass for lounge", {
      peerConnectionTimeout: 4000,
    });
    expect(room.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();
    expect(beats).toMatchObject([
      { voiceChannelId: "lounge", muted: true, windowId: "w" },
    ]);
    expect(sound.mock.calls).toEqual([["join"]]);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(beats).toHaveLength(2);
  });

  it("gets in although the first ways of the sound are closed", async () => {
    const { voice, target, api, beats, sound } = setUp();
    FakeRoom.closed = [1, 2].map(
      () => new Error("could not establish pc connection"),
    );
    const said: unknown[] = [];
    voice.subscribe(() => said.push(voice.get().waiting));
    await voice.join(target());
    await settle();
    expect(FakeRoom.all).toHaveLength(3);
    expect(FakeRoom.all.map((room) => room.gone)).toEqual([true, true, false]);
    // Each way in has its own pass; a call taken over elsewhere stays there.
    expect(vi.mocked(api.joinVoice).mock.calls.map((c) => c[4])).toEqual([
      false,
      true,
      true,
    ]);
    expect(said).toContain("Sound doesn't get through yet. Trying again…");
    expect(voice.get()).toMatchObject({
      phase: "connected",
      waiting: null,
      problem: null,
    });
    expect(sound.mock.calls).toEqual([["join"]]);
    expect(beats).toHaveLength(1);
  });

  it("waits a little for a voice server that doesn't answer, and says so at the end", async () => {
    const { voice, target, beats, sound } = setUp();
    FakeRoom.closed = Array.from(
      { length: 6 },
      () => new Error("could not establish signal connection"),
    );
    void voice.join(target());
    await vi.advanceTimersByTimeAsync(900);
    expect(FakeRoom.all).toHaveLength(1);
    expect(voice.get().phase).toBe("connecting");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeRoom.all).toHaveLength(6);
    expect(voice.get()).toMatchObject({
      phase: "failed",
      problem: "The call can't be reached. Try again in a moment.",
    });
    expect([beats, sound.mock.calls]).toEqual([[], []]);
  });

  it("isn't tried again for someone who cancelled, or whom the server refuses", async () => {
    const { voice, target } = setUp();
    FakeRoom.closed = [new Error("could not establish signal connection")];
    void voice.join(target());
    await vi.advanceTimersByTimeAsync(500);
    voice.leave();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeRoom.all).toHaveLength(1);
    expect(voice.get().phase).toBe("idle");

    const refusal = { reasonName: "NotAllowed", status: 401 };
    FakeRoom.closed = [Object.assign(new Error("no"), refusal)];
    await voice.join(target());
    expect(FakeRoom.all).toHaveLength(2);
    expect(voice.get()).toMatchObject({
      phase: "failed",
      problem:
        "You weren't let into the call. If it stays like this, ask whoever looks after your workspace.",
    });
  });

  it("turns the mic on and off with the settings; deafened, it is off", async () => {
    const { voice, target, settings } = setUp();
    await voice.join(target());
    const mic = FakeRoom.all[0].localParticipant;
    settings.set({ muted: false });
    await settle();
    expect(mic.isMicrophoneEnabled).toBe(true);
    settings.set({ deafened: true });
    await settle();
    expect(mic.isMicrophoneEnabled).toBe(false);
    settings.set({ deafened: false });
    settings.set({ muted: true });
    await settle();
    expect(mic.isMicrophoneEnabled).toBe(false);
  });

  it("has the mic ready but muted for a recording, in a new room too", async () => {
    const { voice, target } = setUp();
    await voice.join(target());
    await settle();
    await voice.standBy();
    await voice.standBy();
    const mic = FakeRoom.all[0].localParticipant;
    expect(mic.publishTrack).toHaveBeenCalledTimes(1);
    expect(mic.trackPublications.get("microphone")).toMatchObject({
      audioTrack: { isMuted: true },
    });
    expect(mic.setMicrophoneEnabled).not.toHaveBeenCalled();
    // The next call starts without it.
    await voice.join(target());
    await settle();
    expect(
      FakeRoom.all.at(-1)!.localParticipant.publishTrack,
    ).not.toHaveBeenCalled();
  });

  it("lets go of the mic when it can't be sent, or isn't wanted any more", async () => {
    const { voice, target } = setUp();
    await voice.join(target());
    await settle();
    const mic = FakeRoom.all[0].localParticipant;
    mic.publishTrack.mockRejectedValueOnce(new Error("no"));
    await voice.standBy();
    const [track] = await mic.createTracks.mock.results[0].value;
    expect(track.stop).toHaveBeenCalled();
    // Not stuck: what is asked next still happens.
    await voice.standBy();
    expect(mic.publishTrack).toHaveBeenCalledTimes(2);
  });

  it("doesn't miss what is asked of the mic in the very moment it connects", async () => {
    const { voice, target } = setUp();
    // As React does: right after the change, before anything else goes on.
    const stop = voice.subscribe(() => {
      if (voice.get().phase !== "connected") return;
      stop();
      queueMicrotask(() => void voice.standBy());
    });
    await voice.join(target());
    await settle();
    expect(FakeRoom.all[0].localParticipant.publishTrack).toHaveBeenCalledTimes(
      1,
    );
  });

  it("shows the mic as off when the browser refuses it, and says why", async () => {
    const { voice, target, settings } = setUp();
    await voice.join(target());
    FakeRoom.micError = Object.assign(new Error("no"), {
      name: "NotAllowedError",
    });
    settings.set({ muted: false });
    await settle();
    expect(settings.get().muted).toBe(true);
    expect(voice.get()).toMatchObject({
      phase: "connected",
      micProblem: expect.stringMatching(/blocks your microphone/) as string,
    });
    FakeRoom.micError = null;
    voice.retry("microphone");
    await settle();
    expect(voice.get().micProblem).toBeNull();
  });

  it("tells the server of the mic only once the browser gave it", async () => {
    const { voice, target, settings } = setUp();
    await voice.join(target());
    await settle();
    const person = FakeRoom.all[0].localParticipant;
    FakeRoom.micError = new DOMException("no", "NotAllowedError");
    settings.set({ muted: false });
    await settle();
    expect(person.publishTrack).not.toHaveBeenCalled();
    expect(voice.get().micProblem).toBeTruthy();
    // Allowed now: one microphone, sent open. The server knows of no other.
    FakeRoom.micError = null;
    settings.set({ muted: false });
    await settle();
    expect(person.publishTrack).toHaveBeenCalledTimes(1);
    expect(person.isMicrophoneEnabled).toBe(true);
    expect(person.setMicrophoneEnabled).not.toHaveBeenCalled();
    expect(voice.get().micProblem).toBeNull();
  });

  it("never opens the mic of a listener", async () => {
    const { voice, target, settings, api } = setUp();
    api.joinVoice.mockResolvedValue({ url: "u", token: "t", canTalk: false });
    settings.set({ muted: false });
    await voice.join(target());
    await settle();
    const { localParticipant } = FakeRoom.all[0];
    expect(localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();
  });

  it("silences and unsilences everyone with the headphones", async () => {
    vi.stubGlobal("document", { body: { append: () => undefined } });
    const { voice, target, settings } = setUp();
    await voice.join(target());
    const player = { muted: false, style: {}, remove: vi.fn() };
    FakeRoom.all[0].emit("TrackSubscribed", {
      kind: "audio",
      attach: () => player,
    });
    settings.set({ deafened: true });
    expect(player.muted).toBe(true);
    settings.set({ deafened: false });
    expect(player.muted).toBe(false);
    voice.leave();
    expect(player.remove).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("ends for good on leaving", async () => {
    const { voice, target, beats, sound } = setUp();
    await voice.join(target());
    await settle();
    voice.leave();
    expect(voice.get().phase).toBe("idle");
    expect(FakeRoom.all[0].gone).toBe(true);
    expect(beats.at(-1)).toMatchObject({ leaving: true, windowId: "w" });
    expect(sound.mock.calls).toEqual([["join"], ["leave"]]);
    const count = beats.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(beats).toHaveLength(count);
  });

  it("isn't joined when someone cancels while it connects", async () => {
    const { voice, target } = setUp();
    const joining = voice.join(target());
    voice.leave();
    await joining;
    expect(voice.get().phase).toBe("idle");
    expect(FakeRoom.all.every((room) => room.gone)).toBe(true);
  });

  it("goes over to another channel without failing", async () => {
    const { voice, target } = setUp();
    await voice.join(target());
    await voice.join(target("games"));
    await settle();
    expect(FakeRoom.all[0].gone).toBe(true);
    expect(voice.get()).toMatchObject({
      phase: "connected",
      target: { channelId: "games" },
    });
  });
});

describe("the microphone's treatment", () => {
  const micOf = (room = FakeRoom.all.at(-1)!) =>
    (
      room.localParticipant.trackPublications.get("microphone") as {
        audioTrack: FakeMic;
      }
    ).audioTrack;
  const talk = async (phone: boolean) => {
    const all = setUp(phone);
    await all.voice.join(all.target());
    all.settings.set({ muted: false });
    await settle();
    return all;
  };

  it("is against noise on a computer, and against echo on a phone", async () => {
    const computer = await talk(false);
    expect(computer.voice.get().mic).toMatchObject({
      guard: false,
      denoise: true,
    });
    expect(FakeRoom.all[0].options?.audioCaptureDefaults).toMatchObject({
      echoCancellation: true,
    });

    const phone = await talk(true);
    expect(FakePipeline.all).toHaveLength(2);
    expect(FakePipeline.all[1].setStages).toHaveBeenCalledWith({
      guard: true,
      denoise: false,
    });
    expect(FakeRoom.all[1].options?.audioCaptureDefaults).toMatchObject({
      echoCancellation: "all",
    });
    expect(phone.voice.get().mic).toEqual({
      echoCancellation: "all",
      noiseSuppression: true,
      autoGainControl: undefined,
      guard: true,
      denoise: false,
    });
  });

  it("comes and goes with the switch, during the call", async () => {
    const { voice, options } = await talk(false);
    options.set({ denoise: false });
    await settle();
    expect(micOf().getProcessor()).toBeUndefined();
    expect(voice.get().mic).toMatchObject({ denoise: false });
    options.set({ denoise: true });
    await settle();
    expect(voice.get().mic).toMatchObject({ denoise: true });
  });

  it("stays with the mic through mute, and starts anew in a new room", async () => {
    const { voice, settings } = await talk(true);
    settings.set({ muted: true });
    await settle();
    expect(voice.get().mic).toBeNull();
    settings.set({ muted: false });
    await settle();
    expect(FakePipeline.all).toHaveLength(1);
    FakeRoom.all[0].emit("Disconnected", 5);
    await vi.advanceTimersByTimeAsync(0);
    await settle();
    expect(FakeRoom.all).toHaveLength(2);
    expect(FakePipeline.all).toHaveLength(2);
    expect(micOf().getProcessor()).toBe(FakePipeline.all[1]);
  });

  it("leaves the plain mic on when it doesn't work, or stops working", async () => {
    FakePipeline.working = false;
    const { voice } = await talk(true);
    expect(micOf().getProcessor()).toBeUndefined();
    expect(voice.get()).toMatchObject({
      micProblem: null,
      mic: { guard: false },
    });

    FakePipeline.working = true;
    const second = await talk(true);
    FakePipeline.all[1].working = false;
    FakePipeline.all[1].onBroken();
    await settle();
    expect(micOf().getProcessor()).toBeUndefined();
    expect(second.voice.get().mic).toMatchObject({ guard: false });
    expect(second.settings.get().muted).toBe(false);
  });

  it("listens to the others that can be heard", async () => {
    const { settings } = await talk(true);
    const [room] = FakeRoom.all;
    vi.stubGlobal("document", { body: { append: vi.fn() } });
    const player = { style: {}, remove: vi.fn(), muted: false };
    const track = {
      kind: "audio",
      mediaStreamTrack: "sound",
      attach: () => player,
      detach: () => [player],
    };
    room.emit("TrackSubscribed", track);
    expect(FakePipeline.all[0].heard).toEqual(["sound"]);
    settings.set({ deafened: true });
    expect(FakePipeline.all[0].heard).toEqual([]);
    settings.set({ deafened: false });
    expect(FakePipeline.all[0].heard).toEqual(["sound"]);
    room.emit("TrackUnsubscribed", track);
    expect(FakePipeline.all[0].heard).toEqual([]);
    vi.unstubAllGlobals();
  });
});

describe("where a phone plays the call", () => {
  const start = async (way: RouteWay | null, labels: string[], on = false) => {
    const speakers = new FakeSpeakers(way, labels);
    const all = setUp(true, speakers);
    await all.voice.join(all.target());
    if (on) all.settings.set({ muted: false });
    await settle();
    const to = (kind: string) =>
      all.voice.setRoute(all.voice.get().routes.find((r) => r.kind === kind)!);
    return { ...all, speakers, to, now: () => all.voice.get().route?.kind };
  };
  const micOf = (room = FakeRoom.all.at(-1)!) =>
    (
      room.localParticipant.trackPublications.get("microphone") as {
        audioTrack: FakeMic;
      }
    ).audioTrack;
  const someone = () => {
    const player = { style: {}, remove: vi.fn(), muted: false };
    const track = {
      kind: "audio",
      mediaStreamTrack: {},
      attachedElements: [] as unknown[],
      attach: vi.fn(() => {
        track.attachedElements = [player];
        return player;
      }),
      detach: vi.fn(() => {
        const had = track.attachedElements;
        track.attachedElements = [];
        return had;
      }),
    };
    return track;
  };
  beforeEach(() => {
    vi.stubGlobal("document", { body: { append: vi.fn() } });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("can't be chosen where the browser has no way, or one place only", async () => {
    const computer = await start(null, ANDROID, true);
    expect(computer.voice.get()).toMatchObject({ routes: [], route: null });
    expect(FakeRoom.all[0].switchActiveDevice).not.toHaveBeenCalled();
    const tablet = await start("microphone", ["Speakerphone"], true);
    expect(tablet.voice.get().routes).toEqual([]);
  });

  it("moves with the microphone on Android, which then stays open", async () => {
    const { voice, settings, to, now } = await start(
      "microphone",
      ANDROID,
      true,
    );
    const [room] = FakeRoom.all;
    expect(now()).toBe("speaker");
    await to("ear");
    expect(now()).toBe("ear");
    expect(room.switchActiveDevice).toHaveBeenLastCalledWith(
      "audioinput",
      "id of Headset earpiece",
    );
    expect(micOf().stopOnMute).toBe(false);
    settings.set({ muted: true });
    await settle();
    expect(voice.get()).toMatchObject({ micHeld: true, routeProblem: null });
    // Out loud again while muted: the microphone is let go.
    await to("speaker");
    expect(room.switchActiveDevice).toHaveBeenLastCalledWith(
      "audioinput",
      "default",
    );
    expect(micOf().stopOnMute).toBe(true);
    expect(micOf().stop).toHaveBeenCalled();
    expect(voice.get().micHeld).toBe(false);
  });

  it("opens a muted microphone on Android where none was on yet", async () => {
    const { to } = await start("microphone", ANDROID);
    const mic = FakeRoom.all[0].localParticipant;
    expect(mic.publishTrack).not.toHaveBeenCalled();
    await to("ear");
    await settle();
    expect(mic.publishTrack).toHaveBeenCalledTimes(1);
    expect(mic.trackPublications.get("microphone")).toMatchObject({
      audioTrack: { isMuted: true },
    });
    expect(mic.isMicrophoneEnabled).toBe(false);
  });

  it("goes back to the usual when Android refuses, with the mic still on", async () => {
    const { voice, settings, to, now } = await start(
      "microphone",
      ANDROID,
      true,
    );
    FakeRoom.deviceError = Object.assign(new Error("no"), {
      name: "NotReadableError",
    });
    await to("ear");
    await settle();
    expect(now()).toBe("speaker");
    expect(FakeRoom.all[0].switchActiveDevice).toHaveBeenLastCalledWith(
      "audioinput",
      "default",
    );
    expect(settings.get().muted).toBe(false);
    expect(voice.get()).toMatchObject({
      micProblem: null,
      micHeld: false,
      routeProblem: "The sound couldn't be switched. It plays as before.",
    });
    expect(await voice.routeReport()).toMatch(
      /last switch failed: NotReadableError: no/,
    );
  });

  it("doesn't get stuck when the muted microphone can't be opened there", async () => {
    const { voice, to, now } = await start("microphone", ANDROID);
    FakeRoom.micError = new Error("no");
    await to("ear");
    await settle();
    expect(now()).toBe("speaker");
    expect(voice.get().routeProblem).toMatch(/plays as before/);
  });

  it("holds after a break and in the next call", async () => {
    const { voice, target, to, now } = await start("microphone", ANDROID, true);
    await to("ear");
    const asked = {
      audioCaptureDefaults: { deviceId: { exact: "id of Headset earpiece" } },
    };
    FakeRoom.all[0].emit("Disconnected", 5);
    await settle();
    expect(FakeRoom.all[1].options).toMatchObject(asked);
    voice.leave();
    await voice.join(target());
    await settle();
    expect(FakeRoom.all[2].options).toMatchObject(asked);
    expect(now()).toBe("ear");
  });

  it("leaves the sound to a headset that is connected, in a call or between two", async () => {
    const { voice, target, speakers, to, now } = await start(
      "microphone",
      ANDROID,
      true,
    );
    await to("ear");
    speakers.labels = [...ANDROID, "Bluetooth headset"];
    speakers.changed();
    await settle();
    expect(now()).toBe("bluetooth");
    expect(FakeRoom.all[0].switchActiveDevice).toHaveBeenLastCalledWith(
      "audioinput",
      "default",
    );
    // Chosen with the headset there, it holds.
    await to("speaker");
    speakers.changed();
    await settle();
    expect(now()).toBe("speaker");
    voice.leave();
    speakers.labels = [...ANDROID, "Bluetooth headset", "Wired headset"];
    await voice.join(target());
    await settle();
    expect(now()).toBe("wired");
  });

  it("offers nothing to an Android phone that may only listen", async () => {
    const speakers = new FakeSpeakers("microphone", ANDROID);
    const { voice, api, target } = setUp(true, speakers);
    api.joinVoice.mockResolvedValue({ url: "u", token: "t", canTalk: false });
    await voice.join(target());
    await settle();
    expect(voice.get().routes).toEqual([]);
  });

  it("goes through one element on an iPhone, only while chosen", async () => {
    const { settings, speakers, to, now } = await start("output", IPHONE, true);
    const [room] = FakeRoom.all;
    const ann = someone();
    room.emit("TrackSubscribed", ann);
    expect(ann.attach).toHaveBeenCalledTimes(1);
    expect(speakers.relays).toEqual([]);
    const switching = to("ear");
    const [relay] = speakers.relays;
    // Right in the tap, before anything was waited for.
    expect(relay.to).toHaveBeenCalledTimes(1);
    await switching;
    expect(now()).toBe("ear");
    expect(ann.attachedElements).toEqual([]);
    expect(relay.heard).toEqual([ann.mediaStreamTrack]);
    // Whoever comes later is heard there too, and never twice.
    const bob = someone();
    room.emit("TrackSubscribed", bob);
    expect(bob.attach).not.toHaveBeenCalled();
    expect(relay.heard).toHaveLength(2);
    settings.set({ deafened: true });
    expect(relay.mute).toHaveBeenLastCalledWith(true);
    settings.set({ deafened: false });
    room.emit("TrackUnsubscribed", bob);
    expect(relay.heard).toEqual([ann.mediaStreamTrack]);
    // The microphone has no part in it.
    expect(room.switchActiveDevice).not.toHaveBeenCalled();
    expect(micOf().stopOnMute).toBe(true);
    await to("speaker");
    expect(relay.close).toHaveBeenCalled();
    expect(ann.attachedElements).toHaveLength(1);
  });

  it("plays as before when the iPhone refuses or stops", async () => {
    const { voice, speakers, to, now } = await start("output", IPHONE);
    const ann = someone();
    FakeRoom.all[0].emit("TrackSubscribed", ann);
    FakeRelay.error = Object.assign(new Error("tap"), {
      name: "NotAllowedError",
    });
    await to("ear");
    expect(now()).toBe("speaker");
    expect(ann.attach).toHaveBeenCalledTimes(1);
    expect(ann.attachedElements).toHaveLength(1);
    expect(voice.get().routeProblem).toMatch(/plays as before/);
    FakeRelay.error = null;
    await to("ear");
    expect(voice.get().routeProblem).toBeNull();
    // A phone call came in between.
    speakers.relays[1].onBroken();
    await settle();
    expect(now()).toBe("speaker");
    expect(ann.attachedElements).toHaveLength(1);
  });

  it("wakes the iPhone's element for the next call, without a new tap", async () => {
    const { voice, target, speakers, to, now } = await start("output", IPHONE);
    await to("ear");
    const [relay] = speakers.relays;
    voice.leave();
    expect(relay.rest).toHaveBeenCalled();
    await voice.join(target());
    await settle();
    expect(relay.wake).toHaveBeenCalledTimes(1);
    expect(relay.to).toHaveBeenCalledTimes(1);
    expect(now()).toBe("ear");
  });
});

describe("one's own hand", () => {
  it("goes up at once, stays through a break, and is down in the next call", async () => {
    const { voice, target, beats } = setUp();
    voice.setHand(true);
    expect(voice.get().hand).toBe(false);
    await voice.join(target());
    voice.setHand(true);
    expect(beats.at(-1)).toMatchObject({ hand: true });
    FakeRoom.all[0].emit("Disconnected", 5);
    await settle();
    expect(voice.get()).toMatchObject({ phase: "connected", hand: true });
    voice.leave();
    await voice.join(target());
    expect(voice.get().hand).toBe(false);
  });
});

describe("pictures in a call", () => {
  it("are off until asked for, and one's own go off again", async () => {
    const { voice, target } = setUp();
    await voice.join(target());
    expect(voice.get()).toMatchObject({ camera: false, screen: false });
    await voice.setCamera(true);
    await voice.setScreen(true);
    expect(voice.get()).toMatchObject({ camera: true, screen: true });
    expect(voice.get().videos.map((v) => [v.userId, v.kind, v.mine])).toEqual([
      ["me", "camera", true],
      ["me", "screen", true],
    ]);
    await voice.setCamera(false);
    expect(voice.get()).toMatchObject({ camera: false, screen: true });
  });

  it("of others show up and keep their place while someone else's change", async () => {
    const { voice, target } = setUp();
    await voice.join(target());
    const [room] = FakeRoom.all;
    room.remoteParticipants.set("ann", {
      identity: "ann",
      trackPublications: new Map([["c", picture("camera")]]),
    });
    room.emit("TrackSubscribed", video());
    const [ann] = voice.get().videos;
    expect(ann).toMatchObject({ userId: "ann", mine: false });
    await voice.setCamera(true);
    expect(voice.get().videos.find((v) => v.userId === "ann")).toBe(ann);
  });

  it("of others aren't sent before they are shown", async () => {
    const { voice, target } = setUp();
    await voice.join(target());
    const track = video();
    // LiveKit sends one until it was shown, and is no longer.
    FakeRoom.all[0].emit("TrackSubscribed", track);
    expect(track.attach).toHaveBeenCalledTimes(1);
    expect(track.detach).toHaveBeenCalledTimes(1);
  });

  it("of others are gone when they end", async () => {
    const { voice, target } = setUp();
    await voice.join(target());
    const [room] = FakeRoom.all;
    const shared = new Map([["s", picture("screen_share")]]);
    room.remoteParticipants.set("ann", {
      identity: "ann",
      trackPublications: shared,
    });
    const track = video();
    room.emit("TrackSubscribed", track);
    expect(voice.get().videos).toHaveLength(1);
    // Like LiveKit, which says so first and takes it away then.
    room.emit("TrackUnsubscribed", track);
    shared.clear();
    room.emit("TrackUnpublished");
    expect(voice.get().videos).toEqual([]);
  });

  it("aren't for listeners to send", async () => {
    const { voice, target, api } = setUp();
    api.joinVoice.mockResolvedValue({ url: "u", token: "t", canTalk: false });
    await voice.join(target());
    await voice.setCamera(true);
    await voice.setScreen(true);
    const { localParticipant } = FakeRoom.all[0];
    expect(localParticipant.createTracks).not.toHaveBeenCalled();
    expect(localParticipant.createScreenTracks).not.toHaveBeenCalled();
  });

  it("come back after a short break: the camera, not the screen", async () => {
    const { voice, target } = setUp();
    await voice.join(target());
    await voice.setCamera(true);
    await voice.setScreen(true);
    FakeRoom.all[0].emit("Disconnected", 5);
    expect(voice.get().videos).toEqual([]);
    await settle();
    expect(voice.get()).toMatchObject({
      phase: "connected",
      camera: true,
      screen: false,
      videoProblem: expect.stringMatching(/no longer shared/) as string,
    });
  });

  it("stay off after a long break, and in the next call", async () => {
    const { voice, target } = setUp();
    await voice.join(target());
    await voice.setCamera(true);
    vi.setSystemTime(Date.now() + 200_000);
    FakeRoom.all[0].emit("Disconnected", 5);
    await settle();
    expect(voice.get()).toMatchObject({ phase: "connected", camera: false });
    await voice.setCamera(true);
    voice.leave();
    await voice.join(target());
    expect(voice.get().camera).toBe(false);
  });

  it("go off again when turned off while the browser still asked", async () => {
    const { voice, target } = setUp();
    await voice.join(target());
    const { localParticipant } = FakeRoom.all[0];
    let allow = () => undefined as void;
    const camera = new FakeCamera();
    localParticipant.createTracks.mockImplementationOnce(
      () =>
        new Promise<FakeCamera[]>(
          (resolve) => (allow = () => resolve([camera])),
        ),
    );
    const asking = voice.setCamera(true);
    voice.leave();
    allow();
    await asking;
    expect(camera.stop).toHaveBeenCalled();
    expect(localParticipant.publishTrack).not.toHaveBeenCalled();
  });

  it("say why they stay off, but not to who changed their mind", async () => {
    const { voice, target } = setUp();
    await voice.join(target());
    FakeRoom.cameraError = Object.assign(new Error("no"), {
      name: "NotAllowedError",
    });
    await voice.setCamera(true);
    expect(voice.get().videoProblem).toMatch(/blocks your camera/);
    expect(voice.get().cameraWarning).toContain("blocks your camera");
    await voice.setScreen(true);
    expect(voice.get().videoProblem).toBeNull();
    FakeRoom.cameraError = null;
    voice.retry("camera");
    await settle();
    expect(voice.get()).toMatchObject({ camera: true, cameraWarning: null });
  });
});

describe("one shared screen at a time", () => {
  const sharing = async () => {
    const all = setUp();
    await all.voice.join(all.target());
    const [room] = FakeRoom.all;
    const shares = (id: string) => {
      room.remoteParticipants.set(id, {
        identity: id,
        trackPublications: new Map([["s", picture("screen_share")]]),
      });
      room.emit("TrackSubscribed", video());
      return settle();
    };
    return { ...all, room, shares };
  };

  it("ends one's own when someone else starts theirs, and says so", async () => {
    const { voice, shares } = await sharing();
    await voice.setScreen(true);
    vi.setSystemTime(Date.now() + 60_000);
    await shares("zoe");
    expect(voice.get()).toMatchObject({
      screen: false,
      videoProblem: expect.stringMatching(/yours has ended/) as string,
    });
    expect(voice.get().videos.map((v) => v.userId)).toEqual(["zoe"]);
  });

  it("still gives way and knows whose screen it is with sound only", async () => {
    const { options, voice, room } = await sharing();
    options.set({ receive: "sound" });
    await voice.setScreen(true);
    vi.setSystemTime(Date.now() + 60_000);
    const pub = {
      source: "screen_share",
      trackSid: "screen",
      kind: "video",
      isDesired: false,
      isMuted: false,
    };
    room.remoteParticipants.set("ann", {
      identity: "ann",
      trackPublications: new Map([["s", pub]]),
    });
    room.emit("TrackPublished", pub);
    await settle();
    expect(voice.get().screen).toBe(false);
    expect(voice.get().remoteScreens[0].userId).toBe("ann");
    expect(voice.get().videos).toHaveLength(0);
  });

  it("lets one's own take the place of theirs", async () => {
    const { voice, room, shares } = await sharing();
    await shares("zoe");
    await voice.setScreen(true);
    vi.setSystemTime(Date.now() + 60_000);
    // Until theirs ends, the call goes on changing.
    room.emit("TrackMuted");
    await settle();
    expect(voice.get()).toMatchObject({ screen: true, videoProblem: null });
  });

  it("keeps one of two that start at once: the same one on both sides", async () => {
    const one = await sharing();
    await one.voice.setScreen(true);
    await one.shares("zoe");
    expect(one.voice.get().screen).toBe(true);
    one.voice.leave();
    FakeRoom.all.length = 0;
    const other = await sharing();
    await other.voice.setScreen(true);
    await other.shares("ann");
    expect(other.voice.get().screen).toBe(false);
  });
});

describe("a screen chosen late", () => {
  /** Someone has the browser's picker open. */
  const choosing = async () => {
    const all = setUp();
    await all.voice.join(all.target());
    const [room] = FakeRoom.all;
    const tracks = [new FakeScreen(), new FakeScreen()];
    let choose = () => undefined as void;
    room.localParticipant.createScreenTracks.mockImplementationOnce(
      () =>
        new Promise<FakeScreen[]>(
          (resolve) => (choose = () => resolve(tracks)),
        ),
    );
    const sharing = all.voice.setScreen(true);
    const pick = async () => {
      choose();
      await sharing;
    };
    return { ...all, room, tracks, pick };
  };

  it("is let go at once when the call is over", async () => {
    const { voice, room, tracks, pick } = await choosing();
    voice.leave();
    await pick();
    for (const { stop } of tracks) expect(stop).toHaveBeenCalled();
    expect(room.localParticipant.publishTrack).not.toHaveBeenCalled();
    expect(voice.get()).toMatchObject({ phase: "idle", videoProblem: null });
  });

  it("is let go in a new room, which says that it isn't shared", async () => {
    const { voice, room, tracks, pick } = await choosing();
    room.emit("Disconnected", 5);
    await settle();
    expect(voice.get()).toMatchObject({
      phase: "connected",
      videoProblem: null,
    });
    await pick();
    for (const { stop } of tracks) expect(stop).toHaveBeenCalled();
    expect(voice.get()).toMatchObject({
      screen: false,
      videoProblem: expect.stringMatching(/isn't shared/) as string,
    });
    await voice.setScreen(true);
    expect(voice.get()).toMatchObject({ screen: true, videoProblem: null });
  });

  it("isn't asked for twice", async () => {
    const { voice, room, pick } = await choosing();
    await voice.setScreen(true);
    expect(room.localParticipant.createScreenTracks).toHaveBeenCalledTimes(1);
    await pick();
    expect(voice.get().screen).toBe(true);
  });
});

it("stops sharing the screen while the signal is away, but starts nothing", async () => {
  const { voice, target } = setUp();
  await voice.join(target());
  const [room] = FakeRoom.all;
  await voice.setScreen(true);
  room.emit("SignalReconnecting");
  expect(voice.get()).toMatchObject({ phase: "reconnecting", screen: true });
  await voice.setScreen(false);
  expect(voice.get().screen).toBe(false);
  await voice.setScreen(true);
  room.emit("Reconnected");
  expect(voice.get()).toMatchObject({ phase: "connected", screen: false });
});

describe("a phone's two cameras", () => {
  const withCamera = async () => {
    const all = setUp(true);
    await all.voice.join(all.target());
    await all.voice.setCamera(true);
    return { ...all, room: FakeRoom.all[0] };
  };

  it("take turns, as sharp as before, and the picture keeps its place", async () => {
    const { voice, room } = await withCamera();
    const [mine] = voice.get().videos;
    expect(voice.get().backCamera).toBe(false);
    await voice.flipCamera();
    expect(voice.get()).toMatchObject({ camera: true, backCamera: true });
    expect(room.camera.restartTrack).toHaveBeenLastCalledWith({
      facingMode: "environment",
      resolution: room.options.videoCaptureDefaults?.resolution,
    });
    expect(voice.get().videos).toEqual([mine]);
    // The browser pauses it when its first camera goes.
    expect(room.camera.attachedElements[0].play).toHaveBeenCalledTimes(1);
    await voice.flipCamera();
    expect(voice.get().backCamera).toBe(false);
  });

  it("swap once for two quick taps, and not while the camera is off", async () => {
    const { voice, room } = await withCamera();
    await Promise.all([voice.flipCamera(), voice.flipCamera()]);
    expect(room.camera.restartTrack).toHaveBeenCalledTimes(1);
    const { camera } = room;
    await voice.setCamera(false);
    await voice.flipCamera();
    expect(camera.restartTrack).toHaveBeenCalledTimes(1);
  });

  it("keep the one in use through a break, and start with the front one in the next call", async () => {
    const { voice, target } = await withCamera();
    await voice.flipCamera();
    FakeRoom.all[0].emit("Disconnected", 5);
    await settle();
    expect(voice.get()).toMatchObject({ camera: true, backCamera: true });
    voice.leave();
    await voice.join(target());
    await voice.setCamera(true);
    expect(voice.get()).toMatchObject({ camera: true, backCamera: false });
  });

  it("say so when there is only one", async () => {
    const { voice } = await withCamera();
    FakeCamera.has = ["user"];
    await voice.flipCamera();
    expect(voice.get()).toMatchObject({ camera: true, backCamera: false });
    expect(voice.get().videoProblem).toMatch(/No other camera/);
  });

  it("go back to the first when the other doesn't start, or off when neither does", async () => {
    const { voice } = await withCamera();
    FakeCamera.broken = ["environment"];
    await voice.flipCamera();
    expect(voice.get()).toMatchObject({ camera: true, backCamera: false });
    expect(voice.get().videoProblem).toMatch(/other camera couldn't/);
    FakeCamera.broken = ["user", "environment"];
    await voice.flipCamera();
    expect(voice.get().camera).toBe(false);
    expect(voice.get().videoProblem).toMatch(
      /Another app is using your camera/,
    );
  });

  it("let go when the call ended while they swapped", async () => {
    const { voice, room } = await withCamera();
    const { camera } = room;
    let taken = () => undefined as void;
    camera.restartTrack.mockImplementationOnce(
      () => new Promise<void>((resolve) => (taken = resolve)),
    );
    const flipping = voice.flipCamera();
    voice.leave();
    taken();
    await flipping;
    expect(camera.stop).toHaveBeenCalled();
    expect(voice.get()).toMatchObject({ phase: "idle", backCamera: false });
  });
});

describe("a call that is ended", () => {
  it("by the same person elsewhere, says so and stays ended", async () => {
    for (const reason of [2, 4]) {
      const { voice, target, api } = setUp();
      await voice.join(target());
      FakeRoom.all.at(-1)!.emit("Disconnected", reason);
      await settle();
      expect(voice.get()).toMatchObject({
        phase: "failed",
        elsewhere: true,
        problem: expect.stringMatching(/another device/) as string,
      });
      expect(api.joinVoice).toHaveBeenCalledTimes(1);
    }
  });

  it("because the channel has a new room, goes on there quietly", async () => {
    const { voice, target, sound } = setUp();
    await voice.join(target());
    FakeRoom.all[0].emit("Disconnected", 5);
    expect(voice.get().phase).toBe("reconnecting");
    await settle();
    expect(FakeRoom.all).toHaveLength(2);
    expect(voice.get().phase).toBe("connected");
    expect(sound.mock.calls).toEqual([["join"]]);
  });

  it("by a crash of the voice server, comes back once it can", async () => {
    const { voice, target, api, sound, beats } = setUp();
    await voice.join(target());
    const down = Object.assign(new Error("down"), { code: "VOICE_DOWN" });
    api.joinVoice.mockRejectedValue(down);
    FakeRoom.all[0].emit("Disconnected", undefined);
    await vi.advanceTimersByTimeAsync(16_000);
    expect(voice.get().phase).toBe("reconnecting");
    // Still listed for the others meanwhile.
    expect(beats.at(-1)).toMatchObject({ voiceChannelId: "lounge" });
    api.joinVoice.mockResolvedValue({ url: "u", token: "t", canTalk: true });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(voice.get().phase).toBe("connected");
    expect(sound.mock.calls).toEqual([["join"]]);
  });

  it("gives up after about a minute, and can be left before", async () => {
    const { voice, target, api } = setUp();
    api.joinVoice.mockResolvedValueOnce({
      url: "u",
      token: "t",
      canTalk: true,
    });
    api.joinVoice.mockRejectedValue(
      Object.assign(new Error("No answer from the chat"), {
        code: "UNREACHABLE",
      }),
    );
    await voice.join(target());
    FakeRoom.all[0].emit("Disconnected", undefined);
    await vi.advanceTimersByTimeAsync(5000);
    voice.leave();
    const asked = api.joinVoice.mock.calls.length;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(api.joinVoice).toHaveBeenCalledTimes(asked);
    expect(voice.get().phase).toBe("idle");

    api.joinVoice.mockResolvedValueOnce({
      url: "u",
      token: "t",
      canTalk: true,
    });
    await voice.join(target());
    FakeRoom.all.at(-1)!.emit("Disconnected", undefined);
    await vi.advanceTimersByTimeAsync(70_000);
    expect(voice.get()).toMatchObject({
      phase: "failed",
      problem: expect.stringMatching(
        /^We couldn't connect you to the call\./,
      ) as string,
    });
  });

  it("because access is gone, gets no new pass and says why", async () => {
    const { voice, target, api, beats } = setUp();
    await voice.join(target());
    api.joinVoice.mockRejectedValue(new Error("You don't have permission."));
    FakeRoom.all[0].emit("Disconnected", 5);
    await settle();
    expect(voice.get()).toMatchObject({
      phase: "failed",
      problem: "You don't have permission.",
    });
    expect(beats.at(-1)).toMatchObject({ leaving: true });
  });

  it("doesn't go on unseen when the server no longer shows it", async () => {
    const { voice, target, showIn } = setUp();
    await voice.join(target());
    await settle();
    showIn(null);
    // Once may be a login being renewed.
    await vi.advanceTimersByTimeAsync(15_000);
    expect(voice.get().phase).toBe("connected");
    await vi.advanceTimersByTimeAsync(15_000);
    expect(voice.get().phase).toBe("failed");
    expect(FakeRoom.all[0].gone).toBe(true);
  });

  it("doesn't go on when the server refuses it", async () => {
    const { voice, target, api } = setUp();
    await voice.join(target());
    await settle();
    api.heartbeat.mockRejectedValue(
      Object.assign(new Error("no"), { code: "FORBIDDEN" }),
    );
    await vi.advanceTimersByTimeAsync(30_000);
    expect(voice.get().phase).toBe("failed");
  });

  it("is asked for again, never resumed with the old pass", async () => {
    const { voice, target, api } = setUp();
    await voice.join(target());
    expect(api.joinVoice.mock.calls[0].slice(3)).toEqual(["w", false]);
    api.joinVoice.mockRejectedValue(
      Object.assign(new Error("You joined voice from another device or tab."), {
        code: "VOICE_ELSEWHERE",
      }),
    );
    FakeRoom.all[0].emit("Reconnecting");
    expect(FakeRoom.all[0].gone).toBe(true);
    await settle();
    expect(api.joinVoice.mock.calls[1].slice(3)).toEqual(["w", true]);
    expect(voice.get()).toMatchObject({
      phase: "failed",
      elsewhere: true,
      problem: expect.stringMatching(/another device/) as string,
    });
  });

  it("comes back with the mic off after a long gap, on after a short one", async () => {
    for (const [gap, muted] of [
      [20_000, false],
      [200_000, true],
    ] as const) {
      const { voice, target, settings } = setUp();
      await voice.join(target());
      settings.set({ muted: false });
      await settle();
      // Asleep: the clock goes on, the timers don't.
      vi.setSystemTime(Date.now() + gap);
      FakeRoom.all.at(-1)!.emit("Reconnecting");
      await settle();
      expect(voice.get().phase).toBe("connected");
      expect(settings.get().muted).toBe(muted);
      expect(voice.get().notice).toBe(
        muted
          ? "You were away for a while, so your microphone and camera are off."
          : null,
      );
      voice.leave();
    }
  });

  it("is off after a sleep the call didn't notice", async () => {
    const { voice, target, settings } = setUp();
    await voice.join(target());
    settings.set({ muted: false });
    await voice.setCamera(true);
    vi.setSystemTime(Date.now() + 200_000);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(settings.get().muted).toBe(true);
    expect(voice.get()).toMatchObject({ phase: "connected", camera: false });
    vi.setSystemTime(Date.now() + 3 * 3600_000);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(voice.get().phase).toBe("failed");
  });

  it("stays ended after hours asleep", async () => {
    const { voice, target, api } = setUp();
    await voice.join(target());
    await settle();
    vi.setSystemTime(Date.now() + 3 * 3600_000);
    FakeRoom.all[0].emit("Disconnected", 1);
    await settle();
    expect(voice.get().phase).toBe("failed");
    expect(api.joinVoice).toHaveBeenCalledTimes(1);
  });

  it("ends with the page, also for one that comes back", async () => {
    const { voice, target, api } = setUp();
    await voice.join(target());
    voice.close();
    expect(api.leave).toHaveBeenCalledWith("/leave", "w");
    expect(voice.get().phase).toBe("idle");
    expect(FakeRoom.all[0].gone).toBe(true);
  });

  it("opens the mic in the new room when the answer comes late", async () => {
    const { voice, target, settings } = setUp();
    await voice.join(target());
    let answer = () => undefined as void;
    FakeRoom.all[0].localParticipant.createTracks.mockImplementationOnce(
      () =>
        new Promise<never>(
          (resolve) => (answer = () => resolve([new FakeMic()] as never)),
        ),
    );
    settings.set({ muted: false });
    FakeRoom.all[0].emit("Disconnected", 5);
    await settle();
    answer();
    await settle();
    expect(FakeRoom.all[1].localParticipant.isMicrophoneEnabled).toBe(true);
  });

  it("goes on when a heartbeat gets lost", async () => {
    const { voice, target, api } = setUp();
    await voice.join(target());
    await settle();
    api.heartbeat.mockRejectedValue(new TypeError("Failed to fetch"));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(voice.get().phase).toBe("connected");
  });

  it("hides the library's words when the voice server is away", async () => {
    const { voice, target } = setUp();
    const connect = vi
      .spyOn(FakeRoom.prototype, "on")
      .mockImplementation(() => {
        throw new Error("could not establish signal connection");
      });
    void voice.join(target());
    await vi.advanceTimersByTimeAsync(60_000);
    connect.mockRestore();
    expect(voice.get().problem).toMatch(/^The call can't be reached/);
  });
});

it("tells apart why a microphone stays off", () => {
  const named = (name: string) =>
    micMessage(Object.assign(new Error(), { name }));
  expect(named("NotFoundError")).toMatch(/No microphone/);
  expect(named("NotReadableError")).toMatch(/Another app/);
  expect(named("Whatever")).toMatch(/try unmuting again/);
});

describe("call settings", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  it("uses the chosen microphone, falls back and returns without forgetting", async () => {
    const devices = new FakeSpeakers(null, ["USB"]);
    devices.list = async () => listed("audioinput", devices.labels);
    const { voice, options, target } = setUp(false, devices);
    options.set({ microphone: "id of USB", joinMic: true, joinCamera: true });
    await voice.join(target());
    await settle();
    const [room] = FakeRoom.all;
    expect(room.options.audioCaptureDefaults).toMatchObject({
      deviceId: { exact: "id of USB" },
    });
    expect(room.localParticipant.isMicrophoneEnabled).toBe(true);
    expect(voice.get().camera).toBe(true);
    devices.labels = [];
    devices.changed();
    await settle();
    expect(room.switchActiveDevice).toHaveBeenLastCalledWith(
      "audioinput",
      "default",
      false,
    );
    devices.labels = ["USB"];
    devices.changed();
    await settle();
    expect(room.switchActiveDevice).toHaveBeenLastCalledWith(
      "audioinput",
      "id of USB",
      true,
    );
    options.set({ gain: false, echo: false, denoise: false });
    await settle();
    const pub = room.localParticipant.getTrackPublication("microphone") as {
      audioTrack: FakeMic;
    };
    expect(pub.audioTrack.applyConstraints).toHaveBeenCalledWith({
      echoCancellation: false,
      autoGainControl: false,
      noiseSuppression: false,
    });
    await voice.testMic(true);
    expect(room.localParticipant.isMicrophoneEnabled).toBe(false);
    await voice.testMic(false);
    expect(room.localParticipant.isMicrophoneEnabled).toBe(true);
  });
  it("applies a background chosen during camera permission and guards restarts", async () => {
    const { options, voice, target } = setUp();
    const effect = {
      works: () => true,
      processedTrack: {},
      init: vi.fn(),
      use: vi.fn(),
      restart: vi.fn(),
    };
    vi.spyOn(backgrounds, "backgroundsWork").mockReturnValue(true);
    vi.spyOn(backgrounds, "createBackground").mockReturnValue(effect as never);
    await voice.join(target());
    const [room] = FakeRoom.all;
    const pending = voice.setCamera(true);
    options.set({ background: "blur-light" });
    await pending;
    await settle();
    const track = room.camera;
    expect(track.getProcessor()).toBe(effect);
    effect.works = () => false;
    await expect(track.processor!.restart({} as never)).rejects.toThrow();
    await settle();
    expect(track.stop).toHaveBeenCalled();
    expect(voice.get().camera).toBe(false);
  });
  it("keeps a listener's devices closed with both join switches on", async () => {
    const { options, api, voice, target } = setUp();
    options.set({ joinCamera: true, joinMic: true });
    api.joinVoice.mockResolvedValue({ url: "u", token: "t", canTalk: false });
    await voice.join(target());
    await settle();
    const person = FakeRoom.all[0].localParticipant;
    expect(person.createTracks).not.toHaveBeenCalled();
    expect(person.isMicrophoneEnabled).toBe(false);
  });
  it("stops a late private preview without attaching or sending it", async () => {
    const { voice } = setUp();
    const camera = new FakeCamera();
    load.mockResolvedValueOnce({
      createLocalVideoTrack: async () => camera,
    } as never);
    const stop = voice.preview({} as HTMLVideoElement, vi.fn());
    await Promise.resolve();
    stop();
    await settle();
    expect(camera.stop).toHaveBeenCalled();
    expect(camera.attach).not.toHaveBeenCalled();
  });
  it("keeps a microphone opened before joining and leaves Android routing to the phone", async () => {
    const { settings, voice, target } = setUp(
      true,
      new FakeSpeakers("microphone", ANDROID),
    );
    settings.set({ muted: false });
    await voice.join(target());
    await settle();
    expect(FakeRoom.all[0].localParticipant.isMicrophoneEnabled).toBe(true);
    expect(FakeRoom.all[0].options.audioCaptureDefaults).not.toHaveProperty(
      "deviceId",
    );
    expect(voice.get().route?.kind).toBe("speaker");
  });
  it("only sends processed video and stops on a broken background", async () => {
    const { options, voice, target } = setUp();
    const effect = {
      works: () => true,
      processedTrack: {},
      init: vi.fn(),
      use: vi.fn(),
      restart: vi.fn(),
    };
    vi.spyOn(backgrounds, "backgroundsWork").mockReturnValue(true);
    const create = vi
      .spyOn(backgrounds, "createBackground")
      .mockReturnValue(effect as never);
    options.set({ background: "blur-light" });
    await voice.join(target());
    await voice.setCamera(true);
    const [room] = FakeRoom.all;
    expect(room.localParticipant.setCameraEnabled).not.toHaveBeenCalled();
    expect(room.camera.setProcessor.mock.invocationCallOrder[0]).toBeLessThan(
      room.localParticipant.publishTrack.mock.invocationCallOrder[0],
    );
    options.set({ background: "blur-strong" });
    await settle();
    expect(effect.use).toHaveBeenCalledWith("blur-strong");
    create.mock.calls[0][1]();
    await settle();
    expect(voice.get().camera).toBe(false);
    expect(voice.get().videoProblem).toMatch(/background/);
    effect.works = () => false;
    await voice.setCamera(true);
    expect(room.localParticipant.publishTrack).toHaveBeenCalledTimes(1);
  });
  it("updates the speaker and screen speed during a call", async () => {
    vi.stubGlobal("document", { body: { append: vi.fn() } });
    const devices = new FakeSpeakers(null, ["Dock"]);
    const { options, voice, target } = setUp(false, devices);
    await voice.join(target());
    await settle();
    const [room] = FakeRoom.all;
    const player = { style: {}, volume: 1, setSinkId: vi.fn(async () => {}) };
    room.emit("TrackSubscribed", { kind: "audio", attach: () => player });
    await voice.setScreen(true);
    const screen = room.localParticipant.getTrackPublication(
      "screen_share",
    ) as ReturnType<typeof picture>;
    const applyConstraints = vi.fn(async () => {});
    const setParameters = vi.fn(async () => {});
    Object.assign(screen.videoTrack.mediaStreamTrack, {
      getConstraints: () => ({}),
      applyConstraints,
    });
    Object.assign(screen.videoTrack, {
      sender: { getParameters: () => ({ encodings: [{}] }), setParameters },
    });
    options.set({ smooth: true, volume: 0.35, speaker: "id of Dock" });
    await settle();
    expect(player.volume).toBe(0.35);
    expect(player.setSinkId).toHaveBeenCalledWith("id of Dock");
    expect(applyConstraints).toHaveBeenCalledWith({ frameRate: 30 });
    expect(setParameters).toHaveBeenCalledWith({
      encodings: [{ maxFramerate: 30 }],
    });
  });

  it("changes picture size, limits new video and restores subscriptions", async () => {
    const { options, voice, target } = setUp();
    await voice.join(target());
    await voice.setCamera(true);
    const [room] = FakeRoom.all;
    const pub = {
      ...picture("camera"),
      kind: "video",
      isDesired: true,
      setVideoQuality: vi.fn(),
      setSubscribed: vi.fn((on: boolean) => {
        pub.isDesired = on;
      }),
    };
    room.remoteParticipants.set("them", {
      identity: "them",
      trackPublications: new Map([["c", pub]]),
    });
    options.set({ receive: "small", quality: "240" });
    await settle();
    expect(pub.setVideoQuality).toHaveBeenCalledWith(0);
    expect(room.camera.restartTrack).toHaveBeenCalledWith(
      expect.objectContaining({
        resolution: { width: 426, height: 240, frameRate: 30 },
      }),
    );
    options.set({ receive: "sound" });
    expect(pub.setSubscribed).toHaveBeenCalledWith(false);
    expect(voice.get().videos).toHaveLength(1);
    options.set({ receive: "auto" });
    expect(pub.setSubscribed).toHaveBeenLastCalledWith(true);
    expect(pub.setVideoQuality).toHaveBeenLastCalledWith(2);
  });
  it("only talks for an unmodified held space outside controls", async () => {
    class Element {
      constructor(readonly tag: string) {}
      matches(selector: string) {
        return selector.includes(this.tag);
      }
    }
    vi.stubGlobal("HTMLElement", Element);
    const win = new EventTarget();
    vi.stubGlobal("window", win);
    const { voice, options, settings, target } = setUp();
    await voice.join(target());
    /** Whether the browser is kept from scrolling. */
    const key = (tag: string, extra = {}) => {
      const preventDefault = vi.fn();
      voice.talkWhileHeld({
        code: "Space",
        composedPath: () => [new Element(tag)],
        preventDefault,
        ...extra,
      } as unknown as KeyboardEvent);
      return preventDefault.mock.calls.length > 0;
    };
    key("body");
    expect(settings.get().muted).toBe(true);
    options.set({ space: true });
    key("input");
    key("button");
    expect(key("body", { repeat: true })).toBe(false);
    key("body", { ctrlKey: true });
    expect(settings.get().muted).toBe(true);
    expect(key("body")).toBe(true);
    expect(settings.get().muted).toBe(false);
    expect(key("body", { repeat: true })).toBe(true);
    expect(key("body", { code: "KeyA" })).toBe(false);
    win.dispatchEvent(Object.assign(new Event("keyup"), { code: "Space" }));
    expect(settings.get().muted).toBe(true);
    expect(key("body", { repeat: true })).toBe(false);
    key("body");
    win.dispatchEvent(new Event("blur"));
    expect(settings.get().muted).toBe(true);
  });
});

describe("the screen during a call", () => {
  afterEach(() => vi.unstubAllGlobals());
  /** Stands in for the browser's hold on the screen. */
  class FakeLock {
    released = false;
    release = vi.fn(async () => void (this.released = true));
  }
  const start = (handheld = true) => {
    const page = Object.assign(new EventTarget(), { hidden: false });
    const locks: FakeLock[] = [];
    const give = async () => {
      const lock = new FakeLock();
      locks.push(lock);
      return lock;
    };
    const request = vi.fn(give);
    vi.stubGlobal("document", page);
    vi.stubGlobal("navigator", { wakeLock: { request } });
    const matchMedia = () => ({ matches: handheld });
    vi.stubGlobal("window", Object.assign(new EventTarget(), { matchMedia }));
    const hide = async (hidden: boolean) => {
      page.hidden = hidden;
      // The browser ends it by itself.
      if (hidden) for (const lock of locks) lock.released = true;
      page.dispatchEvent(new Event("visibilitychange"));
      await settle();
    };
    const tap = async () => {
      page.dispatchEvent(new Event("click"));
      await settle();
    };
    const held = () => locks.filter((lock) => !lock.released).length;
    return { ...setUp(true), request, give, locks, hide, tap, held };
  };

  it("stays on from joining to leaving, and is let go once", async () => {
    const { voice, target, request, locks, held } = start();
    const joining = voice.join(target());
    expect(voice.get().phase).toBe("connecting");
    expect(request).not.toHaveBeenCalled();
    await joining;
    await settle();
    expect(request.mock.calls).toEqual([["screen"]]);
    // People speak and come and go: it is the same call.
    FakeRoom.all[0].emit("ActiveSpeakersChanged", [{ identity: "ann" }]);
    FakeRoom.all[0].emit("ParticipantConnected");
    await settle();
    expect([locks.length, held()]).toEqual([1, 1]);
    voice.leave();
    voice.leave();
    await settle();
    expect(locks[0].release).toHaveBeenCalledTimes(1);
    expect(held()).toBe(0);
  });

  it("is left alone on a computer, where the microphone goes on in the dark", async () => {
    const { voice, target, request, hide, tap } = start(false);
    await voice.join(target());
    await hide(true);
    await hide(false);
    await tap();
    expect(voice.get().phase).toBe("connected");
    expect(request).not.toHaveBeenCalled();
    voice.leave();
  });

  it("stays on through a break, and goes off when the call is taken away", async () => {
    const { voice, target, locks, held } = start();
    await voice.join(target());
    FakeRoom.all[0].emit("Disconnected", DisconnectReason.ROOM_DELETED);
    expect(voice.get().phase).toBe("reconnecting");
    expect(held()).toBe(1);
    await settle();
    expect(voice.get().phase).toBe("connected");
    expect(locks).toHaveLength(1);
    FakeRoom.all[1].emit("Disconnected", DisconnectReason.PARTICIPANT_REMOVED);
    expect(voice.get().phase).toBe("failed");
    expect(held()).toBe(0);
  });

  it("stays on again after another app, but not once the call is over", async () => {
    const { voice, target, request, hide, tap, held } = start();
    await voice.join(target());
    await settle();
    await hide(true);
    await tap();
    expect(request).toHaveBeenCalledTimes(1);
    await hide(false);
    await tap();
    expect(request).toHaveBeenCalledTimes(2);
    expect(held()).toBe(1);
    await hide(true);
    voice.leave();
    await hide(false);
    await tap();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("isn't kept on by an answer that comes after leaving", async () => {
    const { voice, target, request, give, locks, held } = start();
    let answer = () => {};
    request.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (answer = resolve));
      return give();
    });
    await voice.join(target());
    voice.leave();
    answer();
    await settle();
    expect(locks[0].release).toHaveBeenCalledTimes(1);
    expect(held()).toBe(0);
  });

  it("is asked for once at a time, also by who is back in at once", async () => {
    const { voice, target, request, give, locks, hide, held } = start();
    let answer = () => {};
    request.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (answer = resolve));
      return give();
    });
    await voice.join(target());
    await hide(true);
    await hide(false);
    voice.leave();
    await voice.join(target());
    expect(request).toHaveBeenCalledTimes(1);
    answer();
    await settle();
    expect([locks.length, held()]).toEqual([1, 1]);
    voice.leave();
    expect(held()).toBe(0);
  });

  it("is no trouble for the call when refused, and comes with the next tap", async () => {
    const { voice, target, request, tap, held } = start();
    request.mockRejectedValueOnce(new Error("NotAllowedError"));
    await voice.join(target());
    await settle();
    expect(voice.get()).toMatchObject({
      phase: "connected",
      problem: null,
      notice: null,
    });
    expect([request.mock.calls.length, held()]).toEqual([1, 0]);
    await tap();
    expect(held()).toBe(1);
    voice.leave();
  });

  it("is left alone where the browser can't keep it on", async () => {
    const { voice, target } = start();
    vi.stubGlobal("navigator", {});
    await voice.join(target());
    expect(voice.get().phase).toBe("connected");
    voice.leave();
    expect(voice.get().phase).toBe("idle");
  });
});

describe("watching a call", () => {
  afterEach(() => vi.unstubAllGlobals());
  const start = async () => {
    const page = Object.assign(new EventTarget(), { hidden: false });
    vi.stubGlobal("document", page);
    const all = setUp(true);
    all.options.set({ joinMic: true, joinCamera: true });
    await all.voice.join(all.target());
    await settle();
    const [room] = FakeRoom.all;
    const mic = (
      room.localParticipant.getTrackPublication("microphone") as {
        audioTrack: FakeMic;
      }
    ).audioTrack;
    const source = Object.assign(new EventTarget(), {
      muted: false,
      readyState: "live",
    });
    Object.assign(mic, { mediaStreamTrack: source });
    const hide = async (hidden: boolean) => {
      page.hidden = hidden;
      page.dispatchEvent(new Event("visibilitychange"));
      await settle();
    };
    return { ...all, room, mic, source, hide };
  };
  it("waits on return, falls back to default and removes the notice", async () => {
    const { voice, source, mic, hide } = await start();
    await hide(true);
    source.muted = true;
    source.dispatchEvent(new Event("mute"));
    await vi.advanceTimersByTimeAsync(6000);
    await hide(false);
    expect(voice.get().notice).toContain("kept the microphone off");
    mic.restartTrack.mockRejectedValueOnce(new Error("gone"));
    // The phone still holds it back: starting it again would end it.
    await vi.advanceTimersByTimeAsync(3900);
    expect(mic.restartTrack).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2100);
    expect(mic.restartTrack).toHaveBeenCalledTimes(2);
    source.muted = false;
    source.dispatchEvent(new Event("unmute"));
    await vi.advanceTimersByTimeAsync(6500);
    expect(voice.get().notice).toBeNull();
    voice.leave();
  });
  it("sends the camera anew in another size, small ones without copies", async () => {
    const { voice, room, options } = await start();
    const person = room.localParticipant;
    const camera = room.camera;
    options.set({ quality: "240" });
    await settle();
    expect(person.unpublishTrack).toHaveBeenLastCalledWith(camera, false);
    expect(person.publishTrack).toHaveBeenLastCalledWith(camera, {
      videoEncoding: { maxBitrate: 180_000, maxFramerate: 30 },
      simulcast: false,
    });
    expect(voice.get().camera).toBe(true);
    voice.leave();
  });
  it("lets go of the camera when the call ends while it is sent anew", async () => {
    const { voice, room, options } = await start();
    const { camera, localParticipant } = room;
    let refuse = (_error: Error) => undefined as void;
    localParticipant.publishTrack.mockImplementationOnce(
      () => new Promise<void>((_, reject) => (refuse = reject)),
    );
    options.set({ quality: "240" });
    await settle();
    expect(camera.stop).not.toHaveBeenCalled();
    voice.leave();
    // As LiveKit does with what is still on its way.
    refuse(new Error("closed"));
    await settle();
    expect(camera.stop).toHaveBeenCalled();
    expect(voice.get()).toMatchObject({ phase: "idle", videoProblem: null });
  });
  it("doesn't ask again and again for a microphone that was refused", async () => {
    const { voice, source, mic } = await start();
    Object.assign(source, { readyState: "ended" });
    mic.restartTrack.mockRejectedValue(
      new DOMException("no", "NotAllowedError"),
    );
    await vi.advanceTimersByTimeAsync(60_000);
    // The device it had, then the default one.
    expect(mic.restartTrack).toHaveBeenCalledTimes(2);
    expect(voice.get().micWarning).toContain("Nobody can hear you");
    voice.leave();
  });
  it("leaves an idle camera alone, then republishes and reconnects only once", async () => {
    const { voice, room, api, settings } = await start();
    const camera = room.camera;
    let active = false;
    Object.assign(camera, {
      getRTCStatsReport: async () =>
        new Map([[1, { type: "outbound-rtp", bytesSent: 10, active }]]),
    });
    await vi.advanceTimersByTimeAsync(12000);
    expect(camera.restartTrack).not.toHaveBeenCalled();
    active = true;
    await vi.advanceTimersByTimeAsync(9000);
    // The camera gives pictures: it isn't started again.
    expect(camera.restartTrack).not.toHaveBeenCalled();
    expect(room.localParticipant.unpublishTrack).toHaveBeenCalledWith(
      camera,
      false,
    );
    expect(api.joinVoice).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(8001);
    expect(api.joinVoice).toHaveBeenCalledTimes(2);
    expect(settings.get().muted).toBe(false);
    expect(voice.get().camera).toBe(true);
    const next = FakeRoom.all[1].camera;
    Object.assign(next.mediaStreamTrack, { muted: true });
    await vi.advanceTimersByTimeAsync(30000);
    expect(voice.get().cameraWarning).toContain("Nobody can see");
    expect(api.joinVoice).toHaveBeenCalledTimes(2);
    Object.assign(next.mediaStreamTrack, { muted: false });
    await vi.advanceTimersByTimeAsync(2000);
    expect(voice.get().cameraWarning).toBeNull();
    voice.leave();
  });
  it("compares clear input with the outgoing track and drops silent processing", async () => {
    const { mic, voice, settings } = await start();
    let level = 0;
    const samples = vi.fn((data: Float32Array) => data.fill(level));
    const close = vi.fn(async () => {});
    const button = { style: { boxShadow: "" } };
    Object.assign(document, { querySelectorAll: () => [button] });
    vi.stubGlobal("MediaStream", class {});
    vi.stubGlobal(
      "AudioContext",
      class {
        state = "running";
        createAnalyser = () => ({ getFloatTimeDomainData: samples });
        createMediaStreamSource = () => ({ connect: vi.fn() });
        close = close;
      },
    );
    let speech = 0;
    Object.assign(mic.processor!, { read: () => ({ peak: 0.1, speech }) });
    await vi.advanceTimersByTimeAsync(3000);
    expect(samples).toHaveBeenCalledTimes(10);
    level = 0.1;
    await vi.advanceTimersByTimeAsync(100);
    expect(button.style.boxShadow).toContain("#3dd6c4");
    level = 0;
    await vi.advanceTimersByTimeAsync(8000);
    expect(mic.stopProcessor).not.toHaveBeenCalled();
    speech = 0.5;
    await vi.advanceTimersByTimeAsync(6000);
    expect(mic.stopProcessor).toHaveBeenCalledOnce();
    settings.set({ muted: true });
    expect(button.style.boxShadow).toBe("");
    expect(close).toHaveBeenCalledOnce();
    voice.leave();
  });
  it("reports camera loss and lets it return without a restart", async () => {
    const { voice, room, hide } = await start();
    const camera = room.camera;
    await hide(true);
    Object.assign(camera.mediaStreamTrack, { muted: true });
    await vi.advanceTimersByTimeAsync(6000);
    await hide(false);
    expect(voice.get().notice).toContain("kept the camera off");
    Object.assign(camera.mediaStreamTrack, { muted: false });
    await vi.advanceTimersByTimeAsync(5000);
    expect(camera.restartTrack).not.toHaveBeenCalled();
    voice.leave();
  });
  it("warns once for a stuck microphone sender, then allows a manual retry", async () => {
    const { voice, room, mic, api } = await start();
    const person = room.localParticipant;
    const stuck = {
      getRTCStatsReport: async () =>
        new Map([[1, { type: "outbound-rtp", bytesSent: 42 }]]),
    };
    Object.assign(mic, stuck);
    person.unpublishTrack.mockImplementationOnce(async () => {
      person.trackPublications.delete("microphone");
    });
    person.publishTrack.mockImplementationOnce(async () => {
      person.trackPublications.set("microphone", { audioTrack: mic });
    });
    await vi.advanceTimersByTimeAsync(17001);
    expect(person.publishTrack).toHaveBeenLastCalledWith(mic, {});
    expect(api.joinVoice).toHaveBeenCalledTimes(2);
    const pub = FakeRoom.all[1].localParticipant.getTrackPublication(
      "microphone",
    ) as { audioTrack: FakeMic };
    Object.assign(pub.audioTrack, stuck);
    await vi.advanceTimersByTimeAsync(40000);
    expect(voice.get().micWarning).toContain("Nobody can hear you");
    expect(api.joinVoice).toHaveBeenCalledTimes(2);
    expect(pub.audioTrack.restartTrack).not.toHaveBeenCalled();
    voice.retry("microphone");
    await vi.advanceTimersByTimeAsync(1);
    expect(pub.audioTrack.restartTrack).toHaveBeenCalledOnce();
    expect(voice.get().micWarning).toBeNull();
    voice.leave();
  });
  it("doesn't publish a microphone muted while the old sender was being removed", async () => {
    const { voice, room, mic, settings } = await start();
    Object.assign(mic, {
      getRTCStatsReport: async () =>
        new Map([[1, { type: "outbound-rtp", bytesSent: 42 }]]),
    });
    const person = room.localParticipant;
    person.unpublishTrack.mockImplementationOnce(async () => {
      person.trackPublications.delete("microphone");
      person.isMicrophoneEnabled = false;
      settings.set({ muted: true });
    });
    person.publishTrack.mockClear();
    await vi.advanceTimersByTimeAsync(12000);
    expect(person.unpublishTrack).toHaveBeenCalledWith(mic, false);
    expect(person.publishTrack).not.toHaveBeenCalled();
    expect(mic.stop).toHaveBeenCalled();
    expect(voice.get().micWarning).toBeNull();
    voice.leave();
  });
  it("doesn't restart after mute, camera off or leave", async () => {
    const { voice, room, mic, source, settings } = await start();
    const camera = room.camera;
    await vi.advanceTimersByTimeAsync(2000);
    source.readyState = "ended";
    source.dispatchEvent(new Event("ended"));
    await settle();
    expect(mic.restartTrack).toHaveBeenCalledOnce();
    settings.set({ muted: true });
    await voice.setCamera(false);
    await vi.advanceTimersByTimeAsync(12000);
    expect(camera.restartTrack).not.toHaveBeenCalled();
    expect(room.localParticipant.unpublishTrack).toHaveBeenCalledTimes(1);
    voice.leave();
    expect(vi.getTimerCount()).toBe(0);
  });
});
