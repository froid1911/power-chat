/**
 * The voice call of this page. There is one at most, and it belongs to the
 * page, not to a component: opening another drive closes the chat, and the
 * call goes on. This is the only file that knows LiveKit; its library loads
 * once the page is idle, or with the first call; see call-ready.ts.
 */
import type * as LiveKit from "livekit-client";
import { useSyncExternalStore } from "react";
import { audioSettings, type createAudioSettings } from "./audio-settings.js";
import type { ChatApi, PresenceUser } from "./api.js";
import type { Me } from "./identity.js";
import {
  createMicPipeline,
  loadMicStages,
  type MicPipeline,
} from "./mic-pipeline.js";
import type { RoomSoundName } from "./sound.js";
import {
  keptRoute,
  type Relay,
  type Route,
  routeLine,
  routesOf,
  type Speakers,
  speakersHere,
  usualOf,
} from "./sound-route.js";
import { playRoomSound } from "./use-sound.js";
import { voiceOptions, type createVoiceOptions } from "./voice-options.js";
import { JOIN_TRIES, joinProblem } from "./voice-tries.js";

/** The channel to talk in, and who talks. */
export type CallTarget = {
  api: Pick<ChatApi, "joinVoice" | "heartbeat" | "leave">;
  me: Me;
  serverId: string;
  serverName: string;
  driveId: string | null;
  channelId: string;
  channelName: string;
  /** Where a closing window says so; see ChatFeatures. */
  leavePath: string | null;
};

/** A picture in the call: someone's camera, or their screen. */
export type VideoFeed = {
  id: string;
  userId: string;
  kind: "camera" | "screen";
  mine: boolean;
  /** Shows it in a video element, until the returned call. */
  show: (element: HTMLVideoElement) => () => void;
};

/** How the microphone is treated: by the browser, and by this app. */
export type MicReport = {
  /** The browser's own; undefined where it doesn't say. */
  echoCancellation: boolean | string | undefined;
  noiseSuppression: boolean | undefined;
  autoGainControl: boolean | undefined;
  guard: boolean;
  denoise: boolean;
};

export type VoiceState = {
  phase: "idle" | "connecting" | "connected" | "reconnecting" | "failed";
  target: CallTarget | null;
  /** Why it failed, for people to read. */
  problem: string | null;
  /** What is said while it is tried again to get in, or null. */
  waiting: string | null;
  /** It failed because the same person went in on another device or tab. */
  elsewhere: boolean;
  /** Who is speaking, by user id. */
  speaking: ReadonlySet<string>;
  /** How many others are in the room. */
  others: number;
  /** False for someone who may only listen. */
  canTalk: boolean;
  /** One's own hand is up, to say something. */
  hand: boolean;
  /** Why the microphone didn't turn on. */
  micProblem: string | null;
  /** Null while the microphone is off. */
  mic: MicReport | null;
  /** The browser holds the sound back until a click. */
  silenced: boolean;
  videos: readonly VideoFeed[];
  /** Whether this person's own camera is on, and their screen shared. */
  camera: boolean;
  screen: boolean;
  /** One's own camera is the one on the back of a phone. */
  backCamera: boolean;
  /** Why the camera or the screen isn't shown. */
  videoProblem: string | null;
  /** Where this phone can play the call; empty where nothing can be chosen. */
  routes: readonly Route[];
  /** Where it plays it now. */
  route: Route | null;
  /** The microphone stays open while muted, to keep the sound where it is. */
  micHeld: boolean;
  /** Why the sound isn't where it was asked to be. */
  routeProblem: string | null;
};

const IDLE: VoiceState = {
  phase: "idle",
  target: null,
  problem: null,
  waiting: null,
  elsewhere: false,
  speaking: new Set(),
  others: 0,
  canTalk: true,
  hand: false,
  micProblem: null,
  mic: null,
  silenced: false,
  videos: [],
  camera: false,
  screen: false,
  backCamera: false,
  videoProblem: null,
  routes: [],
  route: null,
  micHeld: false,
  routeProblem: null,
};

/** Without a call that works there is nothing to see. */
const NO_PICTURES = { videos: [], camera: false, screen: false };

const BEAT_MS = 15_000;
/** The waits before each try to get back into a call: about a minute in all. */
const RETRY_MS = [0, 1000, 2000, 4000, 8000, 15_000, 30_000];
/** A call that held this long starts over with its tries. */
const HELD_MS = 60_000;
/** After such a gap, as when the device slept, nobody expects to be heard. */
const LONG_GAP_MS = 90_000;
/** Two screens shared within this time were started without seeing the other. */
const AT_ONCE_MS = 1500;
/** Heartbeats in a row that say someone has no place in the room. */
const MISSES = 2;

