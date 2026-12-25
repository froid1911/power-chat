/** The files of a message: pictures, video, audio and other files. */
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Attachment, ChatMessage } from "../lib/api.js";
import { useChat } from "../lib/chat.js";
import {
  extensionOf,
  fileUrl,
  fitBox,
  formatBytes,
  isAudio,
  isImage,
  isRisky,
  isVideo,
  saveBlob,
} from "../lib/files.js";
import { CloseIcon, DownloadIcon, FileIcon, PlayIcon } from "./icons.js";
import { GhostButton, IconButton, Modal, PrimaryButton } from "./ui.js";

/** Whether an element is near the screen; once true, it stays true. */
export function useSeen<T extends Element>() {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setSeen(true);
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [seen]);
  return [ref, seen] as const;
}

/** The object URL of a file once it should load, with its state. */
export function useFile(message: ChatMessage, file: Attachment, load: boolean) {
  const { api, features } = useChat();
  const [state, setState] = useState<{ url?: string; error?: string }>({});
  useEffect(() => {
    if (!load || !features?.filesPath) return;
    let live = true;
    const path = features.filesPath;
    fileUrl(file.ref, () => api.fetchFile(path, message.id, file.id))
      .then((url) => live && setState({ url }))
      .catch((e: Error) => live && setState({ error: e.message }));
    return () => {
      live = false;
    };
  }, [api, features, file, message.id, load]);
  return state;
}

function useDownload(message: ChatMessage, file: Attachment) {
  const { api, features } = useChat();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return {
    busy,
    error,
    download: async () => {
      if (!features?.filesPath || busy) return;
      setBusy(true);
      setError(null);
      try {
        saveBlob(
          await api.fetchFile(features.filesPath, message.id, file.id),
          file.fileName,
        );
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
  onOpen,
}: {
  message: ChatMessage;
  file: Attachment;
  size: { width: number; height?: number; aspectRatio?: number };
  onOpen: (url: string) => void;
}) {
  const [ref, seen] = useSeen<HTMLButtonElement>();
  const { url, error } = useFile(message, file, seen);
  return (
    <button
      ref={ref}
      type="button"
      onClick={() => url && onOpen(url)}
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
          className={`absolute inset-0 flex items-center justify-center text-[12.5px] text-[var(--pc-text-3)] ${error ? "" : "pc-shimmer"}`}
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

function FileCard({
  message,
  file,
}: {
  message: ChatMessage;
  file: Attachment;
}) {
  const { features } = useChat();
  const { busy, error, download } = useDownload(message, file);
  const [asking, setAsking] = useState(false);
  const risky = isRisky(file.fileName);
  const extension = extensionOf(file.fileName).slice(0, 4).toUpperCase();
  const start = () => (risky ? setAsking(true) : void download());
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
          onClick={start}
          className="block max-w-full truncate text-left text-[14.5px] font-medium text-[#8fb8ff] hover:underline"
        >
          {file.fileName}
        </button>
        <span
          className={`block text-[12px] ${error ? "text-[var(--pc-danger)]" : "text-[var(--pc-text-3)]"}`}
        >
          {error ?? (busy ? "Downloading…" : formatBytes(file.sizeBytes))}
        </span>
      </span>
      <IconButton
        label={`Download ${file.fileName}`}
        onClick={start}
        disabled={busy}
      >
        <DownloadIcon size={19} />
      </IconButton>
      {asking && (
        <Modal
          fixed
          title={`Download ${file.fileName}?`}
          onClose={() => setAsking(false)}
        >
          <p className="text-[14.5px] leading-relaxed text-[var(--pc-text-2)]">
            Files like this can run code on your computer. Open it only if you
            trust {message.authorName} and expected this file.
            {features &&
              !features.virusScan &&
              " Files on this server aren't checked for viruses."}
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <GhostButton onClick={() => setAsking(false)}>Cancel</GhostButton>
            <PrimaryButton
              onClick={() => {
                setAsking(false);
                void download();
              }}
            >
              Download anyway
            </PrimaryButton>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Lightbox({
  message,
  file,
  url,
  onClose,
}: {
  message: ChatMessage;
  file: Attachment;
  url: string;
  onClose: () => void;
}) {
  const { busy, download } = useDownload(message, file);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={file.fileName}
      className="pc-panel-in fixed inset-0 z-[60] flex flex-col items-center justify-center bg-[#0d0a14]/90 p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <img
        src={url}
        alt={file.fileName}
        className="max-h-[80vh] max-w-[92vw] rounded-lg object-contain shadow-[0_24px_80px_rgba(0,0,0,0.6)]"
      />
      <div className="mt-4 flex items-center gap-3 text-[13.5px] text-[var(--pc-text-2)]">
        <span className="max-w-[50vw] truncate font-medium text-[var(--pc-text)]">
          {file.fileName}
        </span>
        <span>{formatBytes(file.sizeBytes)}</span>
        <button
          type="button"
          onClick={() => void download()}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[var(--pc-text)] hover:bg-[var(--pc-hover)]"
        >
          <DownloadIcon size={16} /> Download
        </button>
        <IconButton label="Close" onClick={onClose}>
          <CloseIcon size={18} />
        </IconButton>
      </div>
    </div>
  );
}

export function MessageFiles({ message }: { message: ChatMessage }) {
  const [open, setOpen] = useState<{ file: Attachment; url: string } | null>(
    null,
  );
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
              onOpen={(url) => setOpen({ file, url })}
            />
          ))}
        </div>
      )}
      {players.map((file) => (
        <Player key={file.id} message={message} file={file} />
      ))}
      {others.map((file) => (
        <FileCard key={file.id} message={message} file={file} />
      ))}
      {open && (
        <Lightbox
          message={message}
          file={open.file}
          url={open.url}
          onClose={() => setOpen(null)}
        />
      )}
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
