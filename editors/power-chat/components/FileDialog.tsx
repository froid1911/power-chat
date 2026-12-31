/**
 * A file over nearly the whole window, or all of a phone's screen. Files out
 * of an archive open on top of it, each with its own way back.
 */
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Attachment, ChatMessage } from "../lib/api.js";
import { useBack } from "../lib/back.js";
import { useClock24h } from "../lib/clock.js";
import { copyText, shareFile, sharesFile } from "../lib/file-actions.js";
import { useBytes } from "../lib/file-bytes.js";
import { kindOf, typeToDraw, typeToShow } from "../lib/file-kinds.js";
import { Hopeless, readFile, takeFile } from "../lib/file-reader.js";
import { extensionOf, formatBytes, isRisky, saveBlob } from "../lib/files.js";
import { fullTime, stamp } from "../lib/format.js";
import { goBackPast } from "../lib/frame-steps.js";
import { NOT_LOADED } from "../lib/load-part.js";
import { useNarrow } from "../lib/narrow.js";
import { paintPage } from "../lib/page-color.js";
import { toTake } from "../lib/page-theme.js";
import { coverScreen } from "../lib/picture-stage.js";
import { plainError } from "../lib/plain-error.js";
import { useNames } from "../lib/profiles.js";
import type { Entry } from "../lib/readers/archive.js";
import { type Limits, useZoom } from "../lib/use-zoom.js";
import { ArchiveView } from "./FileArchive.js";
import { MarkdownView } from "./FileMarkdown.js";
import { MediaView, PictureView } from "./FileMedia.js";
import { cleanPage, type Drawable } from "./FilePage.js";
import { PdfView } from "./FilePdf.js";
import { PageStage } from "./FileRun.js";
import { SlidesView } from "./FileSlides.js";
import { SheetsView } from "./FileTable.js";
import { TextView } from "./FileText.js";
import { WordView } from "./FileWord.js";
import {
  ChevronIcon,
  CloseIcon,
  CodeIcon,
  CopyIcon,
  DownloadIcon,
  MinusIcon,
  PlusIcon,
  ShareIcon,
  WrapIcon,
} from "./icons.js";
import { RiskyDownload } from "./MessageFiles.js";
import { Shield } from "./Shield.js";
import { GhostButton, IconButton, PrimaryButton } from "./ui.js";

/** One of a message, or out of an archive. */
type Opened = {
  file: Attachment;
  bytes: (signal?: AbortSignal) => Promise<Blob>;
  /** What it was opened with, which gets the focus back. */
  from: HTMLElement;
};
/** What to draw: what a reader made of it, or a file that needs none. */
type Drawn = Drawable | { is: "pdf" | "picture" | "video" | "audio" };
type Content = { bytes: Blob; shown: Drawn };

const ONLY_DOWNLOAD = "This file can only be downloaded.";
const CANT = "This file can't be shown.";

async function contentOf(
  { file, bytes: load }: Opened,
  source: boolean,
  signal: AbortSignal,
): Promise<Content> {
  const bytes = await load(signal);
  if (bytes.size === 0) throw new Hopeless("This file is empty.");
  const open = async (
    as: ReturnType<typeof kindOf> | "source",
  ): Promise<Content> => {
    switch (as) {
      case "picture":
        // A few lines of a drawing can stand for more than a tab can draw.
        if (typeToShow(file) === "image/svg+xml") {
          const job = {
            file: bytes,
            name: file.fileName,
            as: "drawing",
          } as const;
          await readFile(job, { signal, first: true });
        }
        return { bytes, shown: { is: as } };
      case "pdf":
      case "video":
      case "audio":
        return { bytes, shown: { is: as } };
      case "old":
      case null:
        throw new Hopeless(ONLY_DOWNLOAD);
      default: {
        const job = { file: bytes, name: file.fileName, as };
        const shown = await readFile(job, { signal, first: true });
        if (shown.is === "other") return open(shown.kind);
        if (shown.is !== "page") return { bytes, shown };
        return { bytes, shown: await cleanPage(shown.html) };
      }
    }
  };
  return open(source ? "source" : kindOf(file));
}

