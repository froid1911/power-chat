import { CallWarnings } from "./CallWarnings.js";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { PresenceUser } from "../lib/api.js";
import {
  type CallTile,
  type Choice,
  type Corner,
  coveredBy,
  FIRST_PAIR_VIEW,
  frontOf,
  pageOf,
  pairOf,
  type PairView,
  pickAfter,
  type Placed,
  placesOf,
  placesOfPair,
  planOf,
  showsWhole,
  type Size,
  watchSpeakers,
} from "../lib/call-layout.js";
import { callWarnings } from "../lib/call-watch.js";
import { handsIn } from "../lib/hands.js";
import type { Me } from "../lib/identity.js";
import { useFullScreen, useOverlay, usePictureSize } from "../lib/pair-view.js";
import { useChat } from "../lib/chat.js";
import { plainError } from "../lib/plain-error.js";
import { useRecordings } from "../lib/recordings.js";
import type { Channel, Member } from "../lib/server.js";
import { NO_SEATS, PAGE_SIZE, seat, seatsBeside } from "../lib/stage-pages.js";
import { useSize } from "../lib/use-room.js";
import { voiceOptions, useVoiceOptions } from "../lib/voice-options.js";
import { type VideoFeed, voice, type VoiceState } from "../lib/voice.js";
import { LayoutMenu } from "./CallLayout.js";
import { ChannelIcon } from "./ChannelIcon.js";
import {
  ArrowDownIcon,
  ChevronIcon,
  CloseIcon,
  ExpandIcon,
  FlipCameraIcon,
  HandIcon,
  LayoutIcon,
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
import { MenuButton } from "./MenuButton.js";
import { PairMenu, SmallPictureButton } from "./PairCall.js";
import {
  RecordingQuestion,
  RecordingsDialog,
  RecordingSign,
} from "./Recording.js";
import { RouteButton } from "./RouteButton.js";
import { listed as namesOf } from "./settings-parts.js";
import { Avatar, GhostButton, PrimaryButton } from "./ui.js";
import { VoiceSettings } from "./VoiceSettings.js";

/** Phones can't share their screen from a browser. */
const canShareScreen =
  typeof navigator !== "undefined" &&
  "mediaDevices" in navigator &&
  "getDisplayMedia" in navigator.mediaDevices;

function Picture({
  feed,
  mirrored,
  onSize,
  whole = feed.kind === "screen",
}: {
  feed: VideoFeed;
  mirrored: boolean;
  /** Told how large the picture is that comes in. */
  onSize?: (size: Size | null) => void;
  /** All of it, instead of filling its place. */
  whole?: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => (ref.current ? feed.show(ref.current) : undefined), [feed]);
  const size = usePictureSize(ref);
  useEffect(() => onSize?.(size), [onSize, size]);
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted
      className={`absolute inset-0 h-full w-full ${
        whole
          ? "bg-black object-contain"
          : // Where a picture loses its top and bottom, the face stays.
            "object-cover object-[50%_30%]"
      }`}
      style={mirrored ? { transform: "scaleX(-1)" } : undefined}
    />
  );
}

type TileItem = CallTile & {
  person: PresenceUser;
  feed: VideoFeed | undefined;
  /** It rings in a window of theirs. */
  rings?: boolean;
};

const NO_ONE: ReadonlySet<string> = new Set();

/** The row that leads to the other pages of a call, with the gap above it. */
const PAGES_HEIGHT = 46;

/** What one chose to see in a room. */
type View = { picked: string | null; wantedPage: number };
const FIRST_VIEW: View = { picked: null, wantedPage: 0 };

/** Who is large by speaking, or was the last one who did. */
function useSpeaker(speaking: ReadonlySet<string>, here: readonly string[]) {
  const [speaker, setSpeaker] = useState<string | null>(null);
  const [watch] = useState(() => watchSpeakers(setSpeaker));
  const ids = here.join(" ");
  useEffect(() => {
    watch.look(speaking, ids.split(" "));
    return watch.stop;
  }, [watch, speaking, ids]);
  return speaker;
}

