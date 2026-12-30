/** The files of a message: pictures, video, audio and other files. */
import {
  createContext,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { type Attachment, ChatApiError, type ChatMessage } from "../lib/api.js";
import { useChat } from "../lib/chat.js";
import { OpenFile, useBytes } from "../lib/file-bytes.js";
import {
  canOpen,
  inGallery,
  kindOf,
  showsInside,
  typeToDraw,
} from "../lib/file-kinds.js";
import { roomFor, useFold } from "../lib/file-room.js";
// Not when it is needed: what opens files large would fail with it.
import { Hopeless, readFile } from "../lib/file-reader.js";
import {
  extensionOf,
  fileUrl,
  fitBox,
  formatBytes,
  hasFile,
  holdFile,
  isAudio,
  isRisky,
  saveBlob,
  type Still,
} from "../lib/files.js";
import {
  drawStill,
  movesForever,
  playWhenBack,
  restLater,
} from "../lib/gif-rest.js";
import { filmAddress, forgetFilm, loadedUntil } from "../lib/films.js";
import { loadAgain } from "../lib/load-part.js";
import { onPhone } from "../lib/on-phone.js";
import { toTake } from "../lib/page-theme.js";
import {
  type InlineVideo,
  playing,
  requestPlay,
  stopped,
} from "../lib/playback.js";
import { clock } from "../lib/recordings.js";
import { stillFor, stillKey } from "../lib/stills.js";
import { keyOf } from "../lib/viewed.js";
import type { FileBox } from "./FileBox.js";
import { VideoControls } from "./VideoControls.js";
import {
  StopIcon,
  DownloadIcon,
  ExpandIcon,
  FileIcon,
  PlayIcon,
} from "./icons.js";
import { GhostButton, IconButton, Modal, PrimaryButton } from "./ui.js";

/** Shows a picture over the whole screen; `from` is what one opened it with. */
export const OpenPicture = createContext<
  | ((
      message: ChatMessage,
      file: Attachment,
      from: HTMLElement,
      inline?: InlineVideo,
    ) => void)
  | null
>(null);

/** So far outside of what shows, a file loads: it is there when it comes. */
const AHEAD_PX = 600;
/** And so far, a picture lets go of its file again. */
const FAR_PX = 4000;

const loadVideoFrame = () => import("../lib/video-frame.js");

/**
 * Watches whether an element is within `px` of what shows. A margin counts
 * from the element that scrolls: from the window, it would end at the edge of
 * the list, and nothing would load before it is seen.
 */
function watchNear(el: Element, px: number, tell: (near: boolean) => void) {
  const observer = new IntersectionObserver(
    (entries) => {
      const last = entries.at(-1);
      if (last) tell(last.isIntersecting);
    },
    { root: el.closest(".pc-scroll"), rootMargin: `${px}px 0px` },
  );
  observer.observe(el);
  return () => observer.disconnect();
}

/** Whether an element is near the screen; once true, it stays true. */
export function useSeen<T extends Element>() {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    return watchNear(el, AHEAD_PX, (near) => near && setSeen(true));
  }, [seen]);
  return [ref, seen] as const;
}

/** The same, until the element is far away again. Another may take its place. */
export function useNear<T extends Element>() {
  const [el, ref] = useState<T | null>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!el) return;
    return watchNear(el, near ? FAR_PX : AHEAD_PX, (is) => {
      if (is !== near) setNear(is);
    });
  }, [el, near]);
  return [ref, near] as const;
}

async function displayUrl(
  blob: Blob,
  file: Pick<Attachment, "mimeType" | "fileName">,
) {
  const type = typeToDraw(file);
  const typed = blob.slice(0, blob.size, type);
  if (type !== "image/svg+xml") return URL.createObjectURL(typed);
  // As in FileDialog, check the drawing first and keep it off the app's origin.
  await readFile(
    { file: blob, name: file.fileName, as: "drawing" },
    { first: true },
  );
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(typed);
  });
}

/**
 * The object URL of a file once it should load, with its state. After an
 * error, another object as `load` tries again.
 */
