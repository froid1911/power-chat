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
import { playRoomSound } from "./use-sound.js";
import { voiceOptions, type createVoiceOptions } from "./voice-options.js";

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
};

const IDLE: VoiceState = {
  phase: "idle",
  target: null,
  problem: null,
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
export function cameraMessage(error: unknown): string {
  return micMessage(error)
    .replaceAll("microphone", "camera")
    .replace("then unmute", "then turn it on again")
    .replace("Try unmuting again", "Try again");
}

/** Why a screen isn't shared; null for someone who changed their mind. */
export function screenMessage(error: unknown): string | null {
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
  const others = new Map<unknown, MediaStreamTrack>();
  /** The camera comes back by itself after a short break in the call. */
  let wantsCamera = false;
  /** Which of a phone's cameras it is: the front one, or the one on the back. */
  let facing: "user" | "environment" = "user";
  let flipping = false;
  /** The microphone is there, muted, for a recording to start with. */
  let standsBy = false;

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
        if (on || !standsBy || has || !state.canTalk) return;
      }
      try {
        if (!on && !live.localParticipant.isMicrophoneEnabled) {
          // Muted before it is sent: nobody hears a moment of it.
          const [track] = await live.localParticipant.createTracks({
            audio: true,
          });
          try {
            // Off, not only silent: the browser's recording sign goes out.
            (track as LiveKit.LocalAudioTrack).stopOnMute = true;
            await track.mute();
            if (room !== live || !standsBy) {
              track.stop();
              continue;
            }
            await live.localParticipant.publishTrack(track);
          } catch (error) {
            track.stop();
            throw error;
          }
          set({ micProblem: null });
          continue;
        }
        await live.localParticipant.setMicrophoneEnabled(on);
        // The call got a new room meanwhile: do the same there.
        if (room !== live) continue;
        void treatMic();
        if (on) set({ micProblem: null });
        if (live.localParticipant.isMicrophoneEnabled !== on) return;
      } catch (error) {
        if (room !== live) continue;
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
    listenToOthers();
    void applyMic();
    beat();
  };
  settings.subscribe(applySettings);

  // ── camera and screens ──────────────────────────────────────────────────

  /** Looks again at who shows what. */
  const lookAround = () => {
    const live = room;
    if (!live) return;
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
    void old?.disconnect().catch(() => undefined);
  };

  const fail = (problem: string, elsewhere = false): void => {
    call += 1;
    wantsCamera = false;
    const { target } = state;
    const was = inCall();
    clearInterval(timer);
    drop();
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

  /** Into the room, or back into it: `tries` counts the ways back so far. */
  const connect = async (target: CallTarget, tries: number): Promise<void> => {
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
            back,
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
      next
        .on(RoomEvent.TrackSubscribed, (track) => {
          if (!here()) return;
          if (track.kind !== "audio") {
            lookAround();
            return;
          }
          const player = track.attach();
          player.muted = settings.get().deafened;
          player.style.display = "none";
          document.body.append(player);
          players.add(player);
          others.set(track, track.mediaStreamTrack);
          listenToOthers();
        })
        .on(RoomEvent.TrackUnsubscribed, (track) => {
          if (others.delete(track)) listenToOthers();
          for (const player of track.detach()) {
            // A picture's element belongs to the page.
            if (!players.delete(player)) continue;
            player.remove();
          }
          if (here()) lookAround();
        })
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
          applySettings();
        })
        .on(RoomEvent.AudioPlaybackStatusChanged, () => {
          if (here()) set({ silenced: !next.canPlaybackAudio });
        })
        .on(RoomEvent.SignalReconnecting, () => {
          if (here()) set({ phase: "reconnecting" });
        })
        .on(RoomEvent.Reconnecting, () => {
          // It would use the old pass. Ask Switchboard instead, which knows
          // whether the call went on elsewhere.
          if (here())
            void again("The connection to the voice server was lost.");
        })
        .on(RoomEvent.Reconnected, () => {
          if (!here()) return;
          muteAfterGap();
          set({ phase: "connected" });
          applySettings();
        })
        .on(RoomEvent.Disconnected, (reason) => {
          if (!here()) return;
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
      await next.connect(pass.url, pass.token);
      if (!here()) {
        void next.disconnect().catch(() => undefined);
        return;
      }
      set({
        phase: "connected",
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
      applySettings();
      lookAround();
      if (wantsCamera) void setCamera(true, true);
    } catch (error) {
      if (!current()) return;
      const refused = error instanceof Refused ? error : null;
      // Ours are written for people; the library's aren't.
      const problem =
        refused?.message ??
        "The voice server can't be reached. Try again in a moment.";
      if (back && refused?.passing !== false) await again(problem);
      else fail(problem, refused?.code === "VOICE_ELSEWHERE");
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
});
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => voice.close());
}

export function useVoice(): VoiceState {
  return useSyncExternalStore(voice.subscribe, voice.get);
}
