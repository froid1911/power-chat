import { CallWarnings } from "./CallWarnings.js";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { PresenceUser } from "../lib/api.js";
import { handsIn } from "../lib/hands.js";
import type { Me } from "../lib/identity.js";
import { useChat } from "../lib/chat.js";
import { useRecordings } from "../lib/recordings.js";
import type { Channel, Member } from "../lib/server.js";
import { NO_SEATS, pageOf, PAGE_SIZE, seat } from "../lib/stage-pages.js";
import { voiceOptions, useVoiceOptions } from "../lib/voice-options.js";
import { type VideoFeed, voice, type VoiceState } from "../lib/voice.js";
import { ChannelIcon } from "./ChannelIcon.js";
import {
  ArrowDownIcon,
  ChevronIcon,
  CloseIcon,
  ExpandIcon,
  FlipCameraIcon,
  HandIcon,
  MenuIcon,
  MicIcon,
  MicOffIcon,
  PhoneOffIcon,
  RecordIcon,
  ScreenIcon,
  ScreenOffIcon,
  SettingsIcon,
  SmileIcon,
  SpeakerIcon,
  VideoIcon,
  VideoOffIcon,
} from "./icons.js";
import { FloatingReactions, ReactionBar } from "./CallReactions.js";
import {
  RecordingQuestion,
  RecordingsDialog,
  RecordingSign,
} from "./Recording.js";
import { RouteButton } from "./RouteButton.js";
import { Avatar, GhostButton, PrimaryButton } from "./ui.js";
import { VoiceSettings } from "./VoiceSettings.js";

/** Phones can't share their screen from a browser. */
const canShareScreen =
  typeof navigator !== "undefined" &&
  "mediaDevices" in navigator &&
  "getDisplayMedia" in navigator.mediaDevices;

function Picture({ feed, mirrored }: { feed: VideoFeed; mirrored: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => (ref.current ? feed.show(ref.current) : undefined), [feed]);
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted
      className={`absolute inset-0 h-full w-full ${
        feed.kind === "screen" ? "bg-black object-contain" : "object-cover"
      }`}
      style={mirrored ? { transform: "scaleX(-1)" } : undefined}
    />
  );
}

type TileItem = {
  id: string;
  person: PresenceUser;
  feed: VideoFeed | undefined;
  /** They haven't answered yet. */
  waiting?: boolean;
  /** It rings in a window of theirs. */
  rings?: boolean;
};

/** A call in a conversation shows above its messages, or over them. */
export type InTalk = {
  /** Who hasn't answered yet, and whether it rings where they see it. */
  waiting: Array<{ person: PresenceUser; rings: boolean }>;
  /** Over the messages. */
  large: boolean;
  onResize: () => void;
  /** Something to tell whoever is in it, above the buttons. */
  note?: ReactNode;
};

