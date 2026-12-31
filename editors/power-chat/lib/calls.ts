/**
 * Calls in direct conversations and groups, as this page sees them: what
 * rings here, taking it or not, and hanging up once it is over. Whom a call
 * rings for and who answered is the server's to say, and comes with the list
 * of conversations; the sound is the page's voice call, see voice.ts.
 *
 * It belongs to the page, not to a component, since a call also rings while
 * Connect shows another app.
 */
import { setSelectedDrive } from "@powerhousedao/reactor-browser";
import { useSyncExternalStore } from "react";
import type { ChatApi, TalkCall } from "./api.js";
import { type AudioSettings, audioSettings } from "./audio-settings.js";
import { callChannelOf, callTag } from "./call-note.js";
import { type CallReach, reachMemory, ringsAt } from "./call-reach.js";
import type { Me } from "./identity.js";
import { takeDown } from "./notices.js";
import type { Pictures } from "./pictures.js";
import { plainError } from "./plain-error.js";
import { pushDevice } from "./push-browser.js";
import { type TalkSource, talkStore } from "./talks.js";
import { playUntil, ring } from "./use-sound.js";
import { type CallTarget, type VoiceState, voice } from "./voice.js";

type CallApi = TalkSource &
  Pick<
    ChatApi,
    | "features"
    | "joinVoice"
    | "heartbeat"
    | "leave"
    | "ring"
    | "answerCall"
    | "call"
  >;
/** Who is looking, and where their chat is. */
export type CallPlace = {
  api: CallApi;
  me: Me;
  driveId: string | null;
  /** The chat is on the page, and opens conversations itself. */
  open: boolean;
  /** Null where nobody has a Renown profile. */
  pictures: Pictures | null;
};
export type Incoming = {
  call: TalkCall;
  place: CallPlace;
  /** Why it couldn't be taken. */
  problem: string | null;
};
export type CallsState = {
  incoming: readonly Incoming[];
  /** A conversation the chat should open next. */
  wanted: string | null;
};
/** A conversation to call, and what it is called. */
export type CallTo = { id: string; title: string };

type Deps = {
  store: Pick<typeof talkStore, "watch" | "calls" | "refreshCalls">;
  voice: Pick<
    typeof voice,
    "windowId" | "get" | "subscribe" | "join" | "leave" | "setCamera"
  >;
  audio: Pick<typeof audioSettings, "get" | "set">;
  /** Each plays until the returned call. */
  ring: () => () => void;
  tone: () => () => void;
  /** Where this browser's notifications go. */
  endpoint: (api: CallApi) => Promise<string | null>;
  /** Takes the notification of a call off this device. */
  unnotify: (conversationId: string) => void;
  openDrive: (driveId: string) => void;
  /** Keeps whom a call of this page reached, for the line it leaves. */
  remember: (callId: string, reach: readonly CallReach[]) => void;
  /** Tells when the page is looked at again, until the returned call. */
  seen: (listener: () => void) => () => void;
};

/** Whether the page's voice call is the one in this conversation. */
export const isIn = (state: VoiceState, conversationId: string): boolean =>
  state.phase !== "idle" &&
  state.target?.channelId === callChannelOf(conversationId);

/** Keeps something going while it is wanted, and starts it once. */
function during(start: () => () => void) {
  let stop: (() => void) | null = null;
  return (wanted: boolean): void => {
    if (wanted) stop ??= start();
    else {
      stop?.();
      stop = null;
    }
  };
}

