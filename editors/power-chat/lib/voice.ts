/**
 * The voice call of this page. There is one at most, and it belongs to the
 * page, not to a component: opening another drive closes the chat, and the
 * call goes on. This is the only file that knows LiveKit; its library loads
 * once the page is idle, or with the first call; see call-ready.ts.
 */
import { isHandheld } from "./active.js";
import {
  createBackground,
  backgroundsWork,
  type BackgroundProcessor,
} from "./background.js";
import {
  available,
  audioCapture,
  playOn,
  resolution,
  talkKey,
  type Device,
} from "./call-devices.js";
import { callMeter } from "./call-meter.js";
import { check, outgoing, type Medium, type Watch } from "./call-watch.js";
import { connection, type Sample } from "./call-stats.js";
import type * as LiveKit from "livekit-client";
import { useSyncExternalStore } from "react";
import { audioSettings, type createAudioSettings } from "./audio-settings.js";
import type { ChatApi, PresenceUser } from "./api.js";
import type { Me } from "./identity.js";
import { loadAgain } from "./load-part.js";
import {
  createMicPipeline,
  loadMicStages,
  type MicPipeline,
} from "./mic-pipeline.js";
import { plainError } from "./plain-error.js";
import { createScreenOn } from "./screen-on.js";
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
  /** What happened while the page was away. */
  notice: string | null;
  micWarning: string | null;
  cameraWarning: string | null;
  /** Why the microphone didn't turn on. */
  micProblem: string | null;
  /** It was on in this call, or they don't want to be told that it's off. */
  micUsed: boolean;
  /** Null while the microphone is off. */
  mic: MicReport | null;
  /** The browser holds the sound back until a click. */
  silenced: boolean;
  videos: readonly VideoFeed[];
  /** A shared screen still needs a takeover prompt in sound-only mode. */
  remoteScreens: readonly Pick<VideoFeed, "id" | "userId">[];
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
  notice: null,
  micWarning: null,
  cameraWarning: null,
  micProblem: null,
  micUsed: false,
  mic: null,
  silenced: false,
  videos: [],
  remoteScreens: [],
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
const NO_PICTURES = {
  videos: [],
  remoteScreens: [],
  camera: false,
  screen: false,
};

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
    return "The browser blocks your microphone: allow it with the icon beside the web address, then unmute.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "No microphone was found: connect one, then unmute.";
  }
  if (name === "NotReadableError" || name === "AbortError") {
    return "Another app is using your microphone: close that app, then unmute.";
  }
  return "Your microphone couldn't be turned on: try unmuting again.";
}