type Deps = {
  load: () => Promise<typeof LiveKit>;
  settings: ReturnType<typeof createAudioSettings>;
  sound: (name: RoomSoundName) => void;
  windowId: string;
  options: ReturnType<typeof createVoiceOptions>;
  pipeline: (onBroken: () => void) => MicPipeline;
  /** Loads what the pipeline will need. */
  loadStages: (denoise: boolean) => Promise<unknown>;
  speakers: Speakers;
};

class Refused extends Error {
  constructor(
    message: string,
    readonly code: string | undefined,
  ) {
    super(message);
  }

  /** It may work in a moment: nobody said no. */
  get passing(): boolean {
    return this.code === "UNREACHABLE" || this.code === "VOICE_DOWN";
  }
}

/** What to tell someone whose microphone didn't turn on. */
export function micMessage(error: unknown): string {
  const name = (error as { name?: string } | null)?.name;
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Your browser blocks the microphone here. Allow it in the site settings next to the address, then unmute.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "No microphone was found. Connect one, then unmute.";
  }
  if (name === "NotReadableError" || name === "AbortError") {
    return "Another app is using the microphone. Close it, then unmute.";
  }
  return "The microphone couldn't be turned on. Try unmuting again.";
}

/** What to tell someone whose camera didn't turn on. */
function cameraMessage(error: unknown): string {
  return micMessage(error)
    .replaceAll("microphone", "camera")
    .replace("then unmute", "then turn it on again")
    .replace("Try unmuting again", "Try again");
}

/** Why a screen isn't shared; null for someone who changed their mind. */
function screenMessage(error: unknown): string | null {
  const { name, message } = (error ?? {}) as {
    name?: string;
    message?: string;
  };
  if (name === "NotAllowedError") {
    return /system/i.test(message ?? "")
      ? "Your computer doesn't let the browser record the screen. Allow it in the system's privacy settings."
      : null;
  }
  return "The screen couldn't be shared. Try again.";
}