function useContent(opened: Opened, source: boolean) {
  const [content, setContent] = useState<
    (Content & { source: boolean }) | null
  >(null);
  const [error, setError] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const gone = new AbortController();
    const { signal } = gone;
    contentOf(opened, source, signal).then(
      (content) => !signal.aborted && setContent({ ...content, source }),
      (e: Error) => {
        if (signal.aborted) return;
        const text = plainError(e, "show this file");
        setError(e instanceof Hopeless ? e : new Error(text));
      },
    );
    return () => gone.abort();
  }, [opened, source, attempt]);
  return {
    content: error ? null : content,
    error,
    /** Some files turn out to be broken only when they are drawn. */
    onFail: useCallback(
      (why: string) =>
        setError(why === NOT_LOADED ? new Error(why) : new Hopeless(why)),
      [],
    ),
    retry: () => {
      setError(null);
      setContent(null);
      setAttempt((n) => n + 1);
    },
  };
}

/** Pages and pictures lie on something darker than the app. */
const ON_DARK = new Set<Drawn["is"]>(["pdf", "word", "slides", "picture"]);
const TEXT: Limits = { least: 0.5, most: 3 };
const ZOOMS: Partial<Record<Drawn["is"], Limits>> = {
  markdown: TEXT,
  text: TEXT,
  word: TEXT,
  sheets: TEXT,
  page: TEXT,
  slides: { least: 0.25, most: 5 },
  pdf: { least: 0.25, most: 5 },
  picture: { least: 1, most: 8 },
};

export function FileDialog({
  message,
  file,
  from,
  bytes,
  onClose,
}: {
  message: ChatMessage;
  file: Attachment;
  from: HTMLElement;
  /** Where they aren't on the server. */
  bytes?: Blob;
  onClose: () => void;
}) {
  const bytesOf = useBytes();
  const narrow = useNarrow();
  const root = useRef<HTMLDivElement>(null);
  const [levels, setLevels] = useState<Opened[]>(() => [
    {
      ...{ file, from },
      bytes: () => (bytes ? Promise.resolve(bytes) : bytesOf(message, file)),
    },
  ]);

  // Whoever has zoomed into the page before sees only a part of it.
  useLayoutEffect(() => coverScreen(root.current!), []);
  useLayoutEffect(() => (narrow ? paintPage("#211c2e") : undefined), [narrow]);
  // Tab may lead out of a web page into the chat behind all this.
  useEffect(() => {
    const back = ({ target }: FocusEvent) => {
      const { current: el } = root;
      if (el && !el.contains(target as Node))
        el.querySelector<HTMLElement>("[data-level]:not([inert])")?.focus();
    };
    document.addEventListener("focusin", back);
    return () => document.removeEventListener("focusin", back);
  }, []);

  const closeFrom = (i: number) =>
    i ? setLevels(levels.slice(0, i)) : onClose();
  /** The same, by one of the buttons or a key and not by "back". */
  const leaveFrom = (i: number) => {
    const close = () => closeFrom(i);
    const hasPage = root.current?.querySelector("iframe");
    if (!hasPage || !goBackPast(levels.length - i, close)) close();
  };

  return (
    <div
      ref={root}
      className="pc-file-dialog fixed inset-0 z-[60] md:p-6!"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) leaveFrom(0);
      }}
    >
      <div className="relative mx-auto h-full max-w-[1400px] overflow-hidden bg-[var(--pc-side)] md:rounded-xl! md:border! md:border-[var(--pc-line)]! md:shadow-[0_24px_80px_rgba(0,0,0,0.5)]!">
        {levels.map((opened, i) => (
          <Level
            key={i}
            message={message}
            opened={opened}
            covered={i < levels.length - 1}
            archive={i > 0 ? levels[i - 1].file.fileName : null}
            onBack={() => closeFrom(i)}
            onLeave={() => leaveFrom(i)}
            onClose={() => leaveFrom(0)}
            onOpen={(opened) => setLevels([...levels.slice(0, i + 1), opened])}
          />
        ))}
      </div>
    </div>
  );
}