export function useFile(
  message: ChatMessage,
  file: Attachment,
  load: boolean | object | undefined,
): { url?: string; error?: string; percent?: number } {
  const { api, features } = useChat();
  const { id, ref, fileName, mimeType } = file;
  const path = features?.filesPath;
  const video = kindOf(file) === "video";
  const of = `${message.id}/${id}`;
  const [state, setState] = useState<{
    of: string;
    percent?: number;
    url?: string;
    error?: string;
  }>({ of });
  useEffect(() => {
    if (!load || !path) return;
    const controller = new AbortController();
    const named = { fileName, mimeType };
    // Its bytes stay while it shows, whatever else loads.
    const key = typeToDraw(named) === "image/svg+xml" ? `drawing:${ref}` : ref;
    const letGo = holdFile(key);
    fileUrl(
      key,
      (signal, report) =>
        api.fetchFile(path, message.id, id, signal, undefined, report),
      (blob) => displayUrl(blob, named),
      video
        ? {
            signal: controller.signal,
            progress: (percent) => setState({ of, percent }),
          }
        : undefined,
    )
      .then((url) => !controller.signal.aborted && setState({ of, url }))
      .catch((e: Error) => {
        // Without a connection, a browser has only its own words for it.
        const error =
          e instanceof ChatApiError || e instanceof Hopeless
            ? e.message
            : "The file couldn't be loaded.";
        if (!controller.signal.aborted) setState({ of, error });
      });
    return () => {
      controller.abort();
      letGo();
      // The address may be gone when this shows again: it asks anew.
      setState({ of });
    };
  }, [api, path, id, ref, fileName, mimeType, video, message.id, of, load]);
  // Whoever asks for another file now doesn't get the one before, while
  // theirs loads.
  return state.of === of ? state : NOTHING_YET;
}
const NOTHING_YET = {};

/**
 * Where to play a video from. The server gives an address that a player loads
 * piece by piece, so it starts at once. Without one, and for a file that is
 * here already, it is all of its bytes, as with other files.
 */
export function useVideo(
  message: ChatMessage,
  file: Attachment,
  load: boolean,
) {
  const { api, features } = useChat();
  const { id, ref } = file;
  const messageId = message.id;
  const path = features?.filesPath;
  // Unknown at first, and null where only all of it will do.
  const [film, setFilm] = useState<string | null>();
  const whole = useFile(message, file, load && film === null);
  const from = useRef(0);
  const renewed = useRef(false);
  const ask = useCallback(
    (anew = false): Promise<string | null> => {
      if (!path) return Promise.resolve(null);
      const key = api.fileUrl(path, messageId, id);
      if (anew) forgetFilm(key);
      return filmAddress(key, () => api.filmUrl(path, messageId, id));
    },
    [api, path, messageId, id],
  );
  useEffect(() => {
    if (!load) return;
    let shown = true;
    void (hasFile(ref) ? Promise.resolve(null) : ask()).then((address) => {
      if (shown) setFilm(address);
    });
    return () => {
      shown = false;
      from.current = 0;
      renewed.current = false;
      setFilm(undefined);
    };
  }, [load, ref, ask]);
  return {
    ...(load && (film ? { url: film } : whole)),
    /**
     * After a failure: whether there is another way to try. An address is over
     * after some hours, or when the server starts anew.
     */
    retry: async (video: HTMLVideoElement): Promise<boolean> => {
      const at = video.currentTime;
      // It is there, so this browser can't play it.
      if (!film || (await api.isFilmThere(film))) return false;
      const next = renewed.current ? null : await ask(true);
      from.current = at;
      renewed.current = true;
      setFilm(next);
      return true;
    },
    /** After such a failure, it goes on where it was. */
    resume: (video: HTMLVideoElement) => {
      if (from.current) video.currentTime = from.current;
      from.current = 0;
    },
  };
}