export function createVoice({
  load,
  settings,
  sound,
  windowId,
  options,
  pipeline,
  loadStages,
  speakers,
}: Deps) {
  let state = IDLE;
  const listeners = new Set<() => void>();
  const set = (change: Partial<VoiceState>) => {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  };

  /** Counts calls: whatever an earlier one still does is ignored. */
  let call = 0;
  let room: LiveKit.Room | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  /** When the call last worked, as far as this page was awake to see it. */
  let alive = 0;
  let misses = 0;
  const players = new Set<HTMLMediaElement>();
  /** The sound of the others, for the echo guard. */
  const others = new Map<LiveKit.RemoteTrack, MediaStreamTrack>();
  /** The camera comes back by itself after a short break in the call. */
  let wantsCamera = false;
  /** Since when one's own screen is shared. */
  let screenSince: number | null = null;
  /** Which of a phone's cameras it is: the front one, or the one on the back. */
  let facing: "user" | "environment" = "user";
  let flipping = false;
  /** The microphone is there, muted, for a recording to start with. */
  let standsBy = false;
  /** Where the sound was sent; null leaves it to the phone. For the visit. */
  let chosen: Route | null = null;
  /** What there was to choose from when last looked at, in an earlier call too. */
  let seen: readonly Route[] = [];
  let relay: Relay | null = null;
  let switching = false;
  /** What the browser said of the last switch that failed. */
  let routeError: string | null = null;

  const inCall = () =>
    state.phase === "connected" || state.phase === "reconnecting";

  // ── presence ────────────────────────────────────────────────────────────

  const beat = (): void => {
    const { target } = state;
    if (!target || !inCall()) return;
    if (state.phase === "connected") {
      // The device slept, and the call may not have noticed the break yet.
      if (Date.now() - alive > 10 * LONG_GAP_MS) {
        fail("The connection to the voice server was lost.");
        return;
      }
      muteAfterGap();
    }
    const { muted, deafened } = settings.get();
    // Access or the sign-in is gone: nobody stays in a room unseen. Once may
    // be a login being renewed; twice is not.
    const missing = () => {
      if (state.target !== target || state.phase !== "connected") return;
      misses += 1;
      if (misses >= MISSES) fail("You're no longer in this voice room.");
    };
    void target.api
      .heartbeat({
        serverId: target.serverId,
        userId: target.me.id,
        userName: target.me.name,
        avatarColor: target.me.color,
        voiceChannelId: target.channelId,
        muted: muted || deafened || !state.canTalk,
        hand: state.hand,
        windowId,
        active: false,
      })
      .then((online) => {
        const shown = online.find((p) => p.userId === target.me.id);
        if (shown?.voiceChannelId === target.channelId) misses = 0;
        else missing();
      })
      .catch((error: { code?: string }) => {
        // A refusal counts; a request that got lost doesn't.
        if (
          ["FORBIDDEN", "SIGNED_OUT", "BANNED", "MEMBERS_ONLY"].includes(
            error.code ?? "",
          )
        ) {
          missing();
        }
      });
  };
  const gone = (target: CallTarget) => {
    void target.api
      .heartbeat({
        serverId: target.serverId,
        userId: target.me.id,
        userName: target.me.name,
        leaving: true,
        windowId,
      })
      .catch((): PresenceUser[] => []);
  };

  // ── microphone and headphones ───────────────────────────────────────────

  const micTrack = (): LiveKit.LocalAudioTrack | undefined =>
    room?.localParticipant.getTrackPublication(
      "microphone" as LiveKit.Track.Source,
    )?.audioTrack;
  /** What the microphone goes through, if anything. */
  const pipelineOf = (track: LiveKit.LocalAudioTrack | undefined) =>
    track?.getProcessor() as MicPipeline | undefined;
  /** The others as the loudspeaker plays them. */
  const audible = () => (settings.get().deafened ? [] : others.values());

  const reportMic = () => {
    const track = micTrack();
    if (!track || track.isMuted) {
      if (state.mic) set({ mic: null });
      return;
    }
    const from = track.getSourceTrackSettings();
    const { guard, denoise } = options.get();
    const works = pipelineOf(track)?.works() ?? false;
    set({
      mic: {
        echoCancellation: from.echoCancellation,
        noiseSuppression: from.noiseSuppression,
        autoGainControl: from.autoGainControl,
        guard: works && guard,
        denoise: works && denoise,
      },
    });
  };

  let treating = Promise.resolve();
  /**
   * Echo guard and noise suppression, as chosen on this device. After the
   * microphone is on, and never in its way: what fails here leaves it plain.
   */
  const treatMic = (): Promise<void> => {
    treating = treating.then(async () => {
      const track = micTrack();
      if (!track || track.isMuted) return reportMic();
      const stages = options.get();
      try {
        const has = pipelineOf(track);
        if (!stages.guard && !stages.denoise) {
          if (has) await track.stopProcessor();
        } else if (has?.works()) {
          await has.setStages(stages);
        } else {
          const next = pipeline(() => {
            void track
              .stopProcessor()
              .catch(() => undefined)
              .then(reportMic);
          });
          next.hear(audible());
          await next.setStages(stages);
          await track.setProcessor(next);
          if (!next.works()) await track.stopProcessor();
        }
      } catch {
        await track.stopProcessor().catch(() => undefined);
      }
      reportMic();
    });
    return treating;
  };
  const listenToOthers = () => pipelineOf(micTrack())?.hear(audible());
  /** On Android the sound stays at the ear only while the mic is open. */
  const holdsMic = () => speakers.way === "microphone" && chosen !== null;
  const keepMic = () => {
    const track = micTrack();
    if (track) track.stopOnMute = !holdsMic();
  };
  options.subscribe(() => void treatMic());

  let applying: Promise<void> | null = null;
  /** Brings the microphone in line with the settings, one step at a time. */
  const bringInLine = async (): Promise<void> => {
    for (;;) {
      const live = room;
      if (!live || !inCall()) return;
      const { muted, deafened } = settings.get();
      const on = !muted && !deafened && state.canTalk;
      if (live.localParticipant.isMicrophoneEnabled === on) {
        const has = live.localParticipant.getTrackPublication(
          "microphone" as LiveKit.Track.Source,
        );
        const ready = standsBy || holdsMic();
        if (on || !ready || has || !state.canTalk) return;
      }
      try {
        if (!on && !live.localParticipant.isMicrophoneEnabled) {
          // Muted before it is sent: nobody hears a moment of it.
          const [track] = await live.localParticipant.createTracks({
            audio: true,
          });
          try {
            // Off, not only silent: the browser's recording sign goes out.
            (track as LiveKit.LocalAudioTrack).stopOnMute = !holdsMic();
            await track.mute();
            if (room !== live || !(standsBy || holdsMic())) {
              track.stop();
              continue;
            }
            await live.localParticipant.publishTrack(track);
          } catch (error) {
            track.stop();
            throw error;
          }
          keepMic();
          set({ micProblem: null });
          void seeRoutes();
          continue;
        }
        await live.localParticipant.setMicrophoneEnabled(on);
        // The call got a new room meanwhile: do the same there.
        if (room !== live) continue;
        keepMic();
        void treatMic();
        if (on) {
          relay?.again();
          // Now that it may be used, the browser says what there is.
          void seeRoutes();
        }
        if (on) set({ micProblem: null });
        if (live.localParticipant.isMicrophoneEnabled !== on) return;
      } catch (error) {
        if (room !== live) continue;
        if (holdsMic()) {
          // It may be the place that is gone, not the microphone.
          await playAsUsual(error);
          continue;
        }
        // Off again, so that the button shows what is true.
        set({ micProblem: micMessage(error) });
        if (on) settings.set({ muted: true });
        standsBy = false;
        return;
      }
    }
  };
  let asked = false;
  const applyMic = (): Promise<void> => {
    asked = true;
    applying ??= (async () => {
      await Promise.resolve();
      try {
        while (asked) {
          asked = false;
          await bringInLine();
        }
      } finally {
        // Right with the last look, so that nobody asks in between unheard.
        applying = null;
      }
    })();
    return applying;
  };
  const applySettings = () => {
    const { deafened } = settings.get();
    for (const player of players) player.muted = deafened;
    relay?.mute(deafened);
    listenToOthers();
    void applyMic();
    beat();
  };
  settings.subscribe(applySettings);

  // ── where a phone plays the call ────────────────────────────────────────

  const play = (track: LiveKit.RemoteTrack) => {
    const player = track.attach();
    player.muted = settings.get().deafened;
    player.style.display = "none";
    document.body.append(player);
    players.add(player);
  };
  const stopPlaying = (track: LiveKit.RemoteTrack) => {
    for (const player of track.detach()) {
      // A picture's element belongs to the page.
      if (players.delete(player)) player.remove();
    }
  };
  const showRoute = () => {
    const route = chosen ?? usualOf(seen) ?? null;
    set({ route, micHeld: holdsMic() });
  };

  /** Sends the sound where it was asked to go. Throws if that didn't work. */
  const routeSound = async (): Promise<void> => {
    if (speakers.way === "output") {
      if (chosen) {
        relay ??= speakers.relay(() => void playAsUsual("it stopped"));
        // Nothing may wait before this: it is only allowed in a tap.
        await relay.to(chosen);
        relay.mute(settings.get().deafened);
        for (const track of others.keys()) stopPlaying(track);
        relay.hear(others.values());
      } else if (relay) {
        relay.close();
        relay = null;
        for (const track of others.keys()) {
          if (track.attachedElements.length === 0) play(track);
        }
      }
      return;
    }
    const live = room;
    if (!live) return;
    keepMic();
    const id = chosen?.id ?? "default";
    const there = await live.switchActiveDevice("audioinput", id);
    if (room !== live) return;
    if (chosen && !there) throw new Error("another device was used");
    const track = micTrack();
    // Muted, LiveKit leaves it as it is until it is on again.
    if (track?.isMuted && chosen) await track.restartTrack();
    else if (track?.isMuted) track.stop();
    // Not waited for: it may be what asked for this.
    void applyMic();
    void treatMic();
  };

  /** Whatever went wrong: nobody is left without sound. */
  const playAsUsual = async (why: unknown): Promise<void> => {
    chosen = null;
    const { name, message } = (why ?? {}) as Partial<Error>;
    routeError = typeof why === "string" ? why : `${name}: ${message}`;
    set({
      routeProblem: "The sound couldn't be switched. It plays as before.",
    });
    showRoute();
    try {
      await routeSound();
    } catch (error) {
      // The microphone was let go for the switch, and doesn't come back.
      set({ micProblem: micMessage(error) });
      settings.set({ muted: true });
    }
  };

  const setRoute = async (route: Route): Promise<void> => {
    if (!inCall() || switching) return;
    switching = true;
    chosen = route.id === usualOf(seen)?.id ? null : route;
    set({ routeProblem: null });
    try {
      await routeSound();
      routeError = null;
    } catch (error) {
      await playAsUsual(error);
    } finally {
      switching = false;
    }
    showRoute();
  };

  /** Looks at what there is to choose from, and drops a choice that is over. */
  const seeRoutes = async (): Promise<void> => {
    if (!speakers.way || !room) return;
    const devices = await speakers.list().catch(() => null);
    if (!devices || !inCall()) return;
    // Without a microphone, there is nothing to move the sound with.
    const can = speakers.way === "output" || state.canTalk;
    const routes = can ? routesOf(speakers.way, devices) : [];
    const kept = keptRoute(chosen, seen, routes);
    const over = chosen !== null && kept === null;
    chosen = kept;
    seen = routes;
    set({ routes: routes.length > 1 ? routes : [] });
    showRoute();
    if (over) await routeSound().catch(playAsUsual);
  };
  speakers.onChange(() => void seeRoutes());

  // ── camera and screens ──────────────────────────────────────────────────

  /**
   * One screen at a time: whoever shares last is seen, and the one before ends
   * by itself. Of two that start at once, both sides keep the same one.
   */
  const giveWay = (live: LiveKit.Room, before: readonly VideoFeed[]) => {
    if (!state.screen) {
      screenSince = null;
      return;
    }
    screenSince ??= Date.now();
    const atOnce = Date.now() - screenSince < AT_ONCE_MS;
    const taken = state.videos.some(
      (v) =>
        v.kind === "screen" &&
        !v.mine &&
        !before.some((b) => b.id === v.id) &&
        !(atOnce && live.localParticipant.identity < v.userId),
    );
    if (!taken) return;
    void setScreen(false).then(() => {
      if (room !== live) return;
      set({
        videoProblem:
          "Someone else is sharing their screen now, so yours has ended.",
      });
    });
  };

  /** Looks again at who shows what. */
  const lookAround = () => {
    const live = room;
    if (!live) return;
    const before = state.videos;
    const videos: VideoFeed[] = [];
    let camera = false;
    let screen = false;
    for (const person of [
      live.localParticipant,
      ...live.remoteParticipants.values(),
    ]) {
      const mine = person === live.localParticipant;
      for (const publication of person.trackPublications.values()) {
        const track = publication.videoTrack;
        if (!track || publication.isMuted) continue;
        const kind = publication.source === "camera" ? "camera" : "screen";
        if (mine && kind === "camera") camera = true;
        if (mine && kind === "screen") screen = true;
        // The same picture stays the same feed, so it isn't drawn anew.
        const id = `${person.identity}/${publication.trackSid}`;
        videos.push(
          state.videos.find((v) => v.id === id) ?? {
            id,
            userId: person.identity,
            kind,
            mine,
            show(element) {
              track.attach(element);
              return () => {
                track.detach(element);
              };
            },
          },
        );
      }
    }
    const backCamera = camera && facing === "environment";
    set({ videos, camera, screen, backCamera });
    giveWay(live, before);
  };

  /** One's own camera in the call, as the library holds it. */
  const ownCamera = (live: LiveKit.Room) =>
    live.localParticipant.getTrackPublication("camera" as LiveKit.Track.Source)
      ?.videoTrack;

  /** Goes by the camera the browser took, which may not be the one asked for. */
  const seeFacing = (live: LiveKit.Room) => {
    const taken = ownCamera(live)?.mediaStreamTrack.getSettings().facingMode;
    if (taken === "user" || taken === "environment") facing = taken;
  };

  const setCamera = async (
    on: boolean,
    /** After a break in the call: what it says about that stays. */
    restoring = false,
  ): Promise<void> => {
    const live = room;
    if (!live || state.phase !== "connected" || (on && !state.canTalk)) return;
    wantsCamera = on;
    if (!restoring) set({ videoProblem: null });
    try {
      await live.localParticipant.setCameraEnabled(
        on,
        // After a break in the call, the same one again.
        on && facing === "environment" ? { facingMode: facing } : undefined,
      );
      if (on && room === live) seeFacing(live);
    } catch (error) {
      if (room !== live) return;
      wantsCamera = false;
      set({ videoProblem: cameraMessage(error) });
    }
    // Turned off, or out of the call, while the browser was still asking.
    if (on && (!wantsCamera || room !== live)) {
      await live.localParticipant
        .setCameraEnabled(false)
        .catch(() => undefined);
    }
    if (room === live) lookAround();
  };

  /** Swaps a phone's front camera for the one on its back, or back again. */
  const flipCamera = async (): Promise<void> => {
    const live = room;
    const track = live && ownCamera(live);
    if (!track || !state.camera || flipping) return;
    flipping = true;
    set({ videoProblem: null });
    const before = facing;
    const { resolution } = live.options.videoCaptureDefaults ?? {};
    const take = async (facingMode: typeof facing) => {
      await track.restartTrack({ facingMode, resolution });
      facing = facingMode;
      seeFacing(live);
      // One's own picture stopped with the first camera, and stays frozen.
      for (const element of track.attachedElements) {
        void element.play().catch(() => undefined);
      }
    };
    let videoProblem: string | null = null;
    try {
      await take(before === "user" ? "environment" : "user");
      if (facing === before) videoProblem = "No other camera was found.";
    } catch {
      // The library let go of the first camera to try the other one.
      videoProblem = "The other camera couldn't be turned on.";
      await take(before).catch(async (error: unknown) => {
        videoProblem = cameraMessage(error);
        if (room === live) await setCamera(false);
      });
    } finally {
      flipping = false;
    }
    if (room !== live) {
      // Out of the call while the browser was still asking.
      track.stop();
      return;
    }
    lookAround();
    set({ videoProblem });
  };

  const setScreen = async (on: boolean): Promise<void> => {
    const live = room;
    if (!live || state.phase !== "connected" || (on && !state.canTalk)) return;
    set({ videoProblem: null });
    try {
      await live.localParticipant.setScreenShareEnabled(on, {
        // A tab's sound comes along. The computer's doesn't: the others would
        // hear themselves.
        audio: true,
        systemAudio: "exclude",
        selfBrowserSurface: "exclude",
        surfaceSwitching: "include",
        contentHint: "detail",
        resolution: { width: 1920, height: 1080, frameRate: 15 },
      });
    } catch (error) {
      if (room === live) set({ videoProblem: screenMessage(error) });
    }
    if (room === live) lookAround();
  };

  // ── the call ────────────────────────────────────────────────────────────

  /** Drops the connection without a word to anyone. */
  const drop = () => {
    const old = room;
    room = null;
    for (const player of players) player.remove();
    players.clear();
    others.clear();
    relay?.hear([]);
    void old?.disconnect().catch(() => undefined);
  };

  const fail = (problem: string, elsewhere = false): void => {
    call += 1;
    wantsCamera = false;
    const { target } = state;
    const was = inCall();
    clearInterval(timer);
    drop();
    relay?.rest();
    set({ ...IDLE, phase: "failed", target, problem, elsewhere });
    if (target && was) gone(target);
    if (was) sound("leave");
  };

  /** Nobody is heard or seen again unawares after a long break. */
  const muteAfterGap = () => {
    const gap = Date.now() - alive;
    alive = Date.now();
    if (gap <= LONG_GAP_MS) return;
    settings.set({ muted: true });
    if (state.camera) void setCamera(false);
    wantsCamera = false;
  };

  /**
   * Into the room, or back into it: `tries` counts the ways back so far, and
   * `joins` the failed first ways in.
   */
  const connect = async (
    target: CallTarget,
    tries: number,
    joins = 0,
  ): Promise<void> => {
    const mine = ++call;
    const current = () => mine === call;
    // What still comes from the call before this one must not end this one.
    drop();
    const back = tries > 0;
    let since = Infinity;
    /** Tries once more with a fresh pass; people stay listed meanwhile. */
    const again = async (problem: string) => {
      const done = Date.now() - since > HELD_MS ? 0 : tries;
      const wait = RETRY_MS.at(done);
      // By the clock too: a device that slept long doesn't walk back in.
      if (wait === undefined || Date.now() - alive > 10 * LONG_GAP_MS) {
        fail(problem);
        return;
      }
      const shared = state.screen;
      drop();
      set({ ...NO_PICTURES, phase: "reconnecting", speaking: new Set() });
      if (shared) {
        set({
          videoProblem:
            "The connection dropped, so your screen is no longer shared.",
        });
      }
      await new Promise((resolve) => setTimeout(resolve, wait));
      if (current()) await connect(target, done + 1);
    };
    try {
      const [pass, livekit] = await Promise.all([
        target.api
          .joinVoice(
            target.serverId,
            target.channelId,
            target.me,
            windowId,
            back || joins > 0,
          )
          .catch((error: Error) => {
            const { code } = error as { code?: string };
            throw new Refused(error.message, code);
          }),
        load(),
      ]);
      if (!current()) return;
      const { DisconnectReason, Room, RoomEvent } = livekit;
      const next = new Room({
        // `close` does it, for good: a page that comes back is in no call.
        disconnectOnPageLeave: false,
        audioCaptureDefaults: {
          // A phone plays through its loudspeaker: "all" also takes out what
          // other apps play. A browser that doesn't know it takes it as true.
          echoCancellation: (options.phone ? "all" : true) as boolean,
          noiseSuppression: true,
          autoGainControl: true,
          ...(holdsMic() && chosen && { deviceId: { exact: chosen.id } }),
        },
        // Muted means off: the browser's recording sign goes out too.
        publishDefaults: {
          stopMicTrackOnMute: true,
          videoEncoding: { maxBitrate: 1_200_000, maxFramerate: 30 },
          screenShareEncoding: { maxBitrate: 2_500_000, maxFramerate: 15 },
        },
        videoCaptureDefaults: {
          resolution: { width: 1280, height: 720, frameRate: 30 },
        },
        // Nobody sends or gets a picture larger than it is shown, or one
        // that isn't on the page.
        adaptiveStream: true,
        dynacast: true,
      });
      const here = () => current() && room === next;
      let opened = false;
      next
        .on(RoomEvent.TrackSubscribed, (track) => {
          if (!here()) return;
          if (track.kind !== "audio") {
            // LiveKit holds a picture back once it was shown and no longer
            // is. Without this, those on other pages would all be sent.
            track.attach();
            track.detach();
            lookAround();
            return;
          }
          others.set(track, track.mediaStreamTrack);
          if (relay) relay.hear(others.values());
          else play(track);
          listenToOthers();
        })
        .on(RoomEvent.TrackUnsubscribed, (track) => {
          if (others.delete(track)) {
            relay?.hear(others.values());
            listenToOthers();
          }
          stopPlaying(track);
          if (here()) lookAround();
        })
        // At TrackUnsubscribed, LiveKit still has the picture that ended.
        .on(RoomEvent.TrackUnpublished, () => here() && lookAround())
        .on(RoomEvent.TrackMuted, () => here() && lookAround())
        .on(RoomEvent.TrackUnmuted, () => here() && lookAround())
        .on(RoomEvent.LocalTrackPublished, () => here() && lookAround())
        .on(RoomEvent.LocalTrackUnpublished, () => here() && lookAround())
        .on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
          if (here()) {
            set({ speaking: new Set(speakers.map((s) => s.identity)) });
          }
        })
        .on(RoomEvent.ParticipantConnected, () => {
          if (!here()) return;
          set({ others: next.remoteParticipants.size });
          sound("join");
        })
        .on(RoomEvent.ParticipantDisconnected, () => {
          if (!here()) return;
          lookAround();
          set({ others: next.remoteParticipants.size });
          if (state.phase === "connected") sound("leave");
        })
        .on(RoomEvent.ParticipantPermissionsChanged, (_before, person) => {
          if (!here() || person !== next.localParticipant) return;
          set({ canTalk: person.permissions?.canPublish ?? false });
          void seeRoutes();
          applySettings();
        })
        .on(RoomEvent.AudioPlaybackStatusChanged, () => {
          if (here()) set({ silenced: !next.canPlaybackAudio });
        })
        .on(RoomEvent.SignalReconnecting, () => {
          if (here() && opened) set({ phase: "reconnecting" });
        })
        .on(RoomEvent.Reconnecting, () => {
          // It would use the old pass. Ask Switchboard instead, which knows
          // whether the call went on elsewhere.
          if (here() && opened)
            void again("The connection to the voice server was lost.");
        })
        .on(RoomEvent.Reconnected, () => {
          if (!here()) return;
          muteAfterGap();
          set({ phase: "connected" });
          applySettings();
        })
        .on(RoomEvent.Disconnected, (reason) => {
          // A try that fails isn't a call that ended: `connect` says so below.
          if (!here() || !opened) return;
          if (
            reason === DisconnectReason.DUPLICATE_IDENTITY ||
            reason === DisconnectReason.PARTICIPANT_REMOVED
          ) {
            fail("You joined voice from another device or tab.", true);
          } else {
            // The channel has a new room, because someone lost access, or
            // the voice server went away. Whoever may enter gets a new pass.
            void again("The connection to the voice server was lost.");
          }
        });
      room = next;
      const turn = back ? tries - 1 : joins;
      await next.connect(pass.url, pass.token, {
        peerConnectionTimeout: (JOIN_TRIES[turn] ?? JOIN_TRIES.at(-1)).open,
      });
      if (!here()) {
        void next.disconnect().catch(() => undefined);
        return;
      }
      opened = true;
      set({
        phase: "connected",
        waiting: null,
        others: next.remoteParticipants.size,
        canTalk: pass.canTalk,
        silenced: !next.canPlaybackAudio,
      });
      since = Date.now();
      misses = 0;
      if (back) muteAfterGap();
      alive = Date.now();
      clearInterval(timer);
      timer = setInterval(beat, BEAT_MS);
      if (!back) sound("join");
      if (relay && chosen) void relay.wake(chosen).catch(playAsUsual);
      void seeRoutes();
      applySettings();
      lookAround();
      if (wantsCamera) void setCamera(true, true);
    } catch (error) {
      if (!current()) return;
      const refused = error instanceof Refused ? error : null;
      // Ours are written for people; the library's aren't.
      const { text, meanwhile, answers } = joinProblem(
        error,
        globalThis.navigator?.onLine !== false,
      );
      const problem = refused?.message ?? text;
      if (back && refused?.passing !== false) {
        await again(problem);
        return;
      }
      if (refused || meanwhile === null || joins >= JOIN_TRIES.length - 1) {
        fail(problem, refused?.code === "VOICE_ELSEWHERE");
        return;
      }
      drop();
      set({ waiting: meanwhile });
      if (!answers) {
        const { pause } = JOIN_TRIES[joins];
        await new Promise((resolve) => setTimeout(resolve, pause));
      }
      if (current()) await connect(target, 0, joins + 1);
    }
  };

  return {
    /** The window this call runs in, as Switchboard knows it. */
    windowId,
    /**
     * Loads what a call needs, while it can still be loaded. What fails is
     * tried again the next time, or by the call itself.
     */
    async prepare(): Promise<void> {
      await Promise.allSettled([load(), loadStages(options.get().denoise)]);
    },
    get: () => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    join(target: CallTarget): Promise<void> {
      const before = state.target;
      if (before && inCall()) gone(before);
      clearInterval(timer);
      wantsCamera = false;
      facing = "user";
      standsBy = false;
      set({ ...IDLE, phase: "connecting", target });
      return connect(target, 0);
    },
    leave(): void {
      const { target } = state;
      const was = inCall();
      call += 1;
      wantsCamera = false;
      clearInterval(timer);
      drop();
      relay?.rest();
      set(IDLE);
      if (target && was) gone(target);
      if (was) sound("leave");
    },
    /**
     * Gets the microphone ready without turning it on. A recording starts
     * with it, and would miss the first words if it only came with them.
     */
    standBy(on = true): Promise<void> {
      standsBy = on;
      return applyMic();
    },
    setCamera: (on: boolean) => setCamera(on),
    flipCamera,
    setScreen,
    /** From a tap: plays the call at the ear, out loud, or in a headset. */
    setRoute,
    /** What the phone offers for that, for the voice settings. */
    routeReport: async (): Promise<string> =>
      routeLine(
        speakers.way,
        await speakers.list().catch(() => []),
        routeError,
      ),
    /** Raises one's hand, or lowers it. */
    setHand(hand: boolean): void {
      if (!inCall()) return;
      set({ hand });
      beat();
    },
    /**
     * What the echo guard measured in this call; null while it doesn't run.
     * Asked for, not told: it changes every second, and only the voice
     * settings show it.
     */
    echo: () => pipelineOf(micTrack())?.echo() ?? null,
    /** From a click: lets the browser play what it held back. */
    async hear(): Promise<void> {
      await room?.startAudio().catch(() => undefined);
      if (room) set({ silenced: !room.canPlaybackAudio });
    },
    /** The page is closing: only a beacon still gets out. */
    close(): void {
      const { target } = state;
      if (!target) return;
      if (target.leavePath && inCall()) {
        target.api.leave(target.leavePath, windowId);
      }
      call += 1;
      clearInterval(timer);
      drop();
      relay?.rest();
      set(IDLE);
    },
  };
}

export const voice = createVoice({
  load: () => import("livekit-client"),
  settings: audioSettings,
  sound: playRoomSound,
  windowId: crypto.randomUUID(),
  options: voiceOptions,
  pipeline: createMicPipeline,
  loadStages: loadMicStages,
  speakers: speakersHere(voiceOptions.phone),
});
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => voice.close());
}

export function useVoice(): VoiceState {
  return useSyncExternalStore(voice.subscribe, voice.get);
}