function Level({
  message,
  opened,
  covered,
  archive,
  onBack,
  onLeave,
  onClose,
  onOpen,
}: {
  message: ChatMessage;
  opened: Opened;
  /** Another one is on top of it. */
  covered: boolean;
  /** The archive it is out of. */
  archive: string | null;
  /** Someone went back in the browser. */
  onBack: () => void;
  /** Someone wants to go back, here. */
  onLeave: () => void;
  onClose: () => void;
  onOpen: (opened: Opened) => void;
}) {
  const { file, from } = opened;
  const nameOf = useNames();
  const is24h = useClock24h();
  const narrow = useNarrow();
  const root = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const [source, setSource] = useState(false);
  const [wrap, setWrap] = useState<boolean>();
  const { content, error, onFail, retry } = useContent(opened, source);
  const shown = content?.shown;
  const zooms = shown && ZOOMS[shown.is];
  const { zoom, zoomTo, closer, further } = useZoom(area, zooms ?? TEXT);
  const [note, say] = useNote();
  /** What is about to be saved, once they have said that they trust it. */
  const [asking, setAsking] = useState<Opened | null>(null);

  // The first one is closed by whoever shows this dialog.
  useBack(archive !== null, onBack);
  useEffect(() => {
    root.current?.focus({ preventScroll: true });
    return () => from.focus({ preventScroll: true });
  }, [from]);
  // The arrow keys then move what is in there, without a click into it.
  const ready = content !== null;
  useEffect(() => {
    const { current: el } = root;
    if (!ready || document.activeElement !== el) return;
    el?.querySelector<HTMLElement>("[data-scrolls]:not(iframe)")?.focus({
      preventScroll: true,
    });
  }, [ready]);

  const keys = useRef<(e: KeyboardEvent) => void>(undefined);
  useLayoutEffect(() => {
    keys.current = (e) => {
      const { current: el } = root;
      if (covered || !el) return;
      const question = el.querySelector<HTMLElement>("[role=dialog]");
      if (e.key === "Tab") return stayIn(question ?? el, e);
      if (question) return;
      const field = e.target instanceof HTMLInputElement ? e.target : null;
      const act = {
        // In a search it empties the field first.
        Escape: field?.value ? undefined : onLeave,
        ...(zooms &&
          !field && {
            "+": closer,
            "=": closer,
            "-": further,
            "0": () => zoomTo(1),
          }),
      }[e.key];
      if (!act || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      act();
    };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keys.current?.(e);
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);

  const save = (what: Opened) =>
    void what
      .bytes()
      .then((bytes) => toTake(bytes, what.file.fileName))
      .then((bytes) => saveBlob(bytes, what.file.fileName))
      .catch((e: Error) => say(plainError(e, "download this file")));
  const download = (what: Opened) =>
    isRisky(what.file.fileName) ? setAsking(what) : save(what);
  const entryOf = useCallback(
    (entry: Entry, from: HTMLElement): Opened => ({
      from,
      file: {
        ...{ ...file, id: entry.path, ref: "", mimeType: "" },
        fileName: entry.path.slice(entry.path.lastIndexOf("/") + 1),
        sizeBytes: entry.size,
      },
      bytes: async (signal) =>
        takeFile(
          {
            file: await opened.bytes(signal),
            name: file.fileName,
            path: entry.path,
          },
          signal,
        ),
    }),
    [file, opened],
  );

  const drawing = extensionOf(file.fileName) === "svg";
  const twoWays =
    source ||
    drawing ||
    shown?.is === "markdown" ||
    shown?.is === "page" ||
    (shown?.is === "sheets" && kindOf(file) === "table") ||
    (shown?.is === "text" && shown.spread);
  const wraps = shown?.is === "text" ? (wrap ?? shown.prose) : null;
  const bytes = content?.bytes;
  const tools = (
    <>
      {twoWays && !error && (
        <Tool
          label={source ? "Show it as it is meant" : "Show it as it is written"}
          lit={source}
          onClick={() => setSource(!source)}
        >
          <CodeIcon size={21} />
        </Tool>
      )}
      {wraps !== null && (
        <Tool
          label="Wrap long lines"
          on={wraps}
          onClick={() => setWrap(!wraps)}
        >
          <WrapIcon size={21} />
        </Tool>
      )}
      {zooms && (
        <>
          <Tool
            label="Smaller (−)"
            disabled={zoom <= zooms.least}
            onClick={further}
          >
            <MinusIcon size={21} />
          </Tool>
          {!narrow && (
            <button
              type="button"
              title="Usual size (0)"
              disabled={zoom === 1}
              onClick={() => zoomTo(1)}
              className="h-11 w-13 rounded-lg text-[13.5px] tabular-nums enabled:hover:bg-[var(--pc-hover)]"
            >
              {Math.round(zoom * 100)}%
            </button>
          )}
          <Tool
            label="Larger (+)"
            disabled={zoom >= zooms.most}
            onClick={closer}
          >
            <PlusIcon size={21} />
          </Tool>
        </>
      )}
      {bytes && (twoWays || shown?.is === "text") && (
        <Tool
          label="Copy the text"
          onClick={() => void copyText(file.fileName, bytes).then(say)}
        >
          <CopyIcon size={20} />
        </Tool>
      )}
      {bytes && sharesFile({ ...file, mimeType: typeToShow(file) }, bytes) && (
        <Tool
          label="Share"
          onClick={() =>
            void shareFile({ ...file, mimeType: typeToShow(file) }, bytes).then(
              (why) => why && say(why),
            )
          }
        >
          <ShareIcon size={21} />
        </Tool>
      )}
      <Tool label="Download" onClick={() => download(opened)}>
        <DownloadIcon size={21} />
      </Tool>
    </>
  );
  const author = nameOf(message.authorId, message.authorName);

  return (
    <div
      ref={root}
      data-level
      role="dialog"
      aria-modal="true"
      aria-label={file.fileName}
      tabIndex={-1}
      inert={covered}
      className={`absolute inset-0 flex flex-col bg-[var(--pc-side)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] outline-none! ${covered ? "invisible" : ""}`}
    >
      <header className="flex shrink-0 items-center gap-0.5 border-b border-[var(--pc-line)] bg-[var(--pc-chat)] px-1.5 pt-[max(4px,env(safe-area-inset-top))] pb-1 max-md:border-0!">
        {archive !== null && (
          <Tool label={`Back to ${archive}`} onClick={onLeave}>
            <ChevronIcon size={24} className="rotate-90" />
          </Tool>
        )}
        <div className="min-w-0 flex-1 px-2.5">
          <h2
            title={file.fileName}
            className="truncate text-[15px] leading-tight font-semibold"
          >
            {file.fileName}
          </h2>
          <p className="truncate text-[12.5px] text-[var(--pc-text-3)]">
            {formatBytes(file.sizeBytes)},{" "}
            {archive !== null ? (
              `in ${archive}`
            ) : (
              <>
                from {author},{" "}
                <time
                  dateTime={message.createdAt}
                  title={fullTime(message.createdAt, is24h)}
                >
                  {stamp(message.createdAt, is24h)}
                </time>
              </>
            )}
          </p>
        </div>
        {!narrow && tools}
        <Tool label="Close" onClick={onClose}>
          <CloseIcon size={23} />
        </Tool>
      </header>
      <div
        ref={area}
        data-file-inside
        {...(shown?.is !== "sheets" && {
          "data-scrolls": "",
          tabIndex: 0,
          role: "region",
          "aria-label": `Inside ${file.fileName}`,
        })}
        aria-busy={!content && !error}
        className={`pc-scroll relative min-h-0 flex-1 overscroll-contain outline-none! ${shown?.is === "sheets" || shown?.is === "page" ? "overflow-hidden" : "overflow-auto"} ${shown && ON_DARK.has(shown.is) ? "bg-[#17131f]" : ""}`}
      >
        {error ? (
          <Sentence
            text={error.message}
            onRetry={error instanceof Hopeless ? undefined : retry}
            onDownload={() => download(opened)}
          />
        ) : content ? (
          <Shield
            // Not before the other view is here: the old one may fail again.
            key={`${content.source}`}
            instead={
              <Sentence text={CANT} onDownload={() => download(opened)} />
            }
          >
            <View
              content={content}
              file={file}
              zoom={zoom}
              wrap={wrap}
              area={area}
              onFail={onFail}
              onOpen={(entry, from) => onOpen(entryOf(entry, from))}
              onDownload={(entry) => download(entryOf(entry, root.current!))}
            />
          </Shield>
        ) : (
          <Waiting size={file.sizeBytes} />
        )}
      </div>
      {narrow && (
        <div className="flex shrink-0 justify-around border-t border-[var(--pc-line)] bg-[var(--pc-chat)] px-1 pt-1 pb-[max(4px,env(safe-area-inset-bottom))]">
          {tools}
        </div>
      )}
      <div
        role="status"
        className="pointer-events-none absolute inset-x-0 bottom-20 z-20 flex justify-center px-6"
      >
        {note && (
          <p className="rounded-full bg-black/85 px-4 py-2 text-[14px]">
            {note}
          </p>
        )}
      </div>
      {asking && (
        <RiskyDownload
          message={message}
          file={asking.file}
          onClose={() => setAsking(null)}
          onDownload={() => save(asking)}
        />
      )}
    </div>
  );
}

function View({
  content: { bytes, shown },
  file,
  zoom,
  wrap,
  area,
  onFail,
  onOpen,
  onDownload,
}: {
  content: Content;
  file: Attachment;
  zoom: number;
  wrap: boolean | undefined;
  area: RefObject<HTMLElement | null>;
  onFail: (why: string) => void;
  onOpen: (entry: Entry, from: HTMLElement) => void;
  onDownload: (entry: Entry) => void;
}) {
  const media = { bytes, name: file.fileName, type: typeToDraw(file), onFail };
  switch (shown.is) {
    case "markdown":
      return (
        <div className="pc-doc-large" style={{ zoom }}>
          <div className="mx-auto max-w-[860px] py-2 max-md:py-0!">
            <MarkdownView shown={shown} />
            {shown.cut && <GoesOn />}
          </div>
        </div>
      );
    case "text":
      return (
        <div style={{ zoom }}>
          <TextView shown={shown} wrap={wrap} />
          {shown.cut && <GoesOn />}
        </div>
      );
    case "sheets":
      return <SheetsView shown={shown} size={zoom} />;
    case "word":
      return (
        <div style={{ zoom }}>
          <WordView shown={shown} />
          {shown.cut && <GoesOn />}
        </div>
      );
    case "slides":
      return (
        <>
          <SlidesView shown={shown} zoom={zoom} area={area} />
          {shown.cut && <GoesOn />}
        </>
      );
    case "archive":
      return (
        <ArchiveView shown={shown} onOpen={onOpen} onDownload={onDownload} />
      );
    case "page":
      return <PageStage page={shown} name={file.fileName} zoom={zoom} />;
    case "pdf":
      return <PdfView bytes={bytes} zoom={zoom} area={area} onFail={onFail} />;
    case "picture":
      return <PictureView {...media} zoom={zoom} area={area} />;
    case "video":
    case "audio":
      return <MediaView {...media} sound={shown.is === "audio"} />;
  }
}

const GoesOn = () => (
  <p className="px-4 py-6 text-center text-[14px] text-[var(--pc-text-2)]">
    This file goes on. Download it to see all of it.
  </p>
);

function Sentence({
  text,
  onRetry,
  onDownload,
}: {
  text: string;
  onRetry?: () => void;
  onDownload: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex h-full flex-col items-center justify-center gap-5 p-6 text-center"
    >
      <p className="max-w-[420px] text-[15px] text-[var(--pc-text-2)]">
        {text}
      </p>
      <div className="flex gap-2">
        {onRetry && <GhostButton onClick={onRetry}>Try again</GhostButton>}
        <PrimaryButton onClick={onDownload}>Download</PrimaryButton>
      </div>
    </div>
  );
}

/** Says what takes so long, if it does. */
function Waiting({ size }: { size: number }) {
  const [long, setLong] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLong(true), 900);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="pc-shimmer flex h-full items-center justify-center">
      {long && (
        <p role="status" className="text-[14px] text-[var(--pc-text-2)]">
          Loading {formatBytes(size)}…
        </p>
      )}
    </div>
  );
}