export function useDownload(
  message: ChatMessage,
  file: Attachment,
  /** Of a file that was written into the message. */
  given?: Blob,
) {
  const bytesOf = useBytes();
  // The viewer goes on to other files while one is still on its way.
  const of = keyOf({ message, file });
  const [loading, setLoading] = useState<string[]>([]);
  const [failed, setFailed] = useState<{
    of: string;
    fileName: string;
    error: string;
  } | null>(null);
  const busy = loading.includes(of);
  return {
    busy,
    error: failed?.of === of ? failed.error : null,
    /** The last one that failed, which may be another file than this. */
    failed,
    download: async () => {
      if (busy) return;
      setLoading((all) => [...all, of]);
      setFailed(null);
      try {
        const bytes = given ?? (await bytesOf(message, file));
        saveBlob(await toTake(bytes, file.fileName), file.fileName);
      } catch (e) {
        const { message: error } = e as Error;
        setFailed({ of, fileName: file.fileName, error });
      } finally {
        setLoading((all) => all.filter((each) => each !== of));
      }
    },
  };
}

/** The size of a picture on its own, which keeps its shape on a narrow screen. */
function ownShape(file: Attachment) {
  const { width, height } = fitBox(file.width, file.height, 320, 240);
  return { width, aspectRatio: width / height };
}

function Picture({
  message,
  file,
  size,
}: {
  message: ChatMessage;
  file: Attachment;
  size: { width: number; height?: number; aspectRatio?: number };
}) {
  const open = useContext(OpenPicture);
  const [ref, near] = useNear<HTMLElement>();
  const [broken, setBroken] = useState(false);
  // The server hands a file out once it has the message.
  const there = !message.pending || hasFile(file.ref);
  const { url, error } = useFile(message, file, near && there && !broken);
  if (broken || error)
    return (
      <div ref={ref} className="max-w-full">
        <OtherFile message={message} file={file} />
      </div>
    );
  const fit = `h-full w-full ${size.height ? "object-cover" : "object-contain"}`;
  const opener = {
    type: "button",
    onClick: (e: MouseEvent<HTMLElement>) =>
      open?.(message, file, e.currentTarget),
    "aria-haspopup": "dialog",
    "aria-label": `Open ${file.fileName}`,
  } as const;
  const waiting = (
    <span className={`absolute inset-0 ${near ? "pc-shimmer" : ""}`} />
  );
  // Its play button can't be inside the button that opens it: that one lies
  // over the picture instead.
  if (onPhone() && typeToDraw(file) === "image/gif")
    return (
      <div
        ref={ref}
        className="relative min-h-0 rounded-lg bg-[var(--pc-raised)]"
        style={{ ...size, maxWidth: "100%" }}
      >
        <button
          {...opener}
          className="absolute inset-0 overflow-hidden rounded-lg"
        >
          {!url && waiting}
        </button>
        {url && (
          <Gif
            key={url}
            url={url}
            name={file.fileName}
            onError={() => setBroken(true)}
            className={`${fit} rounded-lg`}
          />
        )}
      </div>
    );
  return (
    <button
      ref={ref}
      {...opener}
      className="group/pic relative block overflow-hidden rounded-lg bg-[var(--pc-raised)]"
      style={{ ...size, maxWidth: "100%" }}
    >
      {url ? (
        <img
          src={url}
          onError={() => setBroken(true)}
          alt={file.fileName}
          className={`${fit} transition group-hover/pic:brightness-110!`}
          draggable={false}
        />
      ) : (
        waiting
      )}
    </button>
  );
}

