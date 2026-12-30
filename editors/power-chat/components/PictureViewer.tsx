/**
 * A picture over the whole screen, with the chat's other pictures beside it.
 * Zooming there zooms the picture, never the page.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { kindOf } from "../lib/file-kinds.js";
import {
  type InlineVideo,
  playing,
  stopped,
  passVideo,
} from "../lib/playback.js";
import { isHandheld } from "../lib/active.js";
import type { ChatMessage } from "../lib/api.js";
import { useChat } from "../lib/chat.js";
import {
  cachedStill,
  formatBytes,
  holdFile,
  isRisky,
  nameParts,
  saveBlob,
} from "../lib/files.js";
import { fullTime, renderMessage, stamp } from "../lib/format.js";
import type { Mentioned } from "../lib/mentions.js";
import { useNarrow } from "../lib/narrow.js";
import { paintPage } from "../lib/page-color.js";
import {
  coverScreen,
  type Drawn,
  GAP,
  runStage,
  STEP,
} from "../lib/picture-stage.js";
import { useNames } from "../lib/profiles.js";
import { stillKey } from "../lib/stills.js";
import { keyOf, type Viewed } from "../lib/viewed.js";
import { deepest, fitWhole, type Size, turned } from "../lib/zoom.js";
import { ChevronIcon, CloseIcon, MinusIcon, PlusIcon } from "./icons.js";
import {
  RiskyDownload,
  useDownload,
  useFile,
  useVideo,
} from "./MessageFiles.js";
import { PictureTools, Tool, useOwnFile, ZoomTools } from "./PictureTools.js";
import { Avatar, AuthorBadge } from "./ui.js";

/** What stays free around a picture on a computer, for the buttons. */
const FRAME = 64;
const BLACK = "#0b0910";
/** A screen this low is a phone on its side: the bars there are short. */
const LOW = 480;
/**
 * A button for whoever can't swipe or pinch. A screen reader finds it, and it
 * shows while the focus is on it, as a switch or a keyboard puts it there.
 */
const AID =
  "bg-black/70 not-focus-visible:h-px! not-focus-visible:w-px! not-focus-visible:overflow-hidden not-focus-visible:p-0! not-focus-visible:[clip-path:inset(50%)]";

