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
import { canOpen, kindOf, showsInside } from "../lib/file-kinds.js";
import { roomFor } from "../lib/file-room.js";
import {
  extensionOf,
  fileUrl,
  fitBox,
  formatBytes,
  holdFile,
  isAudio,
  isImage,
  isRisky,
  isVideo,
  saveBlob,
} from "../lib/files.js";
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
    const letGo = holdFile(file.ref);
    fileUrl(file.ref, () => api.fetchFile(path, message.id, file.id))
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
        saveBlob(given ?? (await bytesOf(message, file)), file.fileName);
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
  const { width, height } = fitBox(file.width, file.height, 400, 320);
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
  const { url, error } = useFile(message, file, near);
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
          alt={file.fileName}
          className="h-full w-full object-cover transition group-hover/pic:brightness-110!"
          draggable={false}
        />
      ) : (
        <span
          className={`absolute inset-0 flex items-center justify-center text-[12.5px] text-[var(--pc-text-3)] ${near && !error ? "pc-shimmer" : ""}`}
        >
          {error ?? ""}
        </span>
      )}
    </button>
  );
}

function Player({ message, file }: { message: ChatMessage; file: Attachment }) {
  const [play, setPlay] = useState(false);
  const { url, error } = useFile(message, file, play);
  const video = isVideo(file.mimeType);
  const box = fitBox(file.width, file.height, 400, 300);
  if (play && url) {
    return video ? (
      <video
        src={url}
        controls
        autoPlay
        className="max-w-full rounded-lg bg-black"
        style={{ width: box.width }}
      />
    ) : (
      <audio src={url} controls autoPlay className="w-[320px] max-w-full" />
    );
  }
  return (
    <PlayCard name={file.fileName} onPlay={() => setPlay(true)}>
      {error ??
        (play
          ? "Loading…"
          : `${video ? "Video" : "Audio"}, ${formatBytes(file.sizeBytes)}`)}
    </PlayCard>
  );
}

/** Something to play that has no picture of its own. */
export function PlayCard(props: {
  name: string;
  onPlay: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={props.onPlay}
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
export const BoxFrame = ({
  file,
  loads,
  written = false,
}: {
  file: Attachment;
  loads: boolean;
  /** Into a message: it isn't a file, and has no bar. */
  written?: boolean;
}) => (
  <div
    className={`${kindOf(file) === "page" ? "w-[720px]" : "w-[600px]"} max-w-full overflow-hidden rounded-lg border border-[var(--pc-line)] bg-[var(--pc-side)]`}
  >
    <div
      className={loads ? "pc-shimmer" : ""}
      style={{ height: roomFor(file) }}
    />
    {!written && (
      <div className="flex h-[49px] items-center border-t border-[var(--pc-line)] bg-[var(--pc-chat)] px-3 max-md:h-[57px]!">
        <p className="truncate text-[14px] font-medium">{file.fileName}</p>
      </div>
    )}
  </div>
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
    <div ref={ref} className="max-w-full">
      {boxed && !failed && !FileBox ? (
        <BoxFrame file={file} loads={seen} />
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
  const pictures = message.attachments.filter((a) => isImage(a.mimeType));
  const players = message.attachments.filter(
    (a) => isVideo(a.mimeType) || isAudio(a.mimeType),
  );
  const others = message.attachments.filter(
    (a) => !isImage(a.mimeType) && !isVideo(a.mimeType) && !isAudio(a.mimeType),
  );
  const single = pictures.length === 1;
  return (
    <div className="mt-1.5 flex flex-col items-start gap-1.5">
      {pictures.length > 0 && (
        <div
          className={
            single ? "max-w-full" : "grid max-w-[448px] grid-cols-2 gap-1"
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
      {players.map((file) => (
        <Player key={file.id} message={message} file={file} />
      ))}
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