function Video({ message, file }: { message: ChatMessage; file: Attachment }) {
  const open = useContext(OpenPicture);
  const { api, features } = useChat();
  const path = features?.filesPath;
  const [ref, near] = useNear<HTMLDivElement>();
  const [still, setStill] = useState<Still | null | undefined>(undefined);
  const { width, height, sizeBytes: size, id, ref: content } = file;
  const messageId = message.id;
  // The server hands a file out once it has the message.
  const sent = !message.pending && !message.failed;
  useEffect(() => {
    if (!near || !path || !sent) return;
    const controller = new AbortController();
    const { signal } = controller;
    const key = stillKey(api.fileUrl(path, messageId, id), { ref: content });
    const release = holdFile(key);
    stillFor(key, signal, async (stop) => {
      const { videoFrame } = await loadAgain(loadVideoFrame);
      return videoFrame(
        size,
        (start, end) =>
          api.fetchFile(path, messageId, id, stop, { start, end, size }),
        stop,
      );
    }).then(
      (frame) => {
        if (!signal.aborted) setStill(frame);
      },
      () => {
        if (!signal.aborted) setStill(null);
      },
    );
    return () => {
      controller.abort();
      release();
      setStill((previous) => (previous === null ? null : undefined));
    };
  }, [api, path, messageId, id, content, size, near, sent]);
  const player = useRef<HTMLVideoElement>(null);
  const [load, setLoad] = useState(false);
  const [broken, setBroken] = useState(false);
  const { url, error, percent, retry, resume } = useVideo(message, file, load);
  const failed = broken || !!error || !path;
  const active = !!url && !failed;
  const loading = load && !active && !failed;
  const [paused, setPaused] = useState(true);
  const [muted, setMuted] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [loaded, setLoaded] = useState(0);
  /** It wants to play and has nothing to play yet. */
  const [waiting, setWaiting] = useState(false);
  const [idle, setIdle] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const start = useRef<(() => boolean) | null>(null);
  const wake = () => {
    clearTimeout(timer.current);
    setIdle(false);
    timer.current = setTimeout(() => setIdle(true), 2500);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  const play = (video: HTMLVideoElement) => {
    void video.play().catch((e: Error) => {
      if (
        e.name !== "AbortError" &&
        e.name !== "NotAllowedError" &&
        // A video that failed says so itself, and may have another way.
        !video.error &&
        player.current === video
      )
        setBroken(true);
    });
  };
  useEffect(() => {
    const video = player.current;
    if (!video || !url || !active) return;
    // The download can finish after the message has scrolled away.
    const stop = watchNear(video, 0, (visible) => {
      if (!visible) video.pause();
      else if (start.current?.()) play(video);
      start.current = null;
    });
    return () => {
      stop();
      video.pause();
      stopped(video);
    };
  }, [active, url]);
  const toggle = () => {
    const video = player.current;
    if (video) {
      start.current = null;
      if (video.paused) play(video);
      else video.pause();
    } else {
      start.current = load ? null : requestPlay();
      setLoad(!load);
    }
  };
  const expand = (from: HTMLButtonElement) => {
    start.current = null;
    player.current?.pause();
    if (error) setLoad(false);
    open?.(message, file, from, {
      key: keyOf({ message, file }),
      player,
      ready: () => {
        setBroken(false);
        setLoad(true);
      },
    });
  };
  const box =
    width && height
      ? fitBox(width, height, 320, height > width ? 280 : 240)
      : { width: 320, height: 180 };
  const name = file.fileName;
  const action = loading
    ? "Cancel loading" + (percent === undefined ? "" : ` ${percent}%`)
    : paused
      ? "Play"
      : "Pause";
  return (
    <div ref={ref} className="max-w-full" style={{ width: box.width }}>
      <div
        className={`pc-video relative overflow-hidden rounded-lg bg-[var(--pc-side)] text-white ${near && path && sent && still === undefined ? "pc-shimmer" : ""}`}
        style={{ aspectRatio: box.width / box.height }}
        data-active={active || undefined}
        data-idle={(active && idle && !paused) || undefined}
        onPointerMove={active ? wake : undefined}
        onPointerDown={wake}
        onFocus={wake}
        onKeyDown={wake}
      >
        {still && (
          <>
            {!(width && height) && (
              <img
                src={still.url}
                alt=""
                draggable={false}
                className="absolute inset-0 h-full w-full scale-110 object-cover opacity-50 blur-lg"
              />
            )}
            <img
              src={still.url}
              alt=""
              draggable={false}
              className="absolute inset-0 h-full w-full object-contain"
            />
          </>
        )}
        {active && (
          <video
            ref={player}
            src={url}
            poster={still?.url}
            preload="auto"
            playsInline
            className="absolute inset-0 h-full w-full bg-black object-contain"
            onPlay={(e) => {
              playing(e.currentTarget);
              setPaused(e.currentTarget.paused);
              wake();
            }}
            onPause={(e) => {
              stopped(e.currentTarget);
              setPaused(e.currentTarget.paused);
            }}
            onWaiting={() => setWaiting(true)}
            onPlaying={() => setWaiting(false)}
            onLoadedMetadata={(e) => resume(e.currentTarget)}
            onProgress={(e) => setLoaded(loadedUntil(e.currentTarget))}
            onVolumeChange={(e) => setMuted(e.currentTarget.muted)}
            onTimeUpdate={(e) => {
              setTime(e.currentTarget.currentTime);
              setLoaded(loadedUntil(e.currentTarget));
            }}
            onDurationChange={(e) => {
              if (Number.isFinite(e.currentTarget.duration))
                setDuration(e.currentTarget.duration);
            }}
            onError={({ currentTarget: video }) => {
              const going = !video.paused;
              void retry(video).then((again) => {
                if (!again) return setBroken(true);
                if (going) start.current = requestPlay();
              });
            }}
          />
        )}
        {failed ? (
          <VideoFailure message={message} file={file} />
        ) : (
          <button
            type="button"
            className="group/play absolute inset-0 flex items-center justify-center"
            aria-label={`${action} ${name}, ${formatBytes(size)}${still ? ", " + clock(still.seconds * 1000) : ""}`}
            onClick={toggle}
          >
            {loading || (active && waiting && !paused) ? (
              <span className="flex items-center gap-2 rounded-full bg-black/80 px-3 py-2 text-sm tabular-nums">
                <span
                  className="pc-video-ring"
                  style={
                    percent === undefined
                      ? undefined
                      : {
                          background: `conic-gradient(var(--pc-amber) ${percent}%, #ffffff50 0)`,
                        }
                  }
                >
                  <StopIcon size={13} />
                </span>
                {percent !== undefined && `${percent}%`}
              </span>
            ) : (
              !active && (
                <>
                  <span className="flex size-11 items-center justify-center rounded-full bg-[var(--pc-amber)] text-[var(--pc-amber-ink)] shadow-md ring-1 ring-black/25 group-hover/play:brightness-110!">
                    <PlayIcon size={20} />
                  </span>
                  {still && (
                    <span className="absolute right-2 bottom-2 rounded bg-black/80 px-1.5 text-xs leading-5 font-medium text-white tabular-nums">
                      {clock(still.seconds * 1000)}
                    </span>
                  )}
                </>
              )
            )}
          </button>
        )}
        {active && (
          <VideoControls
            paused={paused}
            muted={muted}
            time={time}
            duration={duration || (still?.seconds ?? 0)}
            loaded={loaded}
            toggle={toggle}
            mute={() => {
              const video = player.current;
              if (video) video.muted = !video.muted;
            }}
            seek={(at) => {
              const video = player.current;
              if (video) {
                video.currentTime = at;
                setTime(at);
              }
            }}
          />
        )}
        <button
          type="button"
          className="pc-video-expand"
          aria-haspopup="dialog"
          title="Full screen"
          aria-label={`Full screen ${name}`}
          onClick={(e) => expand(e.currentTarget)}
        >
          <ExpandIcon size={18} />
        </button>
      </div>
      <div className="mt-1 flex gap-1.5 text-xs text-[var(--pc-text-2)]">
        <span className="truncate">{name}</span>
        <span className="shrink-0">· {formatBytes(size)}</span>
      </div>
    </div>
  );
}

function VideoFailure({
  message,
  file,
}: {
  message: ChatMessage;
  file: Attachment;
}) {
  const { busy, error, download } = useDownload(message, file);
  const [asking, setAsking] = useState(false);
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/70 text-sm">
      <span role="status">
        {error ? "Download failed" : "Can’t play video"}
      </span>
      <button
        type="button"
        className="flex h-10 items-center gap-1 rounded-lg bg-[var(--pc-amber)] px-3 font-medium text-[var(--pc-amber-ink)]"
        disabled={busy}
        onClick={() =>
          isRisky(file.fileName) ? setAsking(true) : void download()
        }
      >
        <DownloadIcon size={16} />
        {busy ? "Downloading…" : "Download"}
      </button>
      {asking && (
        <RiskyDownload
          message={message}
          file={file}
          onClose={() => setAsking(false)}
          onDownload={() => void download()}
        />
      )}
    </div>
  );
}