function Tool({
  on,
  lit = on,
  ...props
}: {
  label: string;
  /** For one that is on or off. */
  on?: boolean;
  /** It only looks on, where the label says already what a click does. */
  lit?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <IconButton
      active
      aria-pressed={on}
      className={`h-11 w-11 shrink-0 rounded-full! ${lit ? "bg-[var(--pc-raised)]!" : ""}`}
      {...props}
    />
  );
}

/** Tab goes round within the dialog. */
function stayIn(dialog: HTMLElement, e: KeyboardEvent): void {
  const stops = [
    ...dialog.querySelectorAll<HTMLElement>(
      "button:not(:disabled), a[href], input, iframe, audio, video, [tabindex='0']",
    ),
  ].filter((stop) => stop.checkVisibility());
  const at = stops.indexOf(document.activeElement as HTMLElement);
  const last = e.shiftKey ? 0 : stops.length - 1;
  if (at !== -1 && at !== last) return;
  e.preventDefault();
  stops.at(e.shiftKey ? -1 : 0)?.focus();
}

/** A word on how something went, for a moment. */
function useNote() {
  // A new object each time: the same words again get their full time.
  const [note, setNote] = useState<{ text: string | null }>({ text: null });
  useEffect(() => {
    const timer = note.text
      ? setTimeout(() => setNote({ text: null }), 2200)
      : undefined;
    return () => clearTimeout(timer);
  }, [note]);
  return [note.text, (text: string) => setNote({ text })] as const;
}
