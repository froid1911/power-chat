import { CallWarnings } from "./CallWarnings.js";
/** A call in a conversation: above its messages, and what it leaves there. */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import type { ChatApi, PresenceUser, Talk, TalkCall } from "../lib/api.js";
import { callChannelOf, wentUnanswered } from "../lib/call-note.js";
import {
  reachAfter,
  reachLines,
  ringsAt,
  usePastReach,
} from "../lib/call-reach.js";
import { useChat, useChatEvents, withPresence } from "../lib/chat.js";
import type { Me } from "../lib/identity.js";
import { useNarrow } from "../lib/narrow.js";
import { useNames } from "../lib/profiles.js";
import { clock } from "../lib/recordings.js";
import type { Channel } from "../lib/server.js";
import { voice, type VoiceState } from "../lib/voice.js";
import { PhoneIcon, PhoneMissedIcon, PhoneOffIcon } from "./icons.js";
import { RouteButton } from "./RouteButton.js";
import { VoiceStage } from "./parts.js";

/** Should news of someone in the call get lost. */
const AGAIN_MS = 10_000;

/** Who is in the call, with their microphones, and for whom it still rings. */
function useCallPeople(
  talk: Talk,
  call: TalkCall | undefined,
  api: ChatApi,
  meId: string,
) {
  const { connected } = useChat();
  const [online, setOnline] = useState<PresenceUser[]>([]);
  /** What was heard lately, for a list that was made before it. */
  const news = useRef<Array<{ at: number; person: PresenceUser }>>([]);
  useEffect(() => {
    let live = true;
    const load = () => {
      const asked = Date.now();
      return api.presence(talk.id).then(
        (list) => {
          if (!live) return;
          // A server that just started knows nobody yet, though the call goes
          // on: until it has heard of oneself, whoever was there stays.
          const isCurrent = list.some((p) => p.userId === meId);
          news.current = news.current.filter((n) => n.at >= asked);
          const now = news.current
            .map((n) => n.person)
            .reduce(withPresence, list);
          setOnline((old) => (isCurrent || old.length === 0 ? now : old));
        },
        () => undefined,
      );
    };
    void load();
    const timer = setInterval(() => void load(), AGAIN_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [api, talk.id, meId, connected]);
  useChatEvents((event) => {
    const person = event.user;
    if (event.kind !== "PRESENCE" || !person) return;
    news.current.push({ at: Date.now(), person });
    setOnline((people) => withPresence(people, person));
  });
  const room = callChannelOf(talk.id);
  const inRoom = online.filter(
    // Whoever dropped out a moment ago still seems to be there.
    (p) => p.voiceChannelId === room && !call?.ringing.includes(p.userId),
  );
  const personOf = (userId: string): PresenceUser[] => {
    const known = talk.participants.find((p) => p.userId === userId);
    if (!known || inRoom.some((p) => p.userId === userId)) return [];
    const { userName, avatarColor } = known;
    return [
      {
        userId,
        userName,
        avatarColor,
        voiceChannelId: room,
        muted: false,
        handSince: null,
        lastSeen: "",
      },
    ];
  };
  return {
    // Whoever took it is shown while their sound is still on its way.
    people: [...inRoom, ...(call?.people ?? []).flatMap(personOf)],
    ringing: (call?.ringing ?? []).flatMap(personOf),
  };
}

/** The last call that became large by itself, or by its button: once is enough. */
let grownCall: string | undefined;

/** Whether the cursor stands in a text, which a large call would cover. */
const isWriting = () =>
  !!document.activeElement?.matches(
    "input, textarea, [contenteditable=true], [role=textbox]",
  );

/** The call this page is in. */
export function CallPanel({
  talk,
  title,
  call,
  here,
  me,
  api,
  muted,
  onToggleMute,
  onAgain,
  notify,
}: {
  talk: Talk;
  title: string;
  /** As the server knows it; undefined before it rings, and once it is over. */
  call: TalkCall | undefined;
  here: VoiceState;
  me: Me;
  api: ChatApi;
  muted: boolean;
  onToggleMute: () => void;
  /** Tries once more, after it failed. */
  onAgain: () => void;
  notify: (text: string) => void;
}) {
  const narrow = useNarrow();
  // A phone has no room for both.
  const [large, setLarge] = useState(narrow);
  /** It is large only because the two see each other. */
  const isGrown = useRef(false);
  const callId = call?.id;
  const onPair = useCallback(
    (isPair: boolean) => {
      if (isPair && callId && grownCall !== callId && !isWriting()) {
        grownCall = callId;
        isGrown.current = true;
        setLarge(true);
      } else if (!isPair && isGrown.current) {
        isGrown.current = false;
        setLarge(false);
      }
    },
    [callId],
  );
  const { people, ringing } = useCallPeople(talk, call, api, me.id);
  const nameOf = useNames();
  // Whoever is called into nothing learns why, while there is time to write.
  const unreached = reachLines(call?.reach, (userId) => {
    const person = talk.participants.find((p) => p.userId === userId);
    return person ? nameOf(userId, person.userName) : null;
  });
  const reached = unreached.length > 0 && (
    <div
      role="status"
      data-call-reach
      className="w-full max-w-[560px] shrink-0 rounded-xl border border-[#f5c451]/30 bg-[#f5c451]/10 px-3.5 py-2.5 text-[14px] leading-5 text-[var(--pc-text)]"
    >
      {unreached.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
  );
  const channel: Channel = {
    id: callChannelOf(talk.id),
    name: title,
    kind: "VOICE",
    categoryId: null,
    topic: null,
    private: true,
    access: [],
  };
  if (narrow && !large) {
    const failed = here.phase === "failed";
    const trouble = failed ? here.problem : here.routeProblem;
    return (
      <>
        <div className="flex shrink-0 items-center gap-2 border-b border-black/30 bg-[#1d1829] px-3 py-2">
          <button
            type="button"
            onClick={failed ? onAgain : () => setLarge(true)}
            className="flex min-h-10 min-w-0 flex-1 items-center gap-2 text-left text-[14px] font-semibold text-[var(--pc-teal)]"
          >
            <PhoneIcon size={18} className="shrink-0" />
            <span className="truncate">
              {failed
                ? "Not connected. Try again"
                : here.phase === "connected"
                  ? "In the call"
                  : here.phase === "reconnecting"
                    ? "Reconnecting…"
                    : "Connecting…"}
              {!failed && <Since at={call?.answeredAt} />}
            </span>
          </button>
          <RouteButton small />
          <HangUp />
        </div>
        <CallWarnings call={here} />
        {trouble && (
          <p
            role="status"
            className="shrink-0 border-b border-black/30 bg-[#1d1829] px-3 pb-2 text-[13px] text-[var(--pc-text-2)]"
          >
            {trouble}
          </p>
        )}
        {reached && (
          <div className="flex shrink-0 justify-center border-b border-black/30 bg-[#15121e] px-3 py-2">
            {reached}
          </div>
        )}
      </>
    );
  }
  return (
    <VoiceStage
      channel={channel}
      me={me}
      members={[]}
      presence={people}
      available
      call={here}
      muted={muted}
      onJoin={onAgain}
      onLeave={() => voice.leave()}
      onHear={() => void voice.hear()}
      onCamera={(on) => void voice.setCamera(on)}
      onFlipCamera={() => void voice.flipCamera()}
      onScreen={(on) => void voice.setScreen(on)}
      onHand={(up) => voice.setHand(up)}
      onReact={(emoji) =>
        void api
          .callReact(talk.id, channel.id, me.id, emoji)
          .catch(() => undefined)
      }
      onAgree={() => undefined}
      onToggleMute={onToggleMute}
      onError={notify}
      inTalk={{
        waiting: ringing.map((person) => ({
          person,
          rings: !!call && ringsAt(call, person.userId),
        })),
        large,
        onResize: () => {
          // From here on it is as they want it.
          if (callId) grownCall = callId;
          isGrown.current = false;
          setLarge(!large);
        },
        onPair: narrow ? undefined : onPair,
        note: reached,
      }}
    />
  );
}

function HangUp() {
  return (
    <button
      type="button"
      aria-label="Hang up"
      title="Hang up"
      onClick={() => voice.leave()}
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--pc-danger)] text-[#2a0a10]"
    >
      <PhoneOffIcon size={18} />
    </button>
  );
}

/** How long it has been going. */
function Since({ at }: { at: string | null | undefined }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  if (!at) return null;
  return (
    <span className="ml-2 font-normal tabular-nums text-[var(--pc-text-2)]">
      {clock(now - Date.parse(at))}
    </span>
  );
}

/** A call one isn't in, with the way into it. */
export function CallStrip({
  talk,
  call,
  me,
  onJoin,
}: {
  talk: Talk;
  call: TalkCall;
  me: Me;
  onJoin: () => void;
}) {
  const nameOf = useNames();
  const names = call.people
    .filter((id) => id !== me.id)
    .flatMap((id) => {
      const person = talk.participants.find((p) => p.userId === id);
      return person ? [nameOf(id, person.userName)] : [];
    });
  const mine = call.people.includes(me.id);
  return (
    <div className="flex shrink-0 items-center gap-3 border-b border-black/30 bg-[#1d2b2e] px-4 py-2">
      <PhoneIcon size={18} className="shrink-0 text-[var(--pc-teal)]" />
      <p className="min-w-0 flex-1 truncate text-[14px]">
        {/* Without the clock, which would be read aloud every second. */}
        <span role="status">
          {mine
            ? "You are in this call on another device"
            : call.ringing.includes(me.id)
              ? `${nameOf(call.callerId, call.callerName)} is calling`
              : names.length === 0
                ? "A call is on"
                : `${names.join(", ")} ${names.length === 1 ? "is" : "are"} in a call`}
        </span>
        <Since at={call.answeredAt} />
      </p>
      <button
        type="button"
        onClick={onJoin}
        className="h-9 shrink-0 rounded-full bg-[var(--pc-teal)] px-4 text-[14px] font-semibold text-[#06231f] hover:brightness-110"
      >
        {mine ? "Move it here" : "Join"}
      </button>
    </div>
  );
}

/** Calls the conversation that is open; null where that can't be done now. */
export const CallAgain = createContext<(() => void) | null>(null);

/** What a call left in the conversation. */
export function CallNote({
  id,
  content,
  own,
}: {
  /** The call's id, which is its message's. */
  id: string;
  content: string;
  own: boolean;
}) {
  const again = useContext(CallAgain);
  const unanswered = wentUnanswered(content);
  // Between two people: why nobody answered, as far as this window saw.
  const past = usePastReach(id);
  const why =
    own && content === "Missed call" && past?.length === 1
      ? reachAfter(past[0])
      : null;
  return (
    <>
      <div className="mt-1 flex w-fit max-w-full items-center gap-3 rounded-xl border border-[var(--pc-line)] bg-[var(--pc-side)] py-2 pl-3 pr-2">
        <span
          className={
            unanswered ? "text-[var(--pc-danger)]" : "text-[var(--pc-teal)]"
          }
        >
          {unanswered ? <PhoneMissedIcon size={18} /> : <PhoneIcon size={18} />}
        </span>
        <span className="min-w-0 truncate pr-1 text-[14.5px] font-medium">
          {/* For whoever called, nobody missed anything. */}
          {own && content === "Missed call" ? "No answer" : content}
        </span>
        {unanswered && again && (
          <button
            type="button"
            onClick={again}
            className="h-8 shrink-0 rounded-full bg-[var(--pc-raised)] px-3 text-[13px] font-semibold hover:brightness-125"
          >
            {own ? "Call again" : "Call back"}
          </button>
        )}
      </div>
      {why && (
        <p
          data-call-why
          className="mt-1 max-w-[46ch] text-[13px] leading-5 text-[var(--pc-text-2)]"
        >
          {why}
        </p>
      )}
    </>
  );
}