function Player({ message, file }: { message: ChatMessage; file: Attachment }) {
  const [play, setPlay] = useState<{ wanted: () => boolean }>();
  const { url, error } = useFile(message, file, play);
  if (play && url)
    return (
      <audio
        onPlay={(e) => playing(e.currentTarget)}
        onPause={(e) => stopped(e.currentTarget)}
        src={url}
        controls
        autoPlay={play.wanted()}
        className="w-[320px] max-w-full"
      />
    );
  return (
    <PlayCard
      name={file.fileName}
      onPlay={() => setPlay({ wanted: requestPlay() })}
    >
      {error ?? (play ? "Loading…" : `Audio, ${formatBytes(file.sizeBytes)}`)}
    </PlayCard>
  );
}

/** Something to play that has no picture of its own. */
export function PlayCard(props: {
  name: string;
  onPlay: (from: HTMLButtonElement) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={(e) => props.onPlay(e.currentTarget)}
      className="flex max-w-full items-center gap-3 rounded-lg border border-[var(--pc-line)] bg-[var(--pc-side)] px-3 py-2.5 text-left hover:border-[var(--pc-text-3)]"
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--pc-amber)] text-[var(--pc-amber-ink)]">
        <PlayIcon size={16} />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[14px] font-medium">
          {props.name}
        </span>
        <span className="block text-[12px] text-[var(--pc-text-3)]">
          {props.children}
        </span>
      </span>
    </button>
  );
}