/** What to tell someone whose camera didn't turn on. */
function cameraMessage(error: unknown): string {
  return micMessage(error)
    .replaceAll("microphone", "camera")
    .replace("then unmute", "then turn it on again")
    .replace("try unmuting again", "try again");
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
  let devices: readonly Device[] = [];
  let testing = false;
  let silencedTab: MediaStreamTrack | undefined;
  let previous: Sample[] = [];
  let micId = "";
  let constraintsChanged = false;
  let releaseSpace: (() => void) | undefined;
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
  /** Where the sound was sent; null leaves it to the phone. */
  let chosen: Route | null = null;
  /** What there was to choose from when last looked at, in an earlier call too. */
  let seen: readonly Route[] = [];
  let relay: Relay | null = null;
  let switching = false;
  /** What the browser said of the last switch that failed. */
  let routeError: string | null = null;

  const inCall = () =>
    state.phase === "connected" || state.phase === "reconnecting";

  // A dark screen stops the microphone on Android, and never on a computer.
  const keepScreenOn = createScreenOn(isHandheld);
  listeners.add(() => keepScreenOn(inCall()));

  // ── presence ────────────────────────────────────────────────────────────

  const beat = (): void => {
    const { target } = state;
    if (!target || !inCall()) return;
    if (state.phase === "connected") {
      // The device slept, and the call may not have noticed the break yet.
      if (Date.now() - alive > 10 * LONG_GAP_MS) {
        fail("The connection to the call was lost.");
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
        muted: testing || muted || deafened || !state.canTalk,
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
    if (enabled("microphone")) meter.follow(track.mediaStreamTrack);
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
      const { guard, denoise } = options.get();
      const stages = { guard, denoise };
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
  const input = () =>
    speakers.way === "microphone"
      ? (chosen?.id ?? "")
      : available(devices, "audioinput", options.get().microphone);
  const capture = () => audioCapture(options.get(), options.phone, input());
  const output = () =>
    options.phone
      ? ""
      : available(devices, "audiooutput", options.get().speaker);
  const adjust = (player: HTMLMediaElement) => {
    void playOn(player, output(), options.get().volume).catch(() => undefined);
  };
  const adjustAll = () => {
    players.forEach(adjust);
    relay?.volume(options.get().volume);
  };

  let applying: Promise<void> | null = null;
  /** Brings the microphone in line with the settings, one step at a time. */
  const bringInLine = async (): Promise<void> => {
    for (;;) {
      const live = room;
      if (!live || !inCall()) return;
      const on = enabled("microphone");
      const id = input();
      if (
        state.canTalk &&
        (constraintsChanged || (speakers.way !== "microphone" && id !== micId))
      ) {
        const update = constraintsChanged;
        constraintsChanged = false;
        try {
          if (speakers.way !== "microphone" && id !== micId) {
            micId = id;
            try {
              await live.switchActiveDevice(
                "audioinput",
                id || "default",
                !!id,
              );
            } catch (error) {
              if (room !== live) continue;
              if (!id) throw error;
              await live.switchActiveDevice("audioinput", "default", false);
              if (room !== live) continue;
              devices = devices.filter((d) => d.deviceId !== id);
              micId = "";
            }
          }
          if (room !== live) continue;
          if (update) {
            const constraints = audioCapture(options.get(), options.phone, "");
            Object.assign(live.options.audioCaptureDefaults!, constraints);
            await micTrack()?.applyConstraints(constraints);
          }
          if (room === live) {
            await treatMic();
            if (room === live) set({ micProblem: null });
          }
        } catch (error) {
          if (room === live) set({ micProblem: micMessage(error) });
        }
        continue;
      }
      if (live.localParticipant.isMicrophoneEnabled === on) {
        const has = live.localParticipant.getTrackPublication(
          "microphone" as LiveKit.Track.Source,
        );
        const ready = standsBy || holdsMic();
        if (on || !ready || has || !state.canTalk) return;
      }
      try {
        if (
          !live.localParticipant.getTrackPublication(
            "microphone" as LiveKit.Track.Source,
          )
        ) {
          // Not with `setMicrophoneEnabled`: LiveKit then tells the server of
          // a muted microphone before the browser gives one. If the browser
          // says no at once, the server keeps that, takes the next microphone
          // for it and passes on nothing, though it looks turned on here.
          const [track] = await live.localParticipant.createTracks({
            audio: capture(),
          });
          try {
            if (!on) {
              // Muted before it is sent: nobody hears a moment of it. Off, not
              // only silent: the browser's recording sign goes out.
              (track as LiveKit.LocalAudioTrack).stopOnMute = !holdsMic();
              await track.mute();
            }
            if (
              room !== live ||
              !(on ? enabled("microphone") : standsBy || holdsMic())
            ) {
              track.stop();
              continue;
            }
            await live.localParticipant.publishTrack(track);
          } catch (error) {
            track.stop();
            throw error;
          }
          if (!on) {
            if (room !== live) continue;
            keepMic();
            set({ micProblem: null });
            void seeRoutes();
            continue;
          }
        } else await live.localParticipant.setMicrophoneEnabled(on);
        // The call got a new room meanwhile: do the same there.
        if (room !== live) continue;
        keepMic();
        void treatMic();
        if (on) {
          relay?.again();
          // Now that it may be used, the browser says what there is.
          void seeRoutes();
        }
        if (on) set({ micProblem: null, micUsed: true });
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
    if (!enabled("microphone")) reset("microphone");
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
    adjust(player);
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
        relay.volume(options.get().volume);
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
    console.warn("[power-chat] switching the sound failed:", why);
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
    if (switching || !state.routes.some((r) => r.id === route.id)) return;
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

  let listing = 0;
  /** Looks at what there is to choose from, and drops a choice that is over. */
  const seeRoutes = async (): Promise<void> => {
    const live = room;
    const request = ++listing;
    const listed = await speakers.list().catch(() => null);
    if (!listed || live !== room || request !== listing) return;
    devices = listed;
    adjustAll();
    if (speakers.way !== "microphone" && input() !== micId) void applyMic();
    if (!speakers.way) return;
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
  speakers.onChange(() => {
    if (room) void seeRoutes();
  });

  // ── camera and screens ──────────────────────────────────────────────────

  /**
   * One screen at a time: whoever shares last is seen, and the one before ends
   * by itself. Of two that start at once, both sides keep the same one.
   */
  const giveWay = (live: LiveKit.Room, before: VoiceState["remoteScreens"]) => {
    if (!state.screen) {
      screenSince = null;
      return;
    }
    screenSince ??= Date.now();
    const atOnce = Date.now() - screenSince < AT_ONCE_MS;
    const taken = state.remoteScreens.some(
      (v) =>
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
    const before = state.remoteScreens;
    const remoteScreens: Pick<VideoFeed, "id" | "userId">[] = [];
    const videos: VideoFeed[] = [];
    let camera = false;
    let screen = false;
    for (const person of [
      live.localParticipant,
      ...live.remoteParticipants.values(),
    ]) {
      const mine = person === live.localParticipant;
      for (const publication of person.trackPublications.values()) {
        const id = `${person.identity}/${publication.trackSid}`;
        if (
          !mine &&
          publication.source === "screen_share" &&
          !publication.isMuted
        )
          remoteScreens.push({ id, userId: person.identity });
        const track = publication.videoTrack;
        if (
          !track ||
          publication.isMuted ||
          (!mine && options.get().receive === "sound")
        )
          continue;
        const kind = publication.source === "camera" ? "camera" : "screen";
        if (mine && kind === "camera") camera = true;
        if (mine && kind === "screen") screen = true;
        // The same picture stays the same feed, so it isn't drawn anew.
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
    set({ videos, remoteScreens, camera, screen, backCamera });
    giveWay(live, before);
  };

  /** One's own camera in the call, as the library holds it. */
  const ownCamera = (live: LiveKit.Room) =>
    live.localParticipant.getTrackPublication("camera" as LiveKit.Track.Source)
      ?.videoTrack;

  /** Goes by the camera the browser took, which may not be the one asked for. */
  const seeFacing = (live: LiveKit.Room) => {
    const taken = ownCamera(live)?.getSourceTrackSettings().facingMode;
    if (taken === "user" || taken === "environment") facing = taken;
  };

  const backgroundProblem =
    "Your camera is off: the background couldn't be shown. Choose None under Background, or turn the camera on again.";
  const cameraOptions = () => ({
    resolution: resolution(options.get().quality),
    ...(options.get().camera && !flipped
      ? { deviceId: options.get().camera }
      : { facingMode: facing }),
  });
  const RATES = {
    auto: 1_200_000,
    1080: 3_000_000,
    720: 1_200_000,
    480: 600_000,
    240: 180_000,
  };
  const encoding = () => ({
    maxBitrate: RATES[options.get().quality],
    maxFramerate: 30,
  });
  /** Smaller copies for those who show it small. Of 240 lines there is one. */
  const cameraPublish = () => ({
    videoEncoding: encoding(),
    simulcast: options.get().quality !== "240",
  });
  const cameraSources = new WeakMap<LiveKit.LocalTrack, MediaStreamTrack>();
  const applyBackground = async (
    track: LiveKit.LocalVideoTrack,
    broken: () => void,
  ) => {
    const choice = options.get().background;
    const had = track.getProcessor() as BackgroundProcessor | undefined;
    if (choice === "none") {
      if (had) await track.stopProcessor();
      cameraSources.delete(track);
      return;
    }
    if (!backgroundsWork()) throw new Error(backgroundProblem);
    if (had) {
      await had.use(choice);
      if (!had.works() || !had.processedTrack)
        throw new Error(backgroundProblem);
      return;
    }
    const effect = createBackground(choice, () => {
      if (track.getProcessor() === effect) broken();
    });
    // LiveKit otherwise substitutes the raw track when restart returns no output.
    const init = effect.init.bind(effect);
    effect.init = async (args) => {
      cameraSources.set(track, args.track);
      await init(args);
      if (
        !effect.works() ||
        !effect.processedTrack ||
        effect.processedTrack === args.track
      ) {
        await effect.destroy();
        throw new Error(backgroundProblem);
      }
    };
    const restart = effect.restart.bind(effect);
    effect.restart = async (args) => {
      try {
        cameraSources.set(track, args.track);
        await restart(args);
        if (
          !effect.works() ||
          !effect.processedTrack ||
          effect.processedTrack === args.track
        )
          throw new Error(backgroundProblem);
      } catch (error) {
        broken();
        throw error;
      }
    };
    await track.setProcessor(effect);
    if (!effect.works() || !effect.processedTrack)
      throw new Error(backgroundProblem);
  };

  let flipped = false;
  let changing: Promise<void> | undefined;
  const queueCamera = (live: LiveKit.Room, work: () => Promise<void>) => {
    const run = () => (room === live ? work() : Promise.resolve());
    const next = changing ? changing.then(run, run) : run();
    const done = next.finally(() => {
      if (changing === done) changing = undefined;
    });
    changing = done;
    return done;
  };
  const brokenCamera = (live: LiveKit.Room, track: LiveKit.LocalVideoTrack) => {
    if (room !== live || ownCamera(live) !== track) return;
    track.stop();
    wantsCamera = false;
    set({ videoProblem: backgroundProblem, cameraWarning: backgroundProblem });
    void setCamera(false, true);
  };
  const setCamera = (on: boolean, restoring = false): Promise<void> => {
    const live = room;
    if (on && (!live || state.phase !== "connected" || !state.canTalk))
      return Promise.resolve();
    wantsCamera = on;
    if (!on && !restoring) reset("camera");
    if (!restoring) set({ videoProblem: null, cameraWarning: null });
    if (!live) return Promise.resolve();
    return queueCamera(live, async () => {
      const person = live.localParticipant;
      let track: LiveKit.LocalVideoTrack | undefined;
      const wanted = () => room === live && wantsCamera && state.canTalk;
      try {
        if (!on) {
          const current = ownCamera(live);
          // Muting alone keeps the old processor and constraints for unmute.
          if (current) {
            current.stop();
            await person.unpublishTrack(current, true);
          }
        } else if (wanted() && !state.camera) {
          const [created] = await person.createTracks({
            video: cameraOptions(),
          });
          const camera = created as LiveKit.LocalVideoTrack;
          track = camera;
          let failed = false;
          // The choice can change while the browser is asking for permission.
          while (wanted()) {
            const choice = options.get().background;
            if (choice !== "none" || camera.getProcessor()) {
              await applyBackground(camera, () => {
                failed = true;
                brokenCamera(live, camera);
              });
            }
            if (failed) throw new Error(backgroundProblem);
            if (choice === options.get().background) break;
          }
          if (!wanted()) {
            camera.stop();
            return;
          }
          await person.publishTrack(camera, cameraPublish());
          if (!wanted() || failed) {
            camera.stop();
            await person.unpublishTrack(camera, true);
            if (failed) throw new Error(backgroundProblem);
          } else seeFacing(live);
        }
      } catch (error) {
        track?.stop();
        if (room !== live) return;
        wantsCamera = false;
        const problem =
          track && options.get().background !== "none"
            ? backgroundProblem
            : cameraMessage(error);
        set({ videoProblem: problem, cameraWarning: problem });
      }
      if (room === live) lookAround();
    });
  };

  const updateCamera = (source: boolean, effect: boolean, size: boolean) => {
    const live = room;
    if (!live || !wantsCamera) return;
    void queueCamera(live, async () => {
      const track = ownCamera(live);
      if (!track || !wantsCamera) return;
      try {
        if (effect) {
          const pause =
            options.get().background !== "none" && !track.getProcessor();
          if (pause) await track.pauseUpstream();
          if (room !== live || !wantsCamera) return;
          await applyBackground(track, () => brokenCamera(live, track));
          if (pause && room === live && wantsCamera)
            await track.resumeUpstream();
        }
        if ((source || size) && room === live) {
          const person = live.localParticipant;
          // The smaller copies are cut for the size it was published with.
          if (size) await person.unpublishTrack(track, false);
          await track.restartTrack(cameraOptions());
          if (room !== live || (size && !wantsCamera)) {
            track.stop();
            return;
          }
          if (size) {
            const treated = track.getProcessor() as
              | BackgroundProcessor
              | undefined;
            if (options.get().background !== "none" && !treated?.works())
              throw new Error(backgroundProblem);
            await person.publishTrack(track, cameraPublish());
          }
          seeFacing(live);
          playAgain(track);
          lookAround();
        }
      } catch (error) {
        // Between two publications it isn't the call's camera: ended here,
        // also when the call is over.
        if (room !== live || ownCamera(live) !== track) track.stop();
        if (room !== live) return;
        if (effect || options.get().background !== "none") {
          if (ownCamera(live) === track) return brokenCamera(live, track);
          wantsCamera = false;
          set({ videoProblem: backgroundProblem });
        } else {
          set({
            videoProblem: cameraMessage(error),
            cameraWarning: cameraMessage(error),
          });
        }
        void setCamera(false, true);
      }
    });
  };

  const preview = (
    element: HTMLVideoElement,
    show: (back: boolean, error?: string) => void,
  ) => {
    let closed = false;
    let track: LiveKit.LocalVideoTrack | undefined;
    const stop = () => {
      track?.detach(element);
      track?.stop();
    };
    const fail = (message: string) => {
      stop();
      if (!closed) show(false, message);
    };
    void (async () => {
      try {
        const kit = await load();
        if (closed) return;
        track = await kit.createLocalVideoTrack(cameraOptions());
        if (closed) return stop();
        if (options.get().background !== "none")
          await applyBackground(track, () => fail(backgroundProblem));
        if (closed) return stop();
        track.attach(element);
        show(track.getSourceTrackSettings().facingMode === "environment");
      } catch (error) {
        fail(track ? backgroundProblem : cameraMessage(error));
      }
    })();
    return () => {
      closed = true;
      stop();
    };
  };

  // The browser may pause one's own picture when the first camera stops.
  const playAgain = (track: LiveKit.LocalVideoTrack) => {
    for (const element of track.attachedElements) {
      void element.play().catch(() => undefined);
    }
  };

  /** Swaps a phone's front camera for the one on its back, or back again. */
  const flipCamera = async (): Promise<void> => {
    const live = room;
    const track = live && ownCamera(live);
    if (!track || !state.camera || flipping) return;
    flipping = true;
    set({ videoProblem: null });
    const before = facing;
    const size = resolution(options.get().quality);
    const take = async (facingMode: typeof facing) => {
      await track.restartTrack({ facingMode, resolution: size });
      if (room !== live) return;
      flipped = true;
      facing = facingMode;
      seeFacing(live);
      playAgain(track);
    };
    let videoProblem: string | null = null;
    try {
      await take(before === "user" ? "environment" : "user");
      if (facing === before) videoProblem = "No other camera was found.";
    } catch {
      // The library let go of the first camera to try the other one.
      videoProblem = "The other camera couldn't be turned on.";
      if (!wantsCamera || room !== live) return;
      await take(before).catch(async (error: unknown) => {
        videoProblem = cameraMessage(error);
        if (room === live) {
          set({ cameraWarning: videoProblem });
          wantsCamera = false;
          track.stop();
          await live.localParticipant
            .unpublishTrack(track, true)
            .catch(() => undefined);
        }
      });
    } finally {
      if (room === live) flipping = false;
    }
    if (room !== live) {
      // Out of the call while the browser was still asking.
      track.stop();
      return;
    }
    lookAround();
    set({ videoProblem });
  };

  const screenRate = () => (options.get().smooth ? 30 : 15);
  /** The room for which the browser's picker is open. */
  let picking: LiveKit.Room | null = null;
  const shareScreen = async (live: LiveKit.Room): Promise<void> => {
    const { target } = state;
    const person = live.localParticipant;
    // Not with `setScreenShareEnabled`: when the call ended while they chose,
    // LiveKit holds on to the screen for a while.
    const tracks = await person.createScreenTracks({
      // A tab's sound comes along. The computer's doesn't: the others would
      // hear themselves.
      audio: true,
      systemAudio: "exclude",
      selfBrowserSurface: "exclude",
      surfaceSwitching: "include",
      contentHint: options.get().smooth ? "motion" : "detail",
      resolution: { width: 1920, height: 1080, frameRate: screenRate() },
    });
    const stop = () => tracks.forEach((track) => track.stop());
    if (room !== live) {
      stop();
      if (inCall() && state.target === target)
        set({
          videoProblem:
            "The connection dropped, so your screen isn't shared. Share it again.",
        });
      return;
    }
    const screenShareEncoding = {
      maxBitrate: 2_500_000,
      maxFramerate: screenRate(),
    };
    try {
      await Promise.all(
        tracks.map((track) =>
          person.publishTrack(track, { screenShareEncoding }),
        ),
      );
    } catch (error) {
      stop();
      throw error;
    }
  };
  const setScreen = async (on: boolean): Promise<void> => {
    const live = room;
    if (!live) return;
    // It ends in a break of the signal too: they want it off now.
    if (on && (state.phase !== "connected" || !state.canTalk)) return;
    if (on && (picking === live || state.screen)) return;
    set({ videoProblem: null });
    try {
      if (on) {
        picking = live;
        await shareScreen(live);
      } else await live.localParticipant.setScreenShareEnabled(false);
    } catch (error) {
      if (room === live) set({ videoProblem: screenMessage(error) });
    } finally {
      if (on && picking === live) picking = null;
    }
    if (room === live) lookAround();
  };

  let quality: typeof LiveKit.VideoQuality;
  const receive = (publication: LiveKit.RemoteTrackPublication) => {
    const video = publication.kind === "video";
    const mode = options.get().receive;
    const wanted = !video || mode !== "sound";
    if (publication.isDesired !== wanted) publication.setSubscribed(wanted);
    if (video && wanted) {
      // LiveKit counts a picture as seen, and has it sent, until an element
      // let go of it. One on another page of the call never had an element.
      const { track } = publication;
      if (track?.attachedElements.length === 0) track.detach(track.attach());
      publication.setVideoQuality(
        mode === "small" ? quality.LOW : quality.HIGH,
      );
    }
  };
  const receiveAll = () => {
    for (const person of room?.remoteParticipants.values() ?? []) {
      for (const pub of person.trackPublications.values()) receive(pub);
    }
    lookAround();
  };

  const screenQuality = async (live: LiveKit.Room) => {
    const track = live.localParticipant.getTrackPublication(
      "screen_share" as LiveKit.Track.Source,
    )?.videoTrack;
    if (!track) return;
    const rate = screenRate();
    const source = track.mediaStreamTrack;
    source.contentHint = options.get().smooth ? "motion" : "detail";
    await source.applyConstraints({
      ...source.getConstraints(),
      frameRate: rate,
    });
    const sender = track.sender;
    if (!sender || room !== live) return;
    const params = sender.getParameters();
    for (const layer of params.encodings) layer.maxFramerate = rate;
    await sender.setParameters(params);
  };
  let screenChange = Promise.resolve();
  let before = options.get();
  options.subscribe(() => {
    const old = before;
    const next = options.get();
    before = next;
    if (!next.space) releaseSpace?.();
    if (old.camera !== next.camera) {
      flipped = false;
      facing = "user";
    }
    const live = room;
    if (old.volume !== next.volume || old.speaker !== next.speaker) adjustAll();
    if (!live) return;
    if (
      old.echo !== next.echo ||
      old.gain !== next.gain ||
      old.noise !== next.noise
    )
      constraintsChanged = true;
    if (constraintsChanged || old.microphone !== next.microphone)
      void applyMic();
    else if (old.guard !== next.guard || old.denoise !== next.denoise)
      void treatMic();
    if (old.receive !== next.receive) receiveAll();
    if (old.smooth !== next.smooth && state.screen)
      screenChange = screenChange
        .then(() => (room === live ? screenQuality(live) : undefined))
        .catch(() => {
          if (room === live)
            set({ videoProblem: "The screen speed couldn't be changed." });
        });
    const source = old.camera !== next.camera;
    const size = old.quality !== next.quality;
    const effect = old.background !== next.background;
    if (effect && state.videoProblem === backgroundProblem)
      set({ videoProblem: null, cameraWarning: null });
    if (source || effect || size) updateCamera(source, effect, size);
  });

  // ── outgoing sound and picture ──────────────────────────────────────────

  const meter = callMeter();
  const watches: Record<Medium, Watch> = { microphone: {}, camera: {} };
  const enabled = (kind: Medium) =>
    state.canTalk &&
    (kind === "camera"
      ? wantsCamera
      : !testing && !settings.get().muted && !settings.get().deafened);
  const warning = (kind: Medium, failed: boolean) => {
    const key = kind === "camera" ? "cameraWarning" : "micWarning";
    const device = options.phone ? "phone" : "computer";
    const text =
      kind === "camera"
        ? `Nobody can see you: your ${device} gives no picture. Check that no other app uses the camera.`
        : `Nobody can hear you: your ${device} gives no sound. Check that no other app uses the microphone.`;
    const value = failed ? text : null;
    if (state[key] !== value) set({ [key]: value });
  };
  const reset = (kind: Medium) => {
    watches[kind] = {};
    warning(kind, false);
    if (kind === "microphone") meter.follow();
  };
  let retryWatch: ((kind: Medium) => void) | undefined;
  let stopWatching: (() => void) | undefined;
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  const notice = (text: string) => {
    clearTimeout(noticeTimer);
    set({ notice: text });
    noticeTimer = setTimeout(() => set({ notice: null }), 8000);
  };
  const watchRoom = (live: LiveKit.Room, reconnect: () => void) => {
    const page = globalThis.document;
    let grace: ReturnType<typeof setTimeout> | undefined;
    const active = (kind: Medium) =>
      room === live && state.phase === "connected" && enabled(kind);
    const observe = (kind: Medium) => {
      const audio = kind === "microphone";
      const current = () => (audio ? micTrack() : ownCamera(live));
      let source: MediaStreamTrack | undefined;
      let busy = false;
      let pending = false;
      const bind = (next?: MediaStreamTrack) => {
        if (next === source) return;
        for (const event of ["mute", "unmute", "ended"]) {
          source?.removeEventListener?.(event, changed);
          next?.addEventListener?.(event, changed);
        }
        source = next;
      };
      const valid = () => active(kind) && !page?.hidden;
      type Local = LiveKit.LocalAudioTrack | LiveKit.LocalVideoTrack;
      const restart = async (track: Local) => {
        const deviceId = track.getSourceTrackSettings().deviceId;
        const size = { resolution: resolution(options.get().quality) };
        try {
          if (audio)
            await track.restartTrack(
              audioCapture(options.get(), options.phone, deviceId || input()),
            );
          else
            await track.restartTrack(
              deviceId
                ? { ...size, deviceId: { exact: deviceId } }
                : cameraOptions(),
            );
        } catch {
          if (!valid() || track !== current()) return;
          await track.restartTrack(
            audio ? audioCapture(options.get(), options.phone, "") : size,
          );
        }
        if (room !== live || current() !== track) {
          track.stop();
          return;
        }
        if (!enabled(kind)) {
          if (!audio || !holdsMic()) track.stop();
          else await applyMic();
          return;
        }
        if (track.isMuted && valid()) await track.unmute();
        if (audio) reportMic();
        else if (active(kind)) {
          seeFacing(live);
          const camera = ownCamera(live);
          if (camera) playAgain(camera);
        }
      };
      const publishAgain = async (track: Local) => {
        const person = live.localParticipant;
        await person.unpublishTrack(track, false);
        try {
          if (
            !valid() ||
            current() ||
            (!audio &&
              options.get().background !== "none" &&
              !track.getProcessor()?.processedTrack)
          ) {
            track.stop();
            return;
          }
          await person.publishTrack(track, audio ? {} : cameraPublish());
          if (!active(kind)) {
            track.stop();
            await person.unpublishTrack(track, true);
          }
        } catch (error) {
          track.stop();
          throw error;
        }
      };
      const inspect = async () => {
        if (room !== live || state.phase !== "connected") return;
        if (busy) {
          pending = true;
          return;
        }
        if (!enabled(kind)) {
          bind();
          watches[kind] = {};
          return;
        }
        if (audio ? applying || switching : changing) return;
        const track = current();
        const pipeline = audio ? pipelineOf(micTrack()) : undefined;
        const output = track?.mediaStreamTrack;
        bind(
          pipeline?.input?.() ?? (track && cameraSources.get(track)) ?? output,
        );
        if (audio) meter.follow(output);
        const before = watches[kind];
        const hidden = !!page?.hidden;
        const now = Date.now();
        const raw = pipeline?.read?.();
        const level = audio ? meter.read() : undefined;
        const stopped =
          !track || track.isMuted || source?.readyState === "ended";
        const held = !stopped && !!source?.muted;
        busy = true;
        try {
          const report = await track
            ?.getRTCStatsReport?.()
            .catch(() => undefined);
          if (
            !active(kind) ||
            current() !== track ||
            watches[kind] !== before ||
            !!page?.hidden !== hidden
          )
            return;
          const rows = report ? Array.from(report.values()) : [];
          const stats = outgoing(
            kind,
            rows,
            track?.sender?.getParameters?.().encodings ?? [],
          );
          const result = check(before, {
            ...stats,
            now,
            hidden,
            // LiveKit pauses what the system holds back, and goes on by itself.
            stopped:
              stopped || (!held && !stats.idle && !!track?.isUpstreamPaused),
            held,
            raw: raw
              ? (raw.peak ?? (before.quiet !== undefined ? 0 : undefined))
              : level,
            silentPipeline:
              level === 0 &&
              !!raw &&
              (raw.speech >= 0.25 || raw.peak === undefined),
          });
          const { watch, action, missed } = result;
          watches[kind] = watch;
          if (missed && options.phone) {
            const both =
              state.notice?.startsWith("While") && !state.notice.includes(kind);
            notice(
              `While you were in another app, your phone kept the ${both ? "microphone and camera" : kind} off.`,
            );
          }
          warning(kind, !!watch.failed);
          if (
            !valid() ||
            !action ||
            action === "warn" ||
            watches[kind] !== watch
          )
            return;
          if (action === "connect") return reconnect();
          if (!track) {
            if (audio) await applyMic();
            else await setCamera(true, true);
            return;
          }
          if (action === "plain") {
            if (pipeline && pipeline === pipelineOf(micTrack())) {
              await track.stopProcessor();
              reportMic();
            }
            return;
          }
          if (action === "restart") await restart(track);
          else await publishAgain(track);
        } catch (error) {
          // A failed attempt still counts. The next reading decides what
          // follows, but nobody is asked for permission again and again.
          if ((error as Error | undefined)?.name === "NotAllowedError") {
            watches[kind] = { tries: Infinity, step: Infinity, failed: true };
            warning(kind, true);
          }
        } finally {
          busy = false;
          if (pending || hidden !== !!page?.hidden) {
            pending = false;
            changed();
          }
        }
      };
      const changed = () => void inspect();
      /** Somebody tapped "Try again": at once, not after another look. */
      const retry = async () => {
        const track = current();
        if (!track || busy || !valid()) return changed();
        busy = true;
        watches[kind] = { step: 1, wait: Date.now() + 4000 };
        await restart(track).catch(() => undefined);
        busy = false;
        changed();
      };
      return { changed, retry, close: () => bind() };
    };
    const mic = observe("microphone");
    const camera = observe("camera");
    retryWatch = (kind) => void (kind === "camera" ? camera : mic).retry();
    const tick = () => {
      if (state.phase === "connected" && Date.now() - alive > LONG_GAP_MS)
        beat();
      mic.changed();
      camera.changed();
    };
    const visibility = () => {
      clearTimeout(grace);
      if (!page.hidden) {
        meter.resume();
        grace = setTimeout(tick, 1500);
      }
      tick();
    };
    page?.addEventListener?.("visibilitychange", visibility);
    const interval = setInterval(tick, 2000);
    stopWatching = () => {
      retryWatch = undefined;
      clearInterval(interval);
      clearTimeout(grace);
      page?.removeEventListener?.("visibilitychange", visibility);
      mic.close();
      camera.close();
      meter.follow();
    };
  };

  // ── the call ────────────────────────────────────────────────────────────

  /** Drops the connection without a word to anyone. */
  const drop = () => {
    stopWatching?.();
    stopWatching = undefined;
    const old = room;
    room = null;
    previous = [];
    changing = undefined;
    flipping = false;
    releaseSpace?.();
    for (const player of players) player.remove();
    players.clear();
    others.clear();
    relay?.hear([]);
    void old?.disconnect().catch(() => undefined);
  };

  const fail = (problem: string, elsewhere = false): void => {
    call += 1;
    clearTimeout(noticeTimer);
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
    notice("You were away for a while, so your microphone and camera are off.");
    settings.set({ muted: true });
    if (state.camera || wantsCamera) void setCamera(false);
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
            throw new Refused(
              plainError(error, "connect you to the call"),
              code,
            );
          }),
        load(),
      ]);
      if (!current()) return;
      const { DisconnectReason, Room, RoomEvent } = livekit;
      if (options.get().microphone || options.get().speaker) {
        const listed = await speakers.list().catch(() => []);
        if (!current()) return;
        devices = listed;
      }
      micId = input();
      constraintsChanged = false;
      quality = livekit.VideoQuality;
      const next = new Room({
        // `close` does it, for good: a page that comes back is in no call.
        disconnectOnPageLeave: false,
        audioCaptureDefaults: capture(),
        // Muted means off: the browser's recording sign goes out too.
        publishDefaults: {
          stopMicTrackOnMute: true,
          videoEncoding: encoding(),
          screenShareEncoding: {
            maxBitrate: 2_500_000,
            maxFramerate: screenRate(),
          },
        },
        videoCaptureDefaults: {
          resolution: resolution(options.get().quality),
        },
        // Nobody sends or gets a picture larger than it is shown, or one
        // that isn't on the page.
        adaptiveStream: true,
        dynacast: true,
      });
      const here = () => current() && room === next;
      let opened = false;
      next
        .on(RoomEvent.TrackPublished, (pub) => {
          if (!here()) return;
          receive(pub);
          if (pub.source === "screen_share") lookAround();
        })
        .on(RoomEvent.TrackSubscribed, (track, publication) => {
          if (!here()) return;
          if (publication) receive(publication);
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
          if (!state.canTalk) {
            releaseSpace?.();
            if (wantsCamera) void setCamera(false);
          }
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
            void again("The connection to the call was lost.");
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
            void again("The connection to the call was lost.");
          }
        });
      room = next;
      const turn = back ? tries - 1 : joins;
      await next.connect(pass.url, pass.token, {
        ...(options.get().receive === "sound" && { autoSubscribe: false }),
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
      watchRoom(next, () => void again("The connection to the call was lost."));
      if (!back) sound("join");
      if (relay && chosen) void relay.wake(chosen).catch(playAsUsual);
      else if (chosen && speakers.way === "output")
        void routeSound().catch(playAsUsual);
      void seeRoutes();
      applySettings();
      receiveAll();
      if (!pass.canTalk) wantsCamera = false;
      if (wantsCamera) void setCamera(true, true);
    } catch (error) {
      if (!current()) return;
      const refused = error instanceof Refused ? error : null;
      // Ours are written for people; the library's aren't.
      const { text, meanwhile, answers } = joinProblem(
        error,
        globalThis.navigator?.onLine !== false,
      );
      if (!refused) console.error("Couldn't join the call:", error);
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
    async connection(first = false) {
      const live = room;
      if (!live || state.phase !== "connected")
        return "Join a call to check your connection.";
      const read = async (track?: LiveKit.LocalTrack) => {
        if (!track || track.isMuted || track.isUpstreamPaused) return [];
        const report = await track.getRTCStatsReport().catch(() => undefined);
        return report ? Array.from(report.values()) : [];
      };
      const [incoming] = others.keys();
      const [audio, video, coming] = await Promise.all([
        read(micTrack()),
        read(ownCamera(live)),
        incoming?.getRTCStatsReport?.().catch(() => undefined),
      ]);
      if (room !== live) return "";
      const result = connection(
        audio,
        video,
        first ? [] : previous,
        coming ? Array.from(coming.values()) : [],
      );
      previous = [...audio, ...video];
      return result;
    },
    testOutput: () =>
      speakers.way === "output" ? (chosen?.id ?? "") : output(),
    routeWay: speakers.way,
    refreshDevices: seeRoutes,
    async testMic(on: boolean) {
      testing = on;
      if (on) reset("microphone");
      // A shared browser tab can carry the playback even with the mic off.
      const tab = room?.localParticipant.getTrackPublication(
        "screen_share_audio" as LiveKit.Track.Source,
      )?.audioTrack?.mediaStreamTrack;
      if (on && tab?.enabled) {
        silencedTab = tab;
        tab.enabled = false;
      } else if (!on) {
        if (tab && silencedTab === tab) tab.enabled = true;
        silencedTab = undefined;
      }
      beat();
      await applyMic();
      if (on && room?.localParticipant.isMicrophoneEnabled)
        throw new Error("Still sending");
    },
    talkWhileHeld(e: KeyboardEvent) {
      // The held key repeats, and each time the browser would scroll.
      if (releaseSpace && e.code === "Space") return e.preventDefault();
      const { muted, deafened } = settings.get();
      if (
        !options.get().space ||
        testing ||
        !muted ||
        deafened ||
        state.phase !== "connected" ||
        !state.canTalk ||
        !talkKey(e)
      )
        return;
      e.preventDefault();
      const up = (key: KeyboardEvent) => {
        if (key.code === "Space") release();
      };
      const release = () => {
        window.removeEventListener("keyup", up, true);
        window.removeEventListener("blur", release);
        window.removeEventListener("focusin", release);
        releaseSpace = undefined;
        settings.set({ muted: true });
      };
      releaseSpace = release;
      window.addEventListener("keyup", up, true);
      window.addEventListener("blur", release);
      window.addEventListener("focusin", release);
      settings.set({ muted: false });
    },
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
      releaseSpace?.();
      facing = "user";
      flipped = false;
      standsBy = false;
      clearTimeout(noticeTimer);
      reset("microphone");
      reset("camera");
      set({ ...IDLE, phase: "connecting", target });
      if (options.get().joinMic) settings.set({ muted: false });
      wantsCamera = options.get().joinCamera;
      return connect(target, 0);
    },
    leave(): void {
      const { target } = state;
      const was = inCall();
      call += 1;
      clearTimeout(noticeTimer);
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
    hideMicHint: () => set({ micUsed: true }),
    retry(kind: Medium) {
      if (
        !state.canTalk ||
        state.phase !== "connected" ||
        globalThis.document?.hidden
      )
        return;
      reset(kind);
      if (kind === "camera" && !wantsCamera) void setCamera(true);
      else if (
        kind === "microphone" &&
        (state.micProblem || !enabled("microphone"))
      )
        settings.set({ muted: false, deafened: false });
      else retryWatch?.(kind);
    },
    setCamera: (on: boolean) => setCamera(on),
    preview,
    backgroundProblem,
    flipCamera: () =>
      room && !flipping ? queueCamera(room, flipCamera) : Promise.resolve(),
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
      clearTimeout(noticeTimer);
      clearInterval(timer);
      drop();
      relay?.rest();
      set(IDLE);
    },
  };
}

const loadLiveKit = () => import("livekit-client");
export const voice = createVoice({
  load: () => loadAgain(loadLiveKit),
  settings: audioSettings,
  sound: playRoomSound,
  windowId: crypto.randomUUID(),
  options: voiceOptions,
  pipeline: createMicPipeline,
  loadStages: loadMicStages,
  speakers: speakersHere(voiceOptions.phone),
});
if (typeof window !== "undefined") {
  window.addEventListener("keydown", voice.talkWhileHeld);
  window.addEventListener("pagehide", () => voice.close());
}

export function useVoice(): VoiceState {
  return useSyncExternalStore(voice.subscribe, voice.get);
}