/** A call in a conversation shows above its messages, or over them. */
export type InTalk = {
  /** Who hasn't answered yet, and whether it rings where they see it. */
  waiting: Array<{ person: PresenceUser; rings: boolean }>;
  /** Over the messages. */
  large: boolean;
  onResize: () => void;
  /** Told whether the two in it see each other. */
  onPair?: (isPair: boolean) => void;
  /** Something to tell whoever is in it, above the buttons. */
  note?: ReactNode;
};

/** One of two who see each other. */
type InPair = {
  /** The small picture over the other one, which can be moved. */
  small: boolean;
  /** All of the picture shows, with dark sides. */
  whole: boolean;
  /** Their name is out of the way while nobody does anything. */
  named: boolean;
  corner: Corner;
  onCorner: (corner: Corner) => void;
  onSwap: () => void;
};

function Tile({
  item: { id, person, feed, waiting = false, rings = false },
  isMe,
  talking,
  turn,
  large,
  small,
  place,
  mirrored,
  onPick,
  onSize,
  pair,
}: {
  item: TileItem;
  isMe: boolean;
  talking: boolean;
  /** Their place among the raised hands, from 1; 0 with the hand down. */
  turn: number;
  /** The one in front of the others. */
  large: boolean;
  /** Beside a large one, in the row of a call above its messages. */
  small: boolean;
  /** Where it stands; without it, that row places it. */
  place?: Placed<TileItem>;
  mirrored: boolean;
  /** Brings it to the front, or back into the row. */
  onPick: () => void;
  /** Told how large their picture is that comes in. */
  onSize: (id: string, size: Size | null) => void;
  pair?: InPair;
}) {
  const box = useRef<HTMLDivElement>(null);
  const tellSize = useCallback(
    (size: Size | null) => onSize(id, size),
    [onSize, id],
  );
  const screen = feed?.kind === "screen";
  /** Too low for the picture and the name below each other in the middle. */
  const tight = !!place && place.height < 90;
  const avatar = place
    ? Math.round(Math.min(112, Math.max(28, place.height * 0.4)))
    : large
      ? 112
      : small
        ? 44
        : 64;
  return (
    <div
      ref={box}
      data-small-picture={pair?.small || undefined}
      className={`group flex items-center justify-center overflow-hidden bg-[var(--pc-side)] ${
        !pair
          ? "rounded-2xl"
          : pair.small
            ? "z-10 rounded-xl shadow-[0_4px_20px_rgb(0_0_0/0.5)] outline-1 -outline-offset-1 outline-white/25"
            : ""
      } ${
        place
          ? "absolute transition-[left,top,width,height,translate] duration-200 ease-out motion-reduce:transition-none!"
          : large
            ? "relative min-h-0 w-full flex-1"
            : "relative aspect-video w-full"
      } ${talking && feed && !screen && (!pair || pair.small) ? "ring-2 ring-[var(--pc-teal)]" : ""} ${waiting ? "opacity-60" : ""}`}
      style={{
        background: `radial-gradient(80% 90% at 50% 30%, color-mix(in oklab, ${person.avatarColor ?? "#7a7290"} 24%, #211c2e), #1d1829)`,
        ...(place && {
          left: place.left,
          top: place.top,
          width: place.width,
          height: place.height,
        }),
      }}
    >
      {feed ? (
        <Picture
          feed={feed}
          mirrored={mirrored}
          onSize={tellSize}
          whole={pair?.whole}
        />
      ) : (
        <span
          className={`${rings ? "pc-ringing rounded-full" : ""} ${tight ? "mb-6" : ""}`}
        >
          <Avatar
            userId={person.userId}
            name={person.userName}
            color={person.avatarColor}
            size={avatar}
            speaking={talking}
          />
        </span>
      )}
      {pair ? (
        pair.small && (
          <SmallPictureButton
            name={isMe ? "your picture" : person.userName}
            corner={pair.corner}
            onCorner={pair.onCorner}
            onSwap={pair.onSwap}
          />
        )
      ) : (
        <button
          type="button"
          onClick={onPick}
          aria-label={`${large ? "Show all" : "Enlarge"}: ${person.userName}${screen ? "'s screen" : ""}`}
          className="absolute inset-0 cursor-pointer"
        />
      )}
      {turn > 0 && !screen && (
        <span
          role="img"
          aria-label={`Hand raised, number ${turn}`}
          className={`pointer-events-none absolute left-2 flex items-center gap-1 rounded-full bg-[var(--pc-amber)] px-2 py-0.5 text-[14px] font-bold text-[var(--pc-amber-ink)] ${pair && !pair.small ? "top-14" : "top-2"}`}
        >
          <HandIcon size={16} /> {turn}
        </span>
      )}
      <span
        className={`pointer-events-none absolute flex items-center bg-black/55 font-medium ${
          !pair
            ? `rounded-md ${tight ? "bottom-1 left-1 max-w-[calc(100%-8px)] gap-1 px-1.5 text-[12px]" : "bottom-2 left-2 max-w-[calc(100%-16px)] gap-1.5 px-2 py-0.5 text-[13px]"}`
            : pair.small
              ? `bottom-1.5 left-1.5 rounded-full p-1 ${person.muted ? "" : "sr-only"}`
              : // The menu is on the other side.
                `left-3 top-4 max-w-[max(72px,calc(100%-264px))] gap-1.5 rounded-full px-3 py-1 text-[14px] transition-opacity duration-200 max-md:top-3! ${pair.named || person.muted ? "" : "opacity-0"}`
        }`}
      >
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
        <span className={pair?.small ? "sr-only" : "truncate"}>
          {screen
            ? `${person.userName}'s screen`
            : pair && isMe
              ? "You"
              : person.userName}
        </span>
        {isMe && !pair && (
          <span className="text-[var(--pc-text-3)]">(you)</span>
        )}
        {rings && <span className="text-[var(--pc-text-2)]">ringing…</span>}
      </span>
      {feed &&
        large &&
        !pair &&
        "requestFullscreen" in document.documentElement && (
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
  const phase = call?.phase ?? "idle";
  const joined = phase === "connected" || phase === "reconnecting";
  const { recordings, refresh } = useRecordings(
    inTalk ? null : channel.id,
    joined,
  );
  const [listed, setListed] = useState(false);
  const [settingUp, setSettingUp] = useState(false);
  const { mirror, joinMic, layout, tiles: most } = useVoiceOptions();
  const [arranging, setArranging] = useState(false);
  const layoutButton = useRef<HTMLDivElement>(null);
  const [stage, size] = useSize();
  const [starting, setStarting] = useState(false);
  const running = recordings.items.find((r) => r.state === "RECORDING");
  const [answering, setAnswering] = useState(false);
  const answerTo = (id: string, agreed: boolean) => {
    if (answering) return;
    setAnswering(true);
    void api
      .agreeToRecording(serverId, id, me.id, voice.windowId, agreed)
      .catch((e: Error) => onError(plainError(e, "send your answer")))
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
      .catch((e: Error) =>
        onError(
          plainError(e, running ? "stop the recording" : "start the recording"),
        ),
      )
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
  // For each room: the stage stays when one goes from one to the next and back.
  const [views, setViews] = useState<ReadonlyMap<string, View>>(new Map());
  const view = views.get(channel.id) ?? FIRST_VIEW;
  const { picked, wantedPage } = view;
  const see = (next: Partial<View>) =>
    setViews(new Map(views).set(channel.id, { ...view, ...next }));
  const setWantedPage = (page: number) => see({ wantedPage: page });
  // Kept while one of the two turns the camera off and on again.
  const [pairView, setPairView] = useState(FIRST_PAIR_VIEW);
  const seePair = (change: Partial<PairView>) =>
    setPairView({ ...pairView, ...change });
  const [pictures, setPictures] = useState<ReadonlyMap<string, Size>>(
    new Map(),
  );
  const seeSize = useCallback((id: string, size: Size | null) => {
    if (!size) return;
    setPictures((all) => {
      const was = all.get(id);
      // The same picture comes in several sizes; only its shape matters.
      const isSame =
        was &&
        Math.abs(was.width / was.height - size.width / size.height) < 0.02;
      return isSame ? all : new Map(all).set(id, size);
    });
  }, []);
  const area = useRef<HTMLDivElement>(null);
  const [lower, lowerSize] = useSize();
  const [buttons, buttonsSize] = useSize();
  // Agreed before, and back in the call: without its microphone ready, the
  // recording would miss the first words.
  const recordsMe =
    phase === "connected" && !!call?.canTalk && running?.agreed === true;
  const standBy = useRef(onAgree);
  useEffect(() => {
    standBy.current = onAgree;
  });
  const isCallHere = !!call;
  useEffect(() => {
    // While one looks into another room, the call goes on as it was.
    if (isCallHere) standBy.current(recordsMe);
  }, [isCallHere, recordsMe]);
  const feeds = joined ? (call?.videos ?? []) : [];
  const speaking = joined && call ? call.speaking : NO_ONE;
  // Above the messages a call is a small row, whatever the layout.
  const row = !!inTalk && !inTalk.large;
  const choice: Choice = {
    // Before one joins there is nobody to follow: everyone who is there shows.
    layout: joined ? layout : "auto",
    tiles: most,
  };
  // Screens come before the people, so they are always on the first page.
  const screens: TileItem[] = people.flatMap((person) =>
    feeds
      .filter((f) => f.kind === "screen" && f.userId === person.userId)
      .map((feed) => ({
        id: feed.id,
        userId: person.userId,
        screen: true,
        video: true,
        mine: feed.mine,
        person,
        feed,
      })),
  );
  const tileOf = (person: PresenceUser): TileItem => {
    const { userId } = person;
    const feed = feeds.find((f) => f.kind === "camera" && f.userId === userId);
    const mine = userId === me.id;
    return {
      id: userId,
      userId,
      screen: false,
      video: !!feed,
      mine,
      person,
      feed,
    };
  };
  const shown = [
    ...screens,
    ...people.map(tileOf),
    ...(inTalk?.waiting ?? []).map(({ person, rings }) => ({
      ...tileOf(person),
      waiting: true,
      rings,
    })),
  ];
  const seatable = shown.filter((item) => !item.screen && !item.waiting);
  const speaker = useSpeaker(
    speaking,
    seatable.filter((item) => !item.mine).map((item) => item.id),
  );
  // The whole height decides whether there is a row for the pages. If what is
  // left did, a strip that moves to the side could bring it and take it forever.
  const whole = planOf(shown, choice, picked, speaker, size);
  const standing = shown.length - (whole.large === undefined ? 0 : 1);
  const hasPages = whole.perPage > 0 && standing > whole.perPage;
  const space = hasPages
    ? { ...size, height: Math.max(0, size.height - PAGES_HEIGHT) }
    : size;
  const plan = planOf(shown, choice, picked, speaker, space);
  const [seats, setSeats] = useState(NO_SEATS);
  const wanted = new Set([...speaking, ...hands]);
  const seated = seat(
    seats,
    seatable.map((item) => item.id),
    wanted,
    me.id,
    row
      ? PAGE_SIZE - screens.length
      : seatsBeside(
          seats,
          Math.max(
            0,
            (plan.perPage || most) -
              screens.filter((item) => item.id !== plan.large).length,
          ),
          plan.large,
          wanted,
        ),
  );
  if (seated !== seats) setSeats(seated);
  const seatOf = (id: string) => turnOf(id) || hands.length + 1;
  const tiles: TileItem[] = [
    ...screens,
    ...seated.order
      .flatMap((id) => seatable.find((item) => item.id === id) ?? [])
      // Whoever wants to speak comes first, in their order.
      .sort((a, b) => seatOf(a.id) - seatOf(b.id)),
    ...shown.filter((item) => item.waiting),
  ];
  // In the row, someone else's screen comes to the front by itself.
  const front = row ? frontOf(tiles, "auto", picked, null) : undefined;
  const inRow = pageOf(
    tiles.filter((item) => item !== front),
    wantedPage,
    PAGE_SIZE,
  );
  const onStage = placesOf(plan, tiles, wantedPage, space);
  const { page, pages } = row ? inRow : onStage;
  const drawn = new Set(onStage.places.map(({ tile: { id } }) => id));
  /** Of those who aren't on the stage now. */
  const unseen = (is: (userId: string) => boolean) =>
    namesOf(
      people
        .filter((p) => p.userId !== me.id && !drawn.has(p.userId))
        .filter((p) => is(p.userId))
        .map((p) => p.userName),
    );
  const pair = pairOf(tiles, choice.layout);
  const heard = unseen((id) => speaking.has(id));
  const raised = unseen((id) => turnOf(id) > 0);
  const mayArrange = joined && !row;
  if (arranging && !mayArrange) setArranging(false);
  if (reacting && !joined) setReacting(false);
  /** A choice of layout is to be seen, and counts in every room: it lets go of
   *  what was picked in any. */
  const showLayout = () => setViews(new Map());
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
  const pagesRow = pages > 1 && !front && (
    <div
      className={`flex items-center gap-3 ${row ? "shrink-0" : "absolute inset-x-0 bottom-0 justify-center"}`}
    >
      {!row && (
        <PageButton back page={page} pages={pages} onPage={setWantedPage} />
      )}
      <p aria-live="polite" className="text-[14px] text-[var(--pc-text-2)]">
        Page {page + 1} of {pages}
      </p>
      {!row && <PageButton page={page} pages={pages} onPage={setWantedPage} />}
    </div>
  );
  const problem =
    (call?.videoProblem !== call?.cameraWarning ? call?.videoProblem : null) ??
    call?.routeProblem;
  const isPair = !!pair;
  const fullScreen = useFullScreen(area, isPair);
  // What is to be read, answered or chosen isn't taken away.
  const holds =
    phase === "reconnecting" ||
    reacting ||
    arranging ||
    settingUp ||
    listed ||
    asksToShare ||
    !!problem ||
    !!call?.silenced ||
    !!inTalk?.note ||
    // The header says it too, but not on the whole screen.
    (!!running && (running.agreed === null || fullScreen.isFull)) ||
    // That one's own microphone is off, the small picture says too.
    (!!call && callWarnings(call, muted).some((line) => !line.hint));
  const over = useOverlay(area, isPair, holds);
  const { onPair } = inTalk ?? {};
  useEffect(() => onPair?.(isPair), [onPair, isPair]);
  const covered = coveredBy(
    { width: buttonsSize.width, height: lowerSize.height },
    {
      names: over.shown || !!pair?.theirs.person.muted,
      buttons: over.shown,
    },
    size,
  );
  const paired = pair ? placesOfPair(tiles, pairView, size, covered) : [];
  const isWhole = (place: Placed<TileItem>) =>
    showsWhole(pictures.get(place.tile.id) ?? null, place, pairView.whole);
  /** The one the menu speaks of. */
  const main =
    paired.find((place) => place.large) ??
    paired.find((place) => !place.tile.mine);
  const tile = (
    item: TileItem,
    large: boolean,
    place?: Placed<TileItem>,
    inPair?: InPair,
  ) => (
    <Tile
      onSize={seeSize}
      pair={inPair}
      key={item.id}
      item={item}
      isMe={item.person.userId === me.id}
      talking={joined && !!call?.speaking.has(item.person.userId)}
      turn={turnOf(item.person.userId)}
      large={large}
      small={!!front && !large}
      place={place}
      // One's own camera like a mirror, as everyone is used to; what the one
      // on the back sees isn't oneself.
      mirrored={
        mirror &&
        !!item.feed?.mine &&
        item.feed.kind === "camera" &&
        !call?.backCamera
      }
      onPick={() => see({ picked: pickAfter(picked, { id: item.id, large }) })}
    />
  );
  const note =
    available === false
      ? "Voice isn't set up here yet. Ask whoever looks after your workspace."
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
          ? "pc-low flex-1"
          : inTalk.large
            ? "pc-low absolute inset-x-0 bottom-0 top-14 z-30"
            : "relative h-[clamp(280px,46%,520px)] shrink-0 border-b border-black/30"
      }`}
      aria-label={
        inTalk ? `Call with ${channel.name}` : `Voice room ${channel.name}`
      }
    >
      {inTalk && !pair && (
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
        <header className="pc-head flex h-14 shrink-0 items-center gap-3 max-md:gap-2! border-b border-black/30 px-4 max-md:px-2!">
          {onOpenNav && <MenuButton onClick={onOpenNav} />}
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
        ref={area}
        {...over.on}
        className={`relative flex min-h-0 flex-1 flex-col items-center justify-center ${
          pair
            ? "overflow-hidden bg-black"
            : `max-md:p-3! ${inTalk ? "gap-3 p-4" : "gap-5 p-6"}`
        }`}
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
            {row && !pair ? (
              <>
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
                        : // As large as the height allows, side by side.
                          "pc-scroll flex min-h-0 w-full min-w-0 flex-1 items-center justify-center-safe gap-3 self-stretch overflow-x-auto *:h-full! *:max-h-60! *:w-auto! *:shrink-0"
                    }
                  >
                    {inRow.items.map((item) => tile(item, false))}
                  </div>
                  <PageButton
                    page={page}
                    pages={pages}
                    onPage={setWantedPage}
                  />
                </div>
              </>
            ) : (
              <div ref={stage} className="relative min-h-0 w-full flex-1">
                {!pair && pagesRow}
                {size.width > 0 &&
                  size.height > 0 &&
                  (pair
                    ? paired.map((place) =>
                        tile(place.tile, place.large, place, {
                          small: !place.large && !pairView.halves,
                          whole:
                            (place.large || pairView.halves) && isWhole(place),
                          named: over.shown,
                          corner: pairView.corner,
                          onCorner: (corner) => seePair({ corner }),
                          onSwap: () => seePair({ swapped: !pairView.swapped }),
                        }),
                      )
                    : onStage.places.map((place) =>
                        tile(place.tile, place.large, place),
                      ))}
                {pair && main && (
                  <PairMenu
                    shown={over.shown}
                    view={pairView}
                    onView={seePair}
                    isUpright={size.height > size.width}
                    isWhole={isWhole(main)}
                    fullScreen={fullScreen}
                    inTalk={inTalk}
                  />
                )}
                {!pair && (heard || raised) && (
                  <p className="pointer-events-none absolute left-1/2 top-2 z-10 flex max-w-[calc(100%-16px)] -translate-x-1/2 gap-3 rounded-full bg-black/65 px-3 py-1 text-[13px] font-medium">
                    {heard && (
                      <span className="truncate">Speaking: {heard}</span>
                    )}
                    {raised && (
                      <span className="truncate">Hand raised: {raised}</span>
                    )}
                  </p>
                )}
              </div>
            )}
            {row && !pair && pagesRow}
          </div>
        )}
        <div
          ref={lower}
          data-over-picture={isPair || undefined}
          className={
            pair
              ? `absolute inset-x-0 bottom-0 z-20 flex flex-col items-center gap-3 px-4 pb-4 pt-10 transition-opacity duration-200 max-md:px-2! max-md:pb-3! ${
                  // Beside the buttons one still reaches the pictures.
                  over.shown
                    ? "pointer-events-none *:pointer-events-auto"
                    : "pointer-events-none opacity-0"
                }`
              : "contents"
          }
        >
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
          {joined && call && (
            <div
              className={
                pair
                  ? "w-full max-w-xl rounded-xl bg-black/65 empty:hidden"
                  : "contents"
              }
            >
              <CallWarnings call={call} hint />
            </div>
          )}
          {inTalk?.note}
          <div
            ref={buttons}
            className="relative flex shrink-0 flex-wrap items-center justify-center gap-3 max-md:gap-2!"
          >
            {joined && reacting && (
              <ReactionBar
                button={reactButton}
                onReact={onReact}
                onClose={() => setReacting(false)}
              />
            )}
            {arranging && mayArrange && (
              <LayoutMenu
                button={layoutButton}
                onChoose={showLayout}
                onClose={() => setArranging(false)}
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
                        call.camera
                          ? "Turn off the camera"
                          : "Turn on the camera"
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
                {mayArrange && (
                  <div ref={layoutButton}>
                    <RoundButton
                      label="Layout"
                      tone="plain"
                      pressed={arranging}
                      onClick={() => {
                        setReacting(false);
                        setArranging(!arranging);
                      }}
                    >
                      <LayoutIcon size={22} />
                    </RoundButton>
                  </div>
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
            className={`max-w-md shrink-0 text-center text-[13px] ${
              pair
                ? note
                  ? "rounded-full bg-black/60 px-3 py-1 text-white"
                  : ""
                : "min-h-5 text-[var(--pc-text-3)]"
            }`}
          >
            {note}
          </p>
        </div>
      </div>
      {settingUp && (
        <VoiceSettings
          mayTalk={mayTalk}
          onLayout={showLayout}
          onClose={() => setSettingUp(false)}
        />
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
