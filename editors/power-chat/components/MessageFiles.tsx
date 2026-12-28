/** The files of a message: pictures, video, audio and other files. */
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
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
import {
  extensionOf,
  fileUrl,
  fitBox,
  formatBytes,
  holdFile,
  isAudio,
  isRisky,
  saveBlob,
  type Still,
} from "../lib/files.js";
import { toTake } from "../lib/page-theme.js";
import { clock } from "../lib/recordings.js";
import { stillFor, stillKey } from "../lib/stills.js";
import type { FileBox } from "./FileBox.js";
import { DownloadIcon, ExpandIcon, FileIcon, PlayIcon } from "./icons.js";
import { GhostButton, IconButton, Modal, PrimaryButton } from "./ui.js";

/** Shows a picture over the whole screen; `from` is what one opened it with. */
export const OpenPicture = createContext<
  ((message: ChatMessage, file: Attachment, from: HTMLElement) => void) | null
>(null);

/** So far outside of what shows, a file loads: it is there when it comes. */
const AHEAD_PX = 600;
/** And so far, a picture lets go of its file again. */
const FAR_PX = 4000;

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

/** The same, until the element is far away again. */
export function useNear<T extends Element>() {
  const ref = useRef<T>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return watchNear(el, near ? FAR_PX : AHEAD_PX, (is) => {
      if (is !== near) setNear(is);
    });
  }, [near]);
  return [ref, near] as const;
}