export function createCalls(deps: Deps) {
  const { store, voice, audio } = deps;
  let state: CallsState = { incoming: [], wanted: null };
  const listeners = new Set<() => void>();
  const set = (change: Partial<CallsState>) => {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  };

  const places = new Set<CallPlace>();
  /** Taken or declined here; the server may not have said so yet. */
  const settled = new Set<string>();
  const problems = new Map<string, string>();
  /** The call this page is in. */
  let mine: {
    id: string;
    place: CallPlace;
    /** The server knew of it, so that it can be over. */
    known: boolean;
    /** The microphone as it was, for afterwards. */
    before: AudioSettings;
  } | null = null;
  const ringing = during(deps.ring);
  const calling = during(deps.tone);

  /** Where a closing window says so. Asked before it is needed. */
  const leavePaths = new Map<string, string | null>();
  const askLeavePath = async ({ api }: CallPlace) => {
    try {
      leavePaths.set(api.graphqlBase, (await api.features()).leavePath);
    } catch {
      // No answer isn't "none": the next call asks again.
    }
    return leavePaths.get(api.graphqlBase) ?? null;
  };

  const callIn = (place: CallPlace, id: string) =>
    store.calls(place.api)?.find((c) => c.conversationId === id);

  /** What rings, each once, though several parts of the page listen. */
  const incomingNow = (): Incoming[] => {
    const now = voice.get();
    const found = new Map<string, Incoming>();
    for (const place of places) {
      for (const call of store.calls(place.api) ?? []) {
        if (!call.ringing.includes(place.me.id)) {
          // The server knows. If it rings again, someone called again.
          settled.delete(call.id);
          problems.delete(call.id);
        } else if (
          !settled.has(call.id) &&
          (!isIn(now, call.conversationId) || now.phase === "failed")
        ) {
          const known = found.get(call.id);
          if (known && !place.open) continue;
          found.set(call.id, {
            call,
            place,
            problem: problems.get(call.id) ?? null,
          });
        }
      }
    }
    return [...found.values()];
  };

  const look = (): void => {
    const next = incomingNow();
    const same = (a: Incoming, b: Incoming | undefined) =>
      a.call === b?.call && a.place === b.place && a.problem === b.problem;
    const { incoming } = state;
    if (
      next.length !== incoming.length ||
      !next.every((one, i) => same(one, incoming[i]))
    ) {
      set({ incoming: next });
    }
    ringing(next.length > 0);

    const now = voice.get();
    if (!mine) return calling(false);
    if (!isIn(now, mine.id) || now.phase === "failed") {
      const { id, before } = mine;
      mine = null;
      calling(false);
      // Whoever goes on to a voice room is heard there only if they were.
      audio.set(before);
      // Taken over by another device, it is no failure: the conversation says
      // where it is, with the way back.
      if (isIn(now, id) && now.elsewhere) voice.leave();
      return;
    }
    const { place, id } = mine;
    const call = callIn(place, id);
    if (call) mine.known = true;
    // The server forgets a call with its end; what it left stays.
    if (call?.reach) deps.remember(call.id, call.reach);
    // Only while it rings somewhere: the tone says that it does.
    calling(
      now.phase === "connected" &&
        call?.callerId === place.me.id &&
        !call.answeredAt &&
        call.ringing.some((id) => ringsAt(call, id)),
    );
    // The server forgets when it restarts, so whoever still talks stays.
    if (!call && mine.known && store.calls(place.api)) {
      if (now.phase === "connected" && now.others === 0) voice.leave();
    }
  };
  voice.subscribe(look);

  /** Into the conversation's voice room, with the saved microphone setting. */
  const enter = async (place: CallPlace, to: CallTo, known: boolean) => {
    const { api, me, driveId } = place;
    const before = mine?.before ?? audio.get();
    const target: CallTarget = {
      api,
      me,
      serverId: to.id,
      serverName: to.title,
      driveId,
      channelId: callChannelOf(to.id),
      channelName: "Call",
      leavePath: leavePaths.get(api.graphqlBase) ?? null,
    };
    // The call doesn't wait for it: it is only needed as the window closes.
    if (!leavePaths.has(api.graphqlBase)) {
      void askLeavePath(place).then((path) => (target.leavePath = path));
    }
    // Set once the voice call names this room: while it still names the one
    // before, this call would look like one that was left.
    mine = null;
    const joined = voice.join(target);
    mine = { id: to.id, place, known, before };
    // Not before: they may have been in another room, silent.
    audio.set({ muted: false, deafened: false });
    await joined;
    return isIn(voice.get(), to.id) && voice.get().phase === "connected";
  };

  const accept = async (incoming: Incoming, video: boolean): Promise<void> => {
    const { call, place } = incoming;
    const { api, me, driveId } = place;
    const id = call.conversationId;
    settled.add(call.id);
    problems.delete(call.id);
    deps.unnotify(id);
    look();
    try {
      const there = await api.answerCall(
        id,
        me.id,
        true,
        voice.windowId,
        await deps.endpoint(api),
      );
      if (!there) return void store.refreshCalls(api);
    } catch (error) {
      settled.delete(call.id);
      problems.set(call.id, plainError(error, "answer this call"));
      return look();
    }
    set({ wanted: id });
    if (driveId && ![...places].some((p) => p.open)) deps.openDrive(driveId);
    const title = call.title;
    if ((await enter(place, { id, title }, true)) && video) {
      void voice.setCamera(true);
    }
  };

  /**
   * Takes the call that rings here in a conversation, if one does. Just going
   * in would answer it too, but not say on which device: this one would be
   * told that it was answered on another.
   */
  const acceptIn = async (
    place: CallPlace,
    { id }: CallTo,
    video: boolean,
  ): Promise<boolean> => {
    const rings = state.incoming.find((i) => i.call.conversationId === id);
    if (rings) await accept({ ...rings, place }, video);
    return !!rings;
  };

  return {
    get: (): CallsState => state,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    /** Rings here for the calls of whoever is looking. */
    follow(place: CallPlace): () => void {
      places.add(place);
      void askLeavePath(place);
      // One of its own: the store keeps each listener once, and another part
      // of the page may go on when this one stops.
      const stop = store.watch(place.api, () => look());
      // A page that was put away hears nothing. Opened again, from the
      // notification of a call, it asks at once: a call rings 45 seconds.
      const unseen = deps.seen(() => void store.refreshCalls(place.api));
      look();
      return () => {
        places.delete(place);
        stop();
        unseen();
        look();
      };
    },

    /** Calls whoever isn't in the call yet. Fails with a reason to show. */
    async call(place: CallPlace, to: CallTo, video: boolean): Promise<void> {
      // They called at the same moment.
      if (await acceptIn(place, to, video)) return;
      const now = voice.get();
      const already = isIn(now, to.id) && now.phase !== "failed";
      // Why it failed shows where the call would.
      if (!already && !(await enter(place, to, false))) return;
      if (video) void voice.setCamera(true);
      try {
        await place.api.ring(to.id, place.me.id, video);
      } catch (error) {
        if (isIn(voice.get(), to.id) && voice.get().others === 0) voice.leave();
        throw error;
      }
      // Only now: the list from before doesn't have it, which is no end.
      await store.refreshCalls(place.api);
      // Declined at once, it may be over before anyone here saw it.
      if (mine?.id === to.id) mine.known = true;
      look();
    },

    /** Goes into a call that runs. */
    async join(place: CallPlace, to: CallTo): Promise<void> {
      if (!(await acceptIn(place, to, false))) await enter(place, to, true);
    },

    accept,

    async decline({ call, place }: Incoming): Promise<void> {
      const { api, me } = place;
      settled.add(call.id);
      deps.unnotify(call.conversationId);
      look();
      await api
        .answerCall(
          call.conversationId,
          me.id,
          false,
          voice.windowId,
          await deps.endpoint(api),
        )
        // It rings on elsewhere, and stops by itself.
        .catch(() => false);
    },

    /** Asks the chat to open a conversation, once it can. */
    want: (id: string) => set({ wanted: id }),
    opened: () => set({ wanted: null }),
  };
}

export const calls = createCalls({
  store: talkStore,
  voice,
  audio: audioSettings,
  ring,
  tone: () => playUntil("calling"),
  endpoint: (api) => pushDevice.endpointAt(api).catch(() => null),
  unnotify: (id) => void takeDown(callTag(id)),
  openDrive: setSelectedDrive,
  remember: (callId, reach) => reachMemory.note(callId, reach),
  seen: (listener) => {
    if (typeof document === "undefined") return () => undefined;
    const look = () => {
      if (document.visibilityState === "visible") listener();
    };
    document.addEventListener("visibilitychange", look);
    window.addEventListener("pageshow", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("pageshow", look);
    };
  },
});

export function useCalls(): CallsState {
  return useSyncExternalStore(calls.subscribe, calls.get);
}