let boxes: { FileBox: typeof FileBox } | null = null;

/**
 * What shows files in messages, once one is `wanted`: null until it is there.
 * Where it didn't load, another number of `tries` loads it again.
 */
export function useBoxes(wanted: boolean, tries = 0) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">(
    boxes ? "loaded" : "loading",
  );
  useEffect(() => {
    if (!wanted) return;
    // It may have come after this was drawn.
    if (boxes) return setState("loaded");
    let gone = false;
    loadAgain(() => import("./FileBox.js")).then(
      (loaded) => {
        // Another copy in its place would start the pages that show anew.
        boxes ??= loaded;
        if (!gone) setState("loaded");
      },
      () => !gone && setState("failed"),
    );
    return () => {
      gone = true;
    };
  }, [wanted, tries]);
  return { FileBox: boxes?.FileBox ?? null, failed: state === "failed" };
}

/** Takes the room of a file's box until that is loaded, so nothing moves then. */
export const BoxRoom = ({
  file,
  loads,
}: {
  file: Attachment;
  loads: boolean;
}) => (
  <div
    aria-label={file.fileName}
    role="img"
    className={`w-full ${loads ? "pc-shimmer" : ""}`}
    style={{ height: roomFor(file, useFold(file)) }}
  />
);

/** A file that isn't a picture, a video or a sound. */
function OtherFile({
  message,
  file,
}: {
  message: ChatMessage;
  file: Attachment;
}) {
  const { busy, error, download } = useDownload(message, file);
  const [asking, setAsking] = useState(false);
  const [ref, seen] = useSeen<HTMLDivElement>();
  const boxed = showsInside(file);
  const { FileBox, failed } = useBoxes(boxed && seen);
  const risky = isRisky(file.fileName);
  const onDownload = () => (risky ? setAsking(true) : void download());
  return (
    <div ref={ref} className={boxed && !failed ? "w-full" : "max-w-full"}>
      {boxed && !failed && !FileBox ? (
        <BoxRoom file={file} loads={seen} />
      ) : boxed && FileBox ? (
        <FileBox
          message={message}
          file={file}
          seen={seen}
          note={error ?? (busy ? "Downloading…" : null)}
          onDownload={onDownload}
        />
      ) : (
        <FileCard
          message={message}
          file={file}
          busy={busy}
          error={error}
          onDownload={onDownload}
        />
      )}
      {asking && (
        <RiskyDownload
          message={message}
          file={file}
          onClose={() => setAsking(false)}
          onDownload={() => void download()}
        />
      )}
    </div>
  );
}