async function displayUrl(blob: Blob, file: Attachment) {
  const type = typeToDraw(file);
  const typed = blob.slice(0, blob.size, type);
  if (type !== "image/svg+xml") return URL.createObjectURL(typed);
  // As in FileDialog, check the drawing first and keep it off the app's origin.
  const { readFile } = await import("../lib/file-reader.js");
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

/** The object URL of a file once it should load, with its state. */
export function useFile(
  message: ChatMessage,
  file: Attachment,
  load: boolean,
): { url?: string; error?: string } {
  const { api, features } = useChat();
  const of = `${message.id}/${file.id}`;
  const [state, setState] = useState<{
    of: string;
    url?: string;
    error?: string;
  }>({ of });
  useEffect(() => {
    if (!load || !features?.filesPath) return;
    let live = true;
    const path = features.filesPath;
    // Its bytes stay while it shows, whatever else loads.
    const key =
      typeToDraw(file) === "image/svg+xml" ? `drawing:${file.ref}` : file.ref;
    const letGo = holdFile(key);
    fileUrl(
      key,
      () => api.fetchFile(path, message.id, file.id),
      (blob) => displayUrl(blob, file),
    )
      .then((url) => live && setState({ of, url }))
      .catch((e: Error) => {
        // Without a connection, a browser has only its own words for it.
        const error =
          e instanceof ChatApiError
            ? e.message
            : "The file couldn't be loaded.";
        if (live) setState({ of, error });
      });
    return () => {
      live = false;
      letGo();
      // The address may be gone when this shows again: it asks anew.
      setState((state) => (state.url ? { of: state.of } : state));
    };
  }, [api, features, file, message.id, of, load]);
  // Whoever asks for another file now doesn't get the one before, while
  // theirs loads.
  return state.of === of ? state : NOTHING_YET;
}
const NOTHING_YET = {};

export function useDownload(
  message: ChatMessage,
  file: Attachment,
  /** Of a file that was written into the message. */
  given?: Blob,
) {
  const bytesOf = useBytes();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return {
    busy,
    error,
    download: async () => {
      if (busy) return;
      setBusy(true);
      setError(null);
      try {
        const bytes = given ?? (await bytesOf(message, file));
        saveBlob(await toTake(bytes, file.fileName), file.fileName);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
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
  const [ref, near] = useNear<HTMLButtonElement>();
  const [broken, setBroken] = useState(false);
  const { url, error } = useFile(message, file, near && !broken);
  if (broken || error) return <OtherFile message={message} file={file} />;
  return (
    <button
      ref={ref}
      type="button"
      onClick={(e) => open?.(message, file, e.currentTarget)}
      aria-haspopup="dialog"
      aria-label={`Open ${file.fileName}`}
      className="group/pic relative block overflow-hidden rounded-lg bg-[var(--pc-raised)]"
      style={{ ...size, maxWidth: "100%" }}
    >
      {url ? (
        <img
          src={url}
          onError={() => setBroken(true)}
          alt={file.fileName}
          className={`h-full w-full ${size.height ? "object-cover" : "object-contain"} transition group-hover/pic:brightness-110!`}
          draggable={false}
        />
      ) : (
        <span className={`absolute inset-0 ${near ? "pc-shimmer" : ""}`} />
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
  useEffect(() => {
    if (!near || !path) return;
    const controller = new AbortController();
    const { signal } = controller;
    const key = stillKey(api.fileUrl(path, messageId, id), { ref: content });
    const release = holdFile(key);
    stillFor(key, signal, async (stop) => {
      const { videoFrame } = await import("../lib/video-frame.js");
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
  }, [api, path, messageId, id, content, size, near]);
  const play = (from: HTMLButtonElement) => open?.(message, file, from);
  const box =
    width && height
      ? fitBox(width, height, 320, height > width ? 280 : 240)
      : { width: 320, height: 180 };
  return (
    <div ref={ref} className="max-w-full">
      {still === null || !path ? (
        <PlayCard name={file.fileName} onPlay={play}>
          Video, {formatBytes(size)}
        </PlayCard>
      ) : (
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={`Play ${file.fileName}, ${formatBytes(size)}${still ? ", " + clock(still.seconds * 1000) : ""}`}
          onClick={(e) => play(e.currentTarget)}
          className="group/play block max-w-full text-left"
          style={{ width: box.width }}
        >
          <span
            style={{ aspectRatio: box.width / box.height }}
            className={`relative flex w-full items-center justify-center overflow-hidden rounded-lg bg-[var(--pc-side)] ${near && !still ? "pc-shimmer" : ""}`}
          >
            {still && (
              <>
                {!(width && height) && (
                  // Sent before its shape was kept: it fills its sides itself.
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
                <span className="relative flex size-11 items-center justify-center rounded-full bg-[var(--pc-amber)] text-[var(--pc-amber-ink)] shadow-md ring-1 ring-black/25 transition group-hover/play:brightness-110!">
                  <PlayIcon size={20} />
                </span>
                <span className="absolute right-2 bottom-2 rounded bg-black/80 px-1.5 text-xs leading-5 font-medium text-white tabular-nums">
                  {clock(still.seconds * 1000)}
                </span>
              </>
            )}
          </span>
          <span className="mt-1 flex gap-1.5 text-xs text-[var(--pc-text-2)]">
            <span className="truncate">{file.fileName}</span>
            <span className="shrink-0">· {formatBytes(size)}</span>
          </span>
        </button>
      )}
    </div>
  );
}

function Player({ message, file }: { message: ChatMessage; file: Attachment }) {
  const [play, setPlay] = useState(false);
  const { url, error } = useFile(message, file, play);
  if (play && url)
    return (
      <audio src={url} controls autoPlay className="w-[320px] max-w-full" />
    );
  return (
    <PlayCard name={file.fileName} onPlay={() => setPlay(true)}>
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

/** What shows files in messages, once one is `wanted`: null until it is there. */
export function useBoxes(wanted: boolean) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">(
    "loading",
  );
  useEffect(() => {
    if (!wanted || boxes) return;
    let gone = false;
    import("./FileBox.js").then(
      (loaded) => {
        boxes = loaded;
        if (!gone) setState("loaded");
      },
      () => !gone && setState("failed"),
    );
    return () => {
      gone = true;
    };
  }, [wanted]);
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
export function GifEmbed({ url }: { url: string }) {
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
    <img
      src={url}
      alt="GIF"
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="mt-0.5 max-h-[300px] max-w-[min(100%,400px)] rounded-lg"
    />
  );
}