function Tile({
  item: { person, feed, waiting = false, rings = false },
  isMe,
  talking,
  turn,
  large,
  small,
  mirrored,
  onPick,
}: {
  item: TileItem;
  isMe: boolean;
  talking: boolean;
  /** Their place among the raised hands, from 1; 0 with the hand down. */
  turn: number;
  /** The one in front, with the others in a row below. */
  large: boolean;
  /** One of that row. */
  small: boolean;
  mirrored: boolean;
  /** Brings it to the front, or back into the row. */
  onPick: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const screen = feed?.kind === "screen";
  return (
    <div
      ref={box}
      className={`group relative flex items-center justify-center overflow-hidden rounded-2xl bg-[var(--pc-side)] ${
        large ? "min-h-0 w-full flex-1" : "aspect-video w-full"
      } ${talking && feed && !screen ? "ring-2 ring-[var(--pc-teal)]" : ""} ${waiting ? "opacity-60" : ""}`}
      style={{
        background: `radial-gradient(80% 90% at 50% 30%, color-mix(in oklab, ${person.avatarColor ?? "#7a7290"} 24%, #211c2e), #1d1829)`,
      }}
    >
      {feed ? (
        <Picture feed={feed} mirrored={mirrored} />
      ) : (
        <span className={rings ? "pc-ringing rounded-full" : undefined}>
          <Avatar
            userId={person.userId}
            name={person.userName}
            color={person.avatarColor}
            size={large ? 112 : small ? 44 : 64}
            speaking={talking}
          />
        </span>
      )}
      <button
        type="button"
        onClick={onPick}
        aria-label={`${large ? "Show all" : "Enlarge"}: ${person.userName}${screen ? "'s screen" : ""}`}
        className="absolute inset-0 cursor-pointer"
      />
      {turn > 0 && !screen && (
        <span
          role="img"
          aria-label={`Hand raised, number ${turn}`}
          className="pointer-events-none absolute left-2 top-2 flex items-center gap-1 rounded-full bg-[var(--pc-amber)] px-2 py-0.5 text-[14px] font-bold text-[var(--pc-amber-ink)]"
        >
          <HandIcon size={16} /> {turn}
        </span>
      )}
      <span className="pointer-events-none absolute bottom-2 left-2 flex max-w-[calc(100%-16px)] items-center gap-1.5 rounded-md bg-black/55 px-2 py-0.5 text-[13px] font-medium">
        {screen ? (
          <ScreenIcon size={14} className="shrink-0" />
        ) : (
          person.muted && (
            <MicOffIcon
              size={14}
              className="shrink-0 text-[var(--pc-danger)]"
            />
          )
        )}
        <span className="truncate">
          {screen ? `${person.userName}'s screen` : person.userName}
        </span>
        {isMe && <span className="text-[var(--pc-text-3)]">(you)</span>}
        {rings && <span className="text-[var(--pc-text-2)]">ringing…</span>}
      </span>
      {feed && large && "requestFullscreen" in document.documentElement && (
        <button
          type="button"
          aria-label="Full screen"
          title="Full screen"
          onClick={() => {
            if (document.fullscreenElement) void document.exitFullscreen();
            else void box.current?.requestFullscreen().catch(() => undefined);
          }}
          className="absolute bottom-2 right-2 rounded-md bg-black/55 p-1.5 hover:bg-black/80"
        >
          <ExpandIcon size={18} />
        </button>
      )}
    </div>
  );
}

function RoundButton({
  label,
  tone,
  onClick,
  pressed,
  mic,
  children,
}: {
  label: string;
  tone: "plain" | "on" | "off" | "hand";
  mic?: boolean;
  pressed?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  const colors = {
    plain: "bg-[var(--pc-raised)] text-[var(--pc-text)]",
    on: "bg-[var(--pc-teal)] text-[#06231f]",
    off: "bg-[var(--pc-danger)] text-[#2a0a10]",
    hand: "bg-[var(--pc-amber)] text-[var(--pc-amber-ink)]",
  };
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      data-call-mic={mic}
      aria-pressed={pressed}
      title={label}
      className={`flex h-12 w-12 items-center justify-center rounded-full ${colors[tone]}`}
    >
      {children}
    </button>
  );
}

/** Goes to the page before or after, in a call that has more than one. */
function PageButton({
  back = false,
  page,
  pages,
  onPage,
}: {
  back?: boolean;
  page: number;
  pages: number;
  onPage: (page: number) => void;
}) {
  const to = back ? page - 1 : page + 1;
  const label = back ? "Previous page" : "Next page";
  if (pages === 1) return null;
  return (
    <button
      type="button"
      aria-label={label}
      title={`${label} (${page + 1} of ${pages} is open)`}
      disabled={to < 0 || to >= pages}
      onClick={() => onPage(to)}
      className="shrink-0 rounded-full bg-[var(--pc-raised)] p-2 text-[var(--pc-text)] disabled:opacity-40"
    >
      <ChevronIcon size={18} className={back ? "rotate-90" : "-rotate-90"} />
    </button>
  );
}

/** Asked before one's own screen takes the place of someone else's. */
function ScreenQuestion({
  name,
  onAnswer,
}: {
  name: string;
  onAnswer: (share: boolean) => void;
}) {
  return (
    <div
      role="alertdialog"
      aria-label="Share your screen instead?"
      className="w-full max-w-lg shrink-0 rounded-2xl bg-[var(--pc-raised)] p-4 text-center"
    >
      <p className="text-[15px] font-semibold">
        {name} is sharing their screen
      </p>
      <p className="mt-1 text-[14px] text-[var(--pc-text-2)]">
        Only one screen can be shared at a time. If you share yours, theirs
        ends.
      </p>
      <div className="mt-3 flex flex-wrap justify-center gap-2">
        <GhostButton onClick={() => onAnswer(false)}>Cancel</GhostButton>
        <PrimaryButton onClick={() => onAnswer(true)}>
          Share my screen
        </PrimaryButton>
      </div>
    </div>
  );
}

export function VoiceStage({
  mayTalk = true,
  channel,
  me,
  members,
  presence,
  available,
  call,
  muted,
  onJoin,
  onLeave,
  onHear,
  onCamera,
  onFlipCamera,
  onScreen,
  onHand,
  onReact,
  onAgree,
  onToggleMute,
  onOpenNav,
  onError,
  inTalk,
}: {
  channel: Channel;
  mayTalk?: boolean;
  me: Me;
  members: readonly Member[];
  presence: PresenceUser[];
  /** Whether this Switchboard has a voice server; null until it answered. */
  available: boolean | null;
  /** The page's call, when it is in this channel. */
  call: VoiceState | null;
  muted: boolean;
  onJoin: () => void;
  onLeave: () => void;
  /** Lets the browser play the sound it held back. */
  onHear: () => void;
  onCamera: (on: boolean) => void;
  onFlipCamera: () => void;
  onScreen: (on: boolean) => void;
  onHand: (up: boolean) => void;
  onReact: (emoji: string) => void;
  /** Gets the microphone ready to be recorded, still muted. */
  onAgree: (agreed: boolean) => void;
  onToggleMute: () => void;
  /** Opens the channel list, which is a drawer on a phone. */
  onOpenNav?: () => void;
  onError: (message: string) => void;
  /** Set for a call in a conversation, which has its own header. */
  inTalk?: InTalk;
}) {
  const { api, serverId } = useChat();
  const { recordings, refresh } = useRecordings(inTalk ? null : channel.id);
  const [listed, setListed] = useState(false);
  const [settingUp, setSettingUp] = useState(false);
  const { mirror, joinMic } = useVoiceOptions();
  const [starting, setStarting] = useState(false);
  const running = recordings.items.find((r) => r.state === "RECORDING");
  const say = (error: Error) => onError(error.message);
  const [answering, setAnswering] = useState(false);
  const answerTo = (id: string, agreed: boolean) => {
    if (answering) return;
    setAnswering(true);
    void api
      .agreeToRecording(serverId, id, me.id, voice.windowId, agreed)
      .catch(say)
      .finally(() => {
        setAnswering(false);
        refresh();
      });
  };
  const toggleRecording = () => {
    if (starting) return;
    setStarting(true);
    void (
      running
        ? api.changeRecording("Stop", serverId, running.id, me.id)
        : api.startRecording(serverId, channel.id, me.id, voice.windowId)
    )
      .catch(say)
      .finally(() => {
        setStarting(false);
        refresh();
      });
  };
  const hands = handsIn(presence, channel.id);
  const turnOf = (userId: string) => hands.indexOf(userId) + 1;
  const people = presence.filter((p) => p.voiceChannelId === channel.id);
  const [reacting, setReacting] = useState(false);
  const reactButton = useRef<HTMLDivElement>(null);
  const phase = call?.phase ?? "idle";
  const joined = phase === "connected" || phase === "reconnecting";
  const [picked, setPicked] = useState<string | null>(null);
  // Agreed before, and back in the call: without its microphone ready, the
  // recording would miss the first words.
  const recordsMe =
    phase === "connected" && !!call?.canTalk && running?.agreed === true;
  const standBy = useRef(onAgree);
  useEffect(() => {
    standBy.current = onAgree;
  });
  useEffect(() => {
    standBy.current(recordsMe);
  }, [recordsMe]);
  const feeds = joined ? (call?.videos ?? []) : [];
  // Screens come before the people, so they are always on the first page.
  const screens: TileItem[] = people.flatMap((person) =>
    feeds
      .filter((f) => f.kind === "screen" && f.userId === person.userId)
      .map((feed) => ({ id: feed.id, person, feed })),
  );
  const [seats, setSeats] = useState(NO_SEATS);
  const seated = seat(
    seats,
    people.map((p) => p.userId),
    new Set([...(joined ? (call?.speaking ?? []) : []), ...hands]),
    me.id,
    PAGE_SIZE - screens.length,
  );
  if (seated !== seats) setSeats(seated);
  const seatOf = (id: string) => turnOf(id) || hands.length + 1;
  const tiles: TileItem[] = [
    ...screens,
    ...seated.order
      .flatMap((id) => people.find((p) => p.userId === id) ?? [])
      // Whoever wants to speak comes first, in their order.
      .sort((a, b) => seatOf(a.userId) - seatOf(b.userId))
      .map((person) => ({
        id: person.userId,
        person,
        feed: feeds.find(
          (f) => f.kind === "camera" && f.userId === person.userId,
        ),
      })),
  ];
  for (const { person, rings } of inTalk?.waiting ?? []) {
    const { userId: id } = person;
    tiles.push({ id, person, feed: undefined, waiting: true, rings });
  }
  // Someone else's screen comes to the front by itself, until one picks.
  const front =
    picked === "all"
      ? undefined
      : (tiles.find((t) => t.id === picked) ??
        tiles.find((t) => t.feed?.kind === "screen" && !t.feed.mine));
  const [wantedPage, setWantedPage] = useState(0);
  const { items, page, pages } = pageOf(
    tiles.filter((item) => item !== front),
    wantedPage,
  );
  const [asksToShare, setAsksToShare] = useState(false);
  const shownBy = people.find((person) =>
    call?.remoteScreens.some((screen) => screen.userId === person.userId),
  );
  // Answered by itself once the other screen is gone, or one's own is there.
  if (asksToShare && (!shownBy || call?.screen)) setAsksToShare(false);
  const shareScreen = () => {
    if (!call?.screen && shownBy) setAsksToShare(!asksToShare);
    else onScreen(!call?.screen);
  };
  const tile = (item: TileItem, large: boolean) => (
    <Tile
      key={item.id}
      item={item}
      isMe={item.person.userId === me.id}
      talking={joined && !!call?.speaking.has(item.person.userId)}
      turn={turnOf(item.person.userId)}
      large={large}
      small={!!front && !large}
      // One's own camera like a mirror, as everyone is used to; what the one
      // on the back sees isn't oneself.
      mirrored={
        mirror &&
        !!item.feed?.mine &&
        item.feed.kind === "camera" &&
        !call?.backCamera
      }
      onPick={() => setPicked(large ? "all" : item.id)}
    />
  );
  const problem =
    (call?.videoProblem !== call?.cameraWarning ? call?.videoProblem : null) ??
    call?.routeProblem;
  const note =
    available === false
      ? "Voice isn't set up on this Switchboard. Whoever runs it can add a voice server."
      : phase === "failed"
        ? call?.problem
        : phase === "connecting" && call?.waiting
          ? call.waiting
          : phase === "reconnecting"
            ? "Reconnecting…"
            : joined && !call?.canTalk
              ? "You can listen and watch here. Talking takes write access to this room."
              : joined && problem
                ? problem
                : joined && muted
                  ? call?.micHeld
                    ? "You're muted. The phone keeps the mic open for this speaker, but nothing is sent."
                    : call?.micUsed && !call.micProblem
                      ? "Your mic is off."
                      : null
                  : inTalk
                    ? null
                    : joined && voiceOptions.phone
                      ? "Others hear an echo? Use headphones."
                      : phase === "idle" && available && muted && !joinMic
                        ? "You join with your mic off."
                        : null;

  return (
    <section
      className={`flex min-w-0 flex-col bg-[#15121e] ${
        !inTalk
          ? "flex-1"
          : inTalk.large
            ? "absolute inset-x-0 bottom-0 top-14 z-30"
            : "relative h-[clamp(280px,46%,520px)] shrink-0 border-b border-black/30"
      }`}
      aria-label={
        inTalk ? `Call with ${channel.name}` : `Voice room ${channel.name}`
      }
    >
      {inTalk && (
        <button
          type="button"
          aria-label={inTalk.large ? "Show the messages" : "Enlarge the call"}
          title={inTalk.large ? "Show the messages" : "Enlarge the call"}
          onClick={inTalk.onResize}
          className="absolute right-3 top-3 z-20 rounded-full bg-black/45 p-2 text-white hover:bg-black/65"
        >
          {inTalk.large ? (
            <ArrowDownIcon size={18} />
          ) : (
            <ExpandIcon size={18} />
          )}
        </button>
      )}
      {!inTalk && (
        <header className="flex h-14 shrink-0 items-center gap-3 max-md:gap-2! border-b border-black/30 px-4 max-md:px-2!">
          {onOpenNav && (
            <button
              type="button"
              aria-label="Channels"
              title="Channels"
              onClick={onOpenNav}
              className="rounded-md p-1.5 text-[var(--pc-text-2)] hover:bg-[var(--pc-hover)] hover:text-[var(--pc-text)] md:hidden!"
            >
              <MenuIcon size={22} />
            </button>
          )}
          <span
            className={`shrink-0 text-[var(--pc-text-3)] ${running ? "max-md:hidden!" : ""}`}
          >
            <ChannelIcon channel={channel} size={22} fallback={SpeakerIcon} />
          </span>
          <h1 className="min-w-0 truncate text-[16px] font-semibold">
            {channel.name}
          </h1>
          <span
            className={`shrink-0 text-[13px] text-[var(--pc-text-3)] ${running ? "max-md:hidden!" : ""}`}
          >
            {people.length === 0
              ? "Nobody here yet"
              : `${people.length} here now`}
          </span>
          <span className="flex-1" />
          {running && <RecordingSign recording={running} />}
          {recordings.items.length > 0 && (
            <GhostButton
              className="shrink-0 max-md:px-1!"
              onClick={() => setListed(true)}
            >
              Recordings
            </GhostButton>
          )}
        </header>
      )}
      <div
        className={`relative flex min-h-0 flex-1 flex-col items-center justify-center max-md:p-3! ${inTalk ? "gap-3 p-4" : "gap-5 p-6"}`}
      >
        {joined && <FloatingReactions channelId={channel.id} />}
        {inTalk && tiles.length === 0 ? (
          <div className="min-h-0 flex-1" />
        ) : tiles.length === 0 ? (
          <div className="text-center">
            <p className="pc-display text-[22px] font-semibold">
              It's quiet in {channel.name}
            </p>
            <p className="mt-2 text-[15px] text-[var(--pc-text-2)]">
              {available === false
                ? "It has no sound yet."
                : "Join and others will see you here right away."}
            </p>
          </div>
        ) : (
          <div className="flex min-h-0 w-full flex-1 flex-col items-center justify-center gap-3">
            {front && tile(front, true)}
            <div
              className={`flex min-h-0 w-full items-center justify-center gap-2 ${front ? "shrink-0" : "flex-1"}`}
            >
              <PageButton
                back
                page={page}
                pages={pages}
                onPage={setWantedPage}
              />
              <div
                className={
                  front
                    ? // A page of them fits beside each other on a computer.
                      "pc-scroll flex w-full justify-center-safe gap-3 overflow-x-auto p-0.5 *:max-w-44 *:min-w-28 *:flex-1 min-w-0"
                    : inTalk && !inTalk.large
                      ? // As large as the height allows, side by side.
                        "pc-scroll flex min-h-0 w-full min-w-0 flex-1 items-center justify-center-safe gap-3 self-stretch overflow-x-auto *:h-full! *:max-h-60! *:w-auto! *:shrink-0"
                      : // Three in a row are then 320 wide, which the smallest
                        // picture that is sent fills.
                        `${items.length > 4 ? "max-w-[992px]" : "max-w-5xl"} pc-scroll grid max-h-full w-full min-w-0 auto-rows-max grid-cols-[repeat(auto-fit,minmax(min(100%,240px),1fr))] gap-4 overflow-y-auto p-1`
                }
              >
                {items.map((item) => tile(item, false))}
              </div>
              <PageButton page={page} pages={pages} onPage={setWantedPage} />
            </div>
            {pages > 1 && !front && (
              <p
                aria-live="polite"
                className="shrink-0 text-[14px] text-[var(--pc-text-2)]"
              >
                Page {page + 1} of {pages}
              </p>
            )}
          </div>
        )}
        {joined && running && call?.canTalk && (
          <RecordingQuestion
            recording={running}
            onAnswer={(agreed) => answerTo(running.id, agreed)}
          />
        )}
        {asksToShare && shownBy && (
          <ScreenQuestion
            name={shownBy.userName}
            onAnswer={(share) => {
              setAsksToShare(false);
              if (share) onScreen(true);
            }}
          />
        )}
        {joined && call && <CallWarnings call={call} hint />}
        {inTalk?.note}
        <div className="relative flex shrink-0 flex-wrap items-center justify-center gap-3 max-md:gap-2!">
          {joined && reacting && (
            <ReactionBar
              button={reactButton}
              onReact={onReact}
              onClose={() => setReacting(false)}
            />
          )}
          {joined ? (
            <>
              {call?.canTalk && (
                <>
                  <RoundButton
                    mic={!muted || undefined}
                    label={muted ? "Unmute" : "Mute"}
                    tone={muted ? "off" : "plain"}
                    onClick={onToggleMute}
                  >
                    {muted ? <MicOffIcon size={22} /> : <MicIcon size={22} />}
                  </RoundButton>
                  <RoundButton
                    label={
                      call.camera ? "Turn off the camera" : "Turn on the camera"
                    }
                    tone={call.camera ? "on" : "plain"}
                    onClick={() => onCamera(!call.camera)}
                  >
                    {call.camera ? (
                      <VideoIcon size={22} />
                    ) : (
                      <VideoOffIcon size={22} />
                    )}
                  </RoundButton>
                  {voiceOptions.phone && call.camera && (
                    <RoundButton
                      label={
                        call.backCamera
                          ? "Switch to the front camera"
                          : "Switch to the back camera"
                      }
                      tone="plain"
                      onClick={onFlipCamera}
                    >
                      <FlipCameraIcon size={22} />
                    </RoundButton>
                  )}
                  {canShareScreen && (
                    <RoundButton
                      label={
                        call.screen
                          ? "Stop sharing the screen"
                          : "Share the screen"
                      }
                      tone={call.screen ? "on" : "plain"}
                      onClick={shareScreen}
                    >
                      {call.screen ? (
                        <ScreenOffIcon size={22} />
                      ) : (
                        <ScreenIcon size={22} />
                      )}
                    </RoundButton>
                  )}
                </>
              )}
              <RouteButton />
              <div ref={reactButton}>
                <RoundButton
                  label="React"
                  tone="plain"
                  pressed={reacting}
                  onClick={() => setReacting(!reacting)}
                >
                  <SmileIcon size={22} />
                </RoundButton>
              </div>
              {!inTalk && (
                <RoundButton
                  label={call?.hand ? "Lower your hand" : "Raise your hand"}
                  tone={call?.hand ? "hand" : "plain"}
                  pressed={call?.hand ?? false}
                  onClick={() => onHand(!call?.hand)}
                >
                  <HandIcon size={22} />
                </RoundButton>
              )}
              {(running ? running.mine : recordings.canRecord) && (
                <RoundButton
                  label={running ? "Stop recording" : "Record this meeting"}
                  tone={running ? "off" : "plain"}
                  pressed={running !== undefined}
                  onClick={toggleRecording}
                >
                  <RecordIcon size={22} />
                </RoundButton>
              )}
              <RoundButton
                label="Call settings"
                tone="plain"
                onClick={() => setSettingUp(true)}
              >
                <SettingsIcon size={22} />
              </RoundButton>
              {call?.silenced && (
                <button
                  type="button"
                  onClick={onHear}
                  className="flex h-12 items-center gap-2 rounded-full bg-[var(--pc-amber)] px-5 font-semibold text-[var(--pc-amber-ink)]"
                >
                  <SpeakerIcon size={20} /> Turn on sound
                </button>
              )}
              <button
                type="button"
                onClick={onLeave}
                className="flex h-12 items-center gap-2 rounded-full bg-[var(--pc-danger)] px-5 font-semibold text-[#2a0a10]"
              >
                <PhoneOffIcon size={20} /> {inTalk ? "Hang up" : "Leave"}
              </button>
            </>
          ) : phase === "connecting" ? (
            <button
              type="button"
              onClick={onLeave}
              className="h-12 rounded-full bg-[var(--pc-raised)] px-6 font-semibold text-[var(--pc-text)]"
            >
              Connecting… Cancel
            </button>
          ) : available ? (
            <>
              <button
                type="button"
                onClick={onJoin}
                className="h-12 rounded-full bg-[var(--pc-teal)] px-6 font-semibold text-[#06231f] hover:brightness-110"
              >
                {inTalk
                  ? "Try again"
                  : phase === "failed"
                    ? "Join again"
                    : `Join ${channel.name}`}
              </button>
              <RoundButton
                label="Call settings"
                tone="plain"
                onClick={() => setSettingUp(true)}
              >
                <SettingsIcon size={22} />
              </RoundButton>
              {inTalk && (
                <RoundButton label="Close" tone="plain" onClick={onLeave}>
                  <CloseIcon size={22} />
                </RoundButton>
              )}
            </>
          ) : null}
        </div>
        <p
          role="status"
          className="min-h-5 max-w-md shrink-0 text-center text-[13px] text-[var(--pc-text-3)]"
        >
          {note}
        </p>
      </div>
      {settingUp && (
        <VoiceSettings mayTalk={mayTalk} onClose={() => setSettingUp(false)} />
      )}
      {listed && (
        <RecordingsDialog
          items={recordings.items}
          members={members}
          isPrivate={channel.private === true}
          onChange={refresh}
          onClose={() => setListed(false)}
          onError={onError}
        />
      )}
    </section>
  );
}