function FileCard({
  message,
  file,
  busy,
  error,
  onDownload,
}: {
  message: ChatMessage;
  file: Attachment;
  busy: boolean;
  error: string | null;
  onDownload: () => void;
}) {
  const openLarge = useContext(OpenFile);
  const extension = extensionOf(file.fileName).slice(0, 4).toUpperCase();
  const opens = openLarge && canOpen(file);
  const size = formatBytes(file.sizeBytes);
  return (
    <div className="flex w-[360px] max-w-full items-center gap-3 rounded-lg border border-[var(--pc-line)] bg-[var(--pc-side)] px-3 py-2.5">
      <span className="relative text-[var(--pc-text-2)]">
        <FileIcon size={34} />
        {extension && (
          <span className="absolute bottom-[6px] left-1/2 -translate-x-1/2 text-[7.5px] font-bold tracking-wide">
            {extension}
          </span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <button
          type="button"
          aria-haspopup={opens ? "dialog" : undefined}
          onClick={(e) =>
            opens ? openLarge(message, file, e.currentTarget) : onDownload()
          }
          className="block max-w-full truncate text-left text-[14.5px] font-medium text-[#8fb8ff] hover:underline max-md:relative! max-md:-my-[13px]! max-md:py-[13px]!"
        >
          {file.fileName}
        </button>
        <span
          className={`block text-[12px] ${error ? "text-[var(--pc-danger)]" : "text-[var(--pc-text-3)]"}`}
        >
          {error ??
            (busy
              ? "Downloading…"
              : kindOf(file) === "old"
                ? `${size}, an old format, only for download`
                : size)}
        </span>
      </span>
      {opens && (
        <IconButton
          label={`Open ${file.fileName}`}
          aria-haspopup="dialog"
          onClick={(e) => openLarge(message, file, e.currentTarget)}
          className="max-md:h-11! max-md:w-11!"
        >
          <ExpandIcon size={18} />
        </IconButton>
      )}
      <IconButton
        label={`Download ${file.fileName}`}
        onClick={onDownload}
        disabled={busy}
        className="max-md:h-11! max-md:w-11!"
      >
        <DownloadIcon size={19} />
      </IconButton>
    </div>
  );
}

/** Asks before a file is downloaded that could run code. */
export function RiskyDownload({
  message,
  file,
  onClose,
  onDownload,
}: {
  message: ChatMessage;
  file: Attachment;
  onClose: () => void;
  onDownload: () => void;
}) {
  const { features } = useChat();
  return (
    <Modal fixed title={`Download ${file.fileName}?`} onClose={onClose}>
      <p className="text-[14.5px] leading-relaxed text-[var(--pc-text-2)]">
        Files like this can run code on your computer. Open it only if you trust{" "}
        {message.authorName} and expected this file.
        {features &&
          !features.virusScan &&
          " Files on this server aren't checked for viruses."}
      </p>
      <div className="mt-5 flex justify-end gap-2">
        <GhostButton onClick={onClose}>Cancel</GhostButton>
        <PrimaryButton
          onClick={() => {
            onClose();
            onDownload();
          }}
        >
          Download anyway
        </PrimaryButton>
      </div>
    </Modal>
  );
}

export function MessageFiles({ message }: { message: ChatMessage }) {
  if (message.deleted || message.attachments.length === 0) return null;
  const pictures = message.attachments.filter((a) => kindOf(a) === "picture");
  const players = message.attachments.filter(
    (a) =>
      kindOf(a) === "video" || (kindOf(a) !== "picture" && isAudio(a.mimeType)),
  );
  const others = message.attachments.filter(
    (a) => !inGallery(a) && !isAudio(a.mimeType),
  );
  const single = pictures.length === 1;
  return (
    <div className="mt-1.5 flex flex-col items-start gap-1.5">
      {pictures.length > 0 && (
        <div
          className={
            single
              ? "max-w-full"
              : "grid w-[448px] max-w-full grid-cols-2 gap-1"
          }
        >
          {pictures.map((file) => (
            <Picture
              key={file.id}
              message={message}
              file={file}
              size={single ? ownShape(file) : { width: 222, height: 180 }}
            />
          ))}
        </div>
      )}
      {players.map((file) =>
        inGallery(file) ? (
          <Video key={file.id} message={message} file={file} />
        ) : (
          <Player key={file.id} message={message} file={file} />
        ),
      )}
      {others.map((file) => (
        <OtherFile key={file.id} message={message} file={file} />
      ))}
    </div>
  );
}

/** A message that is one Giphy link shows the GIF itself. */
export const GifEmbed = ({ url }: { url: string }) => (
  // Another GIF begins anew, whatever became of the one before.
  <GiphyGif key={url} url={url} />
);

function GiphyGif({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <a
        href={url}
        target="_blank"
        rel="noreferrer noopener"
        className="text-[#8fb8ff] hover:underline"
      >
        {url}
      </a>
    );
  }
  return (
    <Gif
      url={url}
      onError={() => setFailed(true)}
      className="mt-0.5 max-h-[300px] max-w-[min(100%,400px)] rounded-lg"
    />
  );
}

/** The play button's size, `size-12`. */
const PLAY_PX = 48;

/** A GIF in a message. On a phone it rests after it has played. */
function Gif({
  url,
  name,
  onError,
  className,
}: {
  url: string;
  /** Of an uploaded one, which a tap beside the play button opens. */
  name?: string;
  onError: () => void;
  className: string;
}) {
  /** The size it stands still at. */
  const [still, setStill] = useState<{ w: number; h: number } | null>(null);
  const image = useRef<HTMLImageElement>(null);
  const frame = useRef<HTMLCanvasElement>(null);
  const neverRests = useRef(false);
  // Before the browser paints: nobody sees the canvas empty.
  useLayoutEffect(() => {
    const gif = image.current;
    if (!gif || neverRests.current || !onPhone()) return;
    if (!still) {
      const rest = async () => {
        const { width: w, height: h } = gif.getBoundingClientRect();
        if (!w || !h) return;
        if (name) {
          // Too small for two things to tap: it would only play, never open.
          if (Math.min(w, h) < PLAY_PX || Math.max(w, h) < 3 * PLAY_PX) return;
          if (!(await movesForever(url).catch(() => false))) {
            neverRests.current = true;
            return;
          }
        }
        setStill({ w, h });
      };
      return restLater(gif, () => void rest());
    }
    const canvas = frame.current;
    if (!canvas) return;
    if (!drawStill(gif, canvas, still)) {
      neverRests.current = true;
      setStill(null);
      return;
    }
    return playWhenBack(canvas, () => setStill(null));
  }, [still, url, name]);
  const play = () => setStill(null);
  const sign = (
    <span className="absolute inset-0 m-auto grid size-12 place-items-center rounded-full bg-black/60 text-white">
      <PlayIcon size={24} />
    </span>
  );
  return (
    <>
      <img
        ref={image}
        src={url}
        // The button over an uploaded one says its name.
        alt={name ? "" : "GIF"}
        loading={name ? undefined : "lazy"}
        referrerPolicy="no-referrer"
        onError={onError}
        style={still ? { display: "none" } : undefined}
        className={className}
      />
      {still &&
        (name ? (
          <>
            <canvas ref={frame} className={`block ${className}`} />
            <button
              type="button"
              aria-label={`Play ${name}`}
              onClick={() => {
                // This button goes: a keyboard stays at the picture's own.
                const own =
                  image.current?.parentElement?.querySelector("button");
                own?.focus({ preventScroll: true });
                play();
              }}
              className="absolute inset-0 m-auto size-12 rounded-full"
            >
              {sign}
            </button>
          </>
        ) : (
          <button
            type="button"
            aria-label="Play the GIF"
            onClick={play}
            className="relative mt-0.5 block max-w-full overflow-hidden rounded-lg"
            style={{ width: still.w, aspectRatio: still.w / still.h }}
          >
            <canvas ref={frame} className="block h-full w-full" />
            {sign}
          </button>
        ))}
    </>
  );
}