export function PictureViewer({
  pictures,
  at,
  from,
  inline,
  who,
  is24h,
  onMove,
  onClose,
  onReply,
}: {
  /** The one at `at` shows; the others are to its sides. */
  pictures: Viewed[];
  at: number;
  /** What it was opened with, which gets the focus back. */
  from: HTMLElement;
  inline?: InlineVideo;
  /** The person looking, as @mentions read them. */
  who: Mentioned;
  is24h: boolean;
  onMove: (to: Viewed) => void;
  onClose: () => void;
  /** Null where they can't write. */
  onReply: ((message: ChatMessage) => void) | null;
}) {
  const { message, file } = pictures[at];
  const video = kindOf(file) === "video";
  const key = keyOf(pictures[at]);
  const nameOf = useNames();
  const narrow = useNarrow();
  /** Fingers do here what buttons do on a computer. */
  const [touch] = useState(isHandheld);
  const [bars, setBars] = useState(true);
  const [note, say] = useNote();
  /** By how much a picture was turned, and its size as the browser found it. */
  const [turns, setTurns] = useState<Record<string, number>>({});
  const [sizes, setSizes] = useState<Record<string, Size>>({});
  const [zoom, setZoom] = useState(1);
  const [screen, setScreen] = useState<Size>(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));

  /** Under the picture on a phone held upright; else all are in the top bar. */
  const stacked = narrow && screen.height >= LOW;
  // On a computer the bars always show, so the picture keeps clear of them,
  // however high the words under it make the lower one.
  const [edges, setEdges] = useState({ top: 0, bottom: 0 });
  const frame = touch ? 0 : FRAME;
  const room = {
    width: screen.width - 2 * frame,
    height:
      screen.height -
      2 * (touch ? 0 : Math.max(FRAME, edges.top, edges.bottom)),
  };

  const layoutOf = (viewed: Viewed) => {
    const name = keyOf(viewed);
    const { width, height } = viewed.file;
    const turn = turns[name] ?? 0;
    const size = sizes[name] ?? { width: width || 800, height: height || 600 };
    // On a phone, which one holds close, a small picture is shown larger.
    const fit = (picture: Size) => fitWhole(picture, room, touch ? 2 : 1);
    const picture = turned(size, turn);
    const shown = fit(picture);
    const flat = fit(size);
    const scale = shown.width / turned(flat, turn).width;
    return { turn, picture, shown, flat, scale };
  };
  const { picture, shown, scale } = layoutOf(pictures[at]);
  const scene = {
    picture,
    shown,
    screen,
    room,
    before: at > 0,
    after: at < pictures.length - 1,
  };

  const root = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const stage = useRef<ReturnType<typeof runStage>>(null);
  const drawn = useRef<Drawn>(null);
  useLayoutEffect(() => {
    drawn.current = {
      scene,
      video,
      scale,
      onClose,
      onGo: (step) => onMove(pictures[at + step]),
      onTap: () => !video && setBars((on) => !on),
      onZoom: (zoom) => !touch && setZoom(zoom),
    };
  });
  useLayoutEffect(() => {
    if (!root.current || !surface.current) return;
    const { current: view } = root;
    const running = runStage(view, surface.current, () => drawn.current!);
    stage.current = running;
    const uncover = coverScreen(view);
    const measure = new ResizeObserver(() =>
      setScreen({ width: view.clientWidth, height: view.clientHeight }),
    );
    measure.observe(view);
    return () => {
      running.end();
      uncover();
      measure.disconnect();
    };
  }, []);
  useLayoutEffect(() => stage.current?.arrive(), [key]);
  useLayoutEffect(
    () => stage.current?.settle(),
    [screen.width, screen.height, shown.width, shown.height],
  );
  // As a layout effect it ends before the chat gives the page its color back.
  useLayoutEffect(() => (narrow ? paintPage(BLACK) : undefined), [narrow]);
  useEffect(() => {
    root.current?.focus({ preventScroll: true });
    return () => from.focus({ preventScroll: true });
  }, [from]);
  useLayoutEffect(() => {
    const now = {
      top: top.current?.offsetHeight ?? 0,
      bottom: bottom.current?.offsetHeight ?? 0,
    };
    if (now.top !== edges.top || now.bottom !== edges.bottom) setEdges(now);
    // What had the focus may be gone, as a button is that fits only some
    // pictures: the keys then go on working here, not on the page behind.
    if (document.activeElement === document.body)
      root.current?.focus({ preventScroll: true });
  });

  // A video plays without all of its bytes. Only a phone needs them ahead, to share it.
  const ahead = touch || !video;
  const { own, error: missed } = useOwnFile(message, file, ahead);
  const { busy, failed, download } = useDownload(message, file);
  useEffect(() => {
    if (!failed) return;
    const { of, fileName, error } = failed;
    say(of === key ? error : `${fileName}: ${error}`);
  }, [failed, say]);
  const risky = isRisky(file.fileName);
  const [asking, setAsking] = useState(false);
  const save = () => {
    if (own) return saveBlob(own, file.fileName);
    say("Downloading…");
    void download();
  };

  const author = nameOf(message.authorId, message.authorName);
  const several = pictures.length > 1;
  const count = `${at + 1} of ${pictures.length}`;
  // Cut in its middle where the line is short: what kind of file it is, and
  // how large, stays in sight.
  const [start, ending] = nameParts(file.fileName);
  const about = (
    <span className="flex min-w-0">
      <span className="truncate">{start}</span>
      <span className="shrink-0 whitespace-pre">
        {ending} · {formatBytes(file.sizeBytes)}
      </span>
    </span>
  );
  const tools = (
    <>
      {!touch && !video && (
        <ZoomTools
          zoom={zoom}
          most={deepest(scene)}
          own={picture.width / shown.width}
          onZoomBy={(by) => stage.current?.zoomBy(by)}
          onZoomTo={(to) => stage.current?.zoomTo(to)}
        />
      )}
      <PictureTools
        own={own}
        waits={!own && (busy || (ahead && !missed))}
        risky={risky}
        touch={touch}
        onDownload={() => (risky ? setAsking(true) : save())}
        onTurn={
          video
            ? null
            : () => {
                setTurns((all) => ({ ...all, [key]: (all[key] ?? 0) + 90 }));
                stage.current?.zoomTo(1);
              }
        }
        onReply={onReply && (() => onReply(message))}
        onSay={say}
      />
    </>
  );
  const aid = touch && !video ? AID : "bg-black/70";
  const bar = `absolute inset-x-0 z-10 bg-[#0b0910]/85 px-[max(10px,env(safe-area-inset-left),env(safe-area-inset-right))] transition-opacity duration-200 ${bars || video ? "" : "pointer-events-none opacity-0"}`;

  return (
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={`${file.fileName}, from ${author}`}
      tabIndex={-1}
      // On a laptop with a touchscreen, a tap may have hidden the bars.
      onPointerMove={(e) => e.pointerType === "mouse" && setBars(true)}
      className="pc-viewer fixed inset-0 z-[60] origin-top-left select-none overflow-hidden outline-none!"
    >
      <div
        className="pc-viewer-fades absolute inset-0"
        style={{ background: BLACK }}
      />
      <div ref={surface} className="absolute inset-0">
        <div data-track className="pc-viewer-track absolute inset-0">
          {pictures.slice(Math.max(0, at - 1), at + 2).map((viewed, i) => (
            <Slide
              key={keyOf(viewed)}
              viewed={viewed}
              inline={inline?.key === keyOf(viewed) ? inline : undefined}
              aside={i - Math.min(at, 1)}
              layout={layoutOf(viewed)}
              edges={edges}
              zoomed={zoom > 1}
              onSize={(size) =>
                setSizes((all) => ({ ...all, [keyOf(viewed)]: size }))
              }
            />
          ))}
        </div>
      </div>

      <div className="pc-viewer-fades" onFocus={() => setBars(true)}>
        <div
          ref={top}
          className={`${bar} top-0 flex items-center gap-2 pt-[max(8px,env(safe-area-inset-top))] pb-2`}
        >
          {!narrow && (
            <Avatar
              userId={message.authorId}
              name={author}
              color={message.authorColor}
              size={36}
            />
          )}
          <div className="min-w-0 flex-1 px-1">
            <p className="flex items-baseline gap-2 text-[15px] leading-tight font-semibold">
              <span className="truncate">{author}</span>
              <AuthorBadge authorId={message.authorId} messageId={message.id} />
            </p>
            <p className="flex text-[12.5px] whitespace-pre text-white/70">
              <time
                dateTime={message.createdAt}
                title={fullTime(message.createdAt, is24h)}
                className="shrink-0"
              >
                {stamp(message.createdAt, is24h)}
              </time>
              {!stacked && " · "}
              {!stacked && about}
            </p>
          </div>
          {several && (
            <span className="shrink-0 px-2 text-[13px] text-white/70">
              {count}
            </span>
          )}
          {!stacked && tools}
          <Tool label="Close" onClick={onClose}>
            <CloseIcon size={24} />
          </Tool>
        </div>
        {several && (
          <>
            {(!video || scene.before) && (
              <Tool
                label="Previous attachment"
                disabled={!scene.before}
                onClick={() => stage.current?.go(-1)}
                className={`absolute top-1/2 left-2 z-10 -mt-6 ${aid}`}
              >
                <ChevronIcon size={26} className="rotate-90" />
              </Tool>
            )}
            {(!video || scene.after) && (
              <Tool
                label="Next attachment"
                disabled={!scene.after}
                onClick={() => stage.current?.go(1)}
                className={`absolute top-1/2 right-2 z-10 -mt-6 ${aid}`}
              >
                <ChevronIcon size={26} className="-rotate-90" />
              </Tool>
            )}
          </>
        )}
        {touch && !video && (
          <>
            <Tool
              label="Zoom out"
              onClick={() => stage.current?.zoomBy(1 / STEP)}
              className={`absolute top-20 left-1/2 z-10 -ml-12 ${AID}`}
            >
              <MinusIcon size={22} />
            </Tool>
            <Tool
              label="Zoom in"
              onClick={() => stage.current?.zoomBy(STEP)}
              className={`absolute top-20 left-1/2 z-10 ${AID}`}
            >
              <PlusIcon size={22} />
            </Tool>
          </>
        )}
        {(stacked || message.content) && (
          <div
            ref={bottom}
            className={`${bar} bottom-0 pt-2 pb-[max(8px,env(safe-area-inset-bottom))]`}
          >
            {message.content && (
              <div
                className={`pc-message-text pc-scroll mx-auto w-fit max-w-[680px] touch-pan-y overflow-y-auto px-2 text-[15px] ${stacked && screen.height >= 640 ? "max-h-[6.2em]" : "max-h-[3em]"}`}
              >
                {renderMessage(message.content, who)}
              </div>
            )}
            {stacked && (
              <>
                <p className="mx-auto mt-1 w-fit max-w-full px-2 text-[12.5px] text-white/60">
                  {about}
                </p>
                <div className="mt-1 flex flex-wrap items-center justify-around">
                  {tools}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <p role="status" className="sr-only">
        {several && `${count}, ${file.fileName}`}
      </p>
      <div
        role="status"
        className="pointer-events-none absolute inset-x-0 bottom-[22%] z-20 flex justify-center px-6"
      >
        {note && (
          <p className="rounded-full bg-black/80 px-4 py-2 text-[14px]">
            {note}
          </p>
        )}
      </div>
      {asking && (
        <RiskyDownload
          message={message}
          file={file}
          onClose={() => setAsking(false)}
          onDownload={save}
        />
      )}
    </div>
  );
}

/** A picture, in the middle of the screen or beside it. */
function Slide({
  viewed: { message, file },
  inline,
  aside,
  layout: { flat, scale, turn },
  edges,
  zoomed,
  onSize,
}: {
  viewed: Viewed;
  inline?: InlineVideo;
  /** 0 in the middle, -1 for the one before, and 1 for the next. */
  aside: number;
  layout: { flat: Size; scale: number; turn: number };
  edges: { top: number; bottom: number };
  zoomed: boolean;
  onSize: (size: Size) => void;
}) {
  const video = kindOf(file) === "video";
  const picture = useFile(message, file, !video);
  const film = useVideo(message, file, video && !aside);
  const { url, error, percent } = video ? film : picture;
  const { api, features } = useChat();
  const path = features?.filesPath;
  // What the chat showed of it stands here until all of it has arrived.
  const still =
    video && path
      ? cachedStill(stillKey(api.fileUrl(path, message.id, file.id), file))
      : undefined;
  const player = useRef<HTMLVideoElement>(null);
  // Not for each address: a new one for the same video leaves it playing.
  const playable = !!url;
  useLayoutEffect(() => {
    const current = player.current;
    if (!current) return;
    inline?.ready();
    const small = inline?.player.current;
    if (small) passVideo(small, current);
    return () => {
      current.pause();
      stopped(current);
      const back = inline?.player.current;
      if (back && current.readyState) passVideo(current, back);
    };
  }, [playable, aside, inline]);
  const [broken, setBroken] = useState(false);
  useEffect(() => holdFile(file.ref), [file.ref]);
  const place = aside
    ? `translate(0px, 0px) scale(${scale})`
    : `translate(var(--pc-x), var(--pc-y)) scale(calc(var(--pc-zoom) * ${scale}))`;
  const look = {
    "data-shown": aside ? undefined : "",
    className: `pc-viewer-picture shrink-0 ${zoomed ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"}`,
    style: {
      ...flat,
      maxWidth: "none",
      transform: `${place} rotate(${turn}deg)`,
    },
  };
  const problem = error ?? (broken ? "This file can't be shown." : null);
  return (
    <div
      aria-hidden={aside !== 0}
      className="absolute inset-0 flex items-center justify-center"
      style={{
        transform: `translateX(calc(${aside * 100}% + ${aside * GAP}px))`,
      }}
    >
      {video && aside ? null : url && !broken && video ? (
        <div
          className="absolute inset-x-0 flex items-center justify-center"
          style={{ top: edges.top, bottom: edges.bottom }}
        >
          <video
            ref={player}
            src={url}
            poster={still?.url}
            aria-label={file.fileName}
            controls
            onPlay={(e) => playing(e.currentTarget)}
            autoPlay
            playsInline
            className="max-h-full w-full object-contain"
            onLoadedMetadata={(e) => film.resume(e.currentTarget)}
            onError={({ currentTarget: element }) => {
              // Paused by someone, it stays so with a new address.
              if (element.paused && element.readyState)
                element.autoplay = false;
              void film
                .retry(element)
                .then((again) => again || setBroken(true));
            }}
          />
        </div>
      ) : video && !problem ? (
        <div
          role="status"
          className="absolute inset-x-0 flex items-center justify-center"
          style={{ top: edges.top, bottom: edges.bottom }}
        >
          {still && (
            <img
              src={still.url}
              alt=""
              className="absolute inset-0 h-full w-full object-contain opacity-60"
            />
          )}
          <span className="relative rounded-full bg-black/80 px-4 py-2 text-[14px] text-white">
            Loading the video…{percent !== undefined && ` ${percent}%`}
          </span>
        </div>
      ) : url && !broken ? (
        <img
          {...look}
          src={url}
          alt={file.fileName}
          draggable={false}
          onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
            if (naturalWidth && naturalHeight)
              onSize({ width: naturalWidth, height: naturalHeight });
          }}
          onError={() => setBroken(true)}
        />
      ) : (
        <div {...look}>
          <p
            className={`flex h-full items-center justify-center rounded-lg bg-white/5 p-6 text-center text-[14px] text-white/70 ${problem ? "" : "pc-shimmer"}`}
          >
            {problem}
          </p>
        </div>
      )}
    </div>
  );
}

/** A word on how something went, for a moment. */
function useNote() {
  const [note, setNote] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const say = useCallback((text: string) => {
    setNote(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setNote(null), 2200);
  }, []);
  return [note, say] as const;
}
