/**
 * A text file in a message: how it begins, and a bar to unfold it, to see it
 * as it is written, to open it large, and for the rest. It is loaded with the
 * first file that comes on the screen; until then MessageFiles.tsx keeps its
 * place. It is as high as what is in it, and folded when that is long
 * (file-room.ts). One that was written into the message rather than
 * sent with it (CodeBlock.tsx) is no file, and has no bar.
 */
import {
  type FocusEvent,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Attachment, ChatMessage } from "../lib/api.js";
import { copyText, shareFile, sharesFile } from "../lib/file-actions.js";
import { OpenFile, useBytes } from "../lib/file-bytes.js";
import { kindOf } from "../lib/file-kinds.js";
import { FILE_FOLDED, isFolded, keepRoom, roomFor } from "../lib/file-room.js";
import { Hopeless } from "../lib/file-reader.js";
import { formatBytes } from "../lib/files.js";
import { pageGuard } from "../lib/heavy-page.js";
import { useNarrow } from "../lib/narrow.js";
import { offerPage } from "../lib/page-actions.js";
import { FOLDED } from "../lib/page-height.js";
import { PageInside } from "./FileInside.js";
import { type Choice, FileMenu } from "./FileMenu.js";
import type { CleanPage, Drawable } from "./FilePage.js";
import { useRun } from "./FileRun.js";
import { FileStart, goesOn, isMeant, readStart } from "./FileStart.js";
import {
  ChevronIcon,
  CodeIcon,
  CopyIcon,
  DownloadIcon,
  ExpandIcon,
  EyeIcon,
  MoreIcon,
  ShareIcon,
  WrapIcon,
} from "./icons.js";
import { PageFoot } from "./PageFoot.js";
import { GhostButton, IconButton } from "./ui.js";

type Start = { shown: Drawable; bytes: Blob };

/** What was read of the last files on the screen, by content. */
const kept = new Map<string, Start>();
const MOST_KEPT = 60;
/** Those that can't be shown: one made to be slow isn't tried again and again. */
const hopeless = new Map<string, Error>();

const guard = pageGuard(() => window.localStorage);
window.addEventListener("pagehide", guard.leave);
/** Longer than a file in a message may be read. */
const READING_MS = 30_000;
/** A page as its code is harmless, whatever it does as a page. */
const guardName = (file: Attachment, source: boolean) =>
  source ? `source ${file.ref}` : file.ref;

/** Reads how a file begins, as soon as `seen` says that it is near the screen. */
function useStart(
  message: ChatMessage,
  file: Attachment,
  seen: boolean,
  source: boolean,
  given?: Blob,
) {
  const bytesOf = useBytes();
  const key = `${source ? "source" : "shown"} ${file.fileName} ${file.ref}`;
  const [failed, setFailed] = useState<{ key: string; error: Error } | null>(
    null,
  );
  const [, setLoaded] = useState(0);
  const [attempt, setAttempt] = useState(0);
  // The server hands a file out once it has the message.
  const sent =
    !!given || (!message.pending && !message.failed && !message.waiting);
  // A reaction makes the message a new one, with the same files.
  const latest = useRef({ message, file, given });
  useEffect(() => {
    latest.current = { message, file, given };
  });
  useEffect(() => {
    if (!seen || !sent || kept.has(key) || hopeless.has(key)) return;
    const gone = new AbortController();
    const { signal } = gone;
    let done: (() => void) | undefined;
    const read = async () => {
      const { message, file, given } = latest.current;
      const bytes = given ?? (await bytesOf(message, file));
      const begins = () => {
        done ??= guard.drawing(guardName(file, source), READING_MS);
      };
      const shown = await readStart(file, bytes, source, signal, begins);
      kept.set(key, { shown, bytes });
      const [oldest] = kept.keys();
      if (kept.size > MOST_KEPT) kept.delete(oldest);
      if (!signal.aborted) setLoaded((n) => n + 1);
    };
    read()
      .catch((error: Error) => {
        if (signal.aborted) return;
        if (error instanceof Hopeless) hopeless.set(key, error);
        setFailed({ key, error });
      })
      .finally(() => done?.());
    return () => gone.abort();
  }, [seen, sent, key, source, bytesOf, attempt]);
  const start = kept.get(key) ?? null;
  const error =
    hopeless.get(key) ?? (failed?.key === key ? failed.error : null);
  return {
    start,
    error,
    loads: seen && sent && !start && !error,
    retry: () => {
      setFailed(null);
      setAttempt((n) => n + 1);
    },
  };
}

const BUTTON = "h-9 w-9 shrink-0 max-md:h-11! max-md:w-11!";

/** What the bar says about a page, besides how large it is. */
function aboutPage(
  { wants }: CleanPage,
  { running, state }: ReturnType<typeof useRun>,
): string {
  if (state === "failed") return "It couldn't be started. Try again.";
  if (state === "left") return "Stopped, as the chat was about to be left.";
  if (running)
    return state === "gone"
      ? "It wanted to go to another address, which it can't do in here."
      : "Running, cut off from the chat. Don't enter passwords in it.";
  if (wants.scripts) return "Without its scripts";
  return wants.internet ? "Without what it loads from the internet" : "";
}

const FRAME =
  "overflow-hidden rounded-lg border border-[var(--pc-line)] bg-[var(--pc-side)]";

export function FileBox({
  message,
  file,
  seen,
  note,
  written,
  onDownload,
}: {
  message: ChatMessage;
  file: Attachment;
  /** A page that was written into the message, and how to see its code. */
  written?: { bytes: Blob; onCode: () => void };
  /** It has come near the screen. */
  seen: boolean;
  /** How a download goes, if there is one. */
  note?: string | null;
  onDownload?: () => void;
}) {
  const openLarge = useContext(OpenFile);
  const narrow = useNarrow();
  const id = useId();
  const [open, setOpen] = useState(false);
  const isPage = kindOf(file) === "page";
  const [source, setSource] = useState(
    () => isPage && !written && guard.diedOf(file.ref),
  );
  const [wrap, setWrap] = useState<boolean>();
  /** The app ended with this file on the screen. Nobody has asked for it since. */
  const [waits, setWaits] = useState(() =>
    guard.diedOf(guardName(file, source)),
  );
  const { start, error, loads, retry } = useStart(
    ...([message, file, seen && !waits, source, written?.bytes] as const),
  );
  const shownPage = start?.shown.is === "page" ? start.shown : null;
  const run = useRun(shownPage?.wants);
  const name = guardName(file, source);
  useEffect(() => (start ? guard.drawing(name) : undefined), [start, name]);
  /** The button that the menu is open at. */
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [said, say] = useState<string | null>(null);
  useEffect(() => {
    const timer = said ? setTimeout(() => say(null), 2500) : undefined;
    return () => clearTimeout(timer);
  }, [said]);

  const { ref } = file;
  const box = useRef<HTMLElement>(null);
  const inside = useRef<HTMLDivElement>(null);
  /** More than fits. Until it is known, it looks as if there is. */
  const [more, setMore] = useState(true);
  // Before it is painted, or a short one would be folded for a moment.
  useLayoutEffect(() => {
    const { current: el } = inside;
    if (!el || !start || open) return;
    el.scrollTop = 0;
    const measure = () => {
      if (shownPage) return setMore(el.scrollHeight > el.clientHeight + 4);
      setMore(isFolded(el.scrollHeight));
      if (!source) keepRoom(ref, el.scrollHeight);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    // A page gets its height once it is drawn.
    if (el.firstElementChild) watch.observe(el.firstElementChild);
    return () => watch.disconnect();
  }, [start, open, wrap, run.running, shownPage, source, ref]);

  const canRun = !!shownPage && run.some && run.url !== null;
  const about = note ?? said ?? (shownPage ? aboutPage(shownPage, run) : "");
  const enlarge = (from: HTMLElement) => openLarge?.(message, file, from);
  /** Someone went with Tab to a link that is folded away. */
  const onFocus = (e: FocusEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (!open && e.target.getBoundingClientRect().bottom > box.bottom)
      setOpen(true);
  };

  const twoWays = source || isPage || (!!start && isMeant(start.shown));
  const other = {
    ...(isPage
      ? source
        ? { label: "Show the page", icon: <EyeIcon size={18} />, on: undefined }
        : {
            label: "Show the code",
            icon: <CodeIcon size={18} />,
            on: undefined,
          }
      : {
          label: source ? "Show it as it is meant" : "Show it as it is written",
          icon: <CodeIcon size={18} />,
          on: source,
        }),
    onSelect: () => {
      run.stop();
      setWaits(false);
      setSource(!source);
    },
  };
  useEffect(() => {
    const { current: el } = box;
    if (!el || !isPage || written) return;
    offerPage(el, () => (start ? { html: start.bytes, others: [] } : null));
  }, [isPage, written, start]);
  const choices = (): Choice[] => {
    const list: Choice[] = [
      {
        label: "Download",
        icon: <DownloadIcon size={17} />,
        onSelect: () => onDownload?.(),
      },
    ];
    if (!start) return list;
    const { shown, bytes } = start;
    if (sharesFile(file, bytes))
      list.push({
        label: "Share",
        icon: <ShareIcon size={17} />,
        onSelect: () => void shareFile(file, bytes).then(say),
      });
    list.push({
      label: "Copy the text",
      icon: <CopyIcon size={17} />,
      onSelect: () => void copyText(file.fileName, bytes).then(say),
    });
    if (twoWays && narrow) list.push(other);
    if (shown.is === "text") {
      const wraps = wrap ?? shown.prose;
      list.push({
        label: wraps ? "Don't wrap long lines" : "Wrap long lines",
        icon: <WrapIcon size={17} />,
        onSelect: () => setWrap(!wraps),
      });
    }
    return list;
  };
  return (
    <section
      ref={box}
      data-page={(isPage && !written) || undefined}
      aria-label={
        written ? file.fileName.replace(/\.html$/, "") : file.fileName
      }
      className={`${isPage ? "w-[720px]" : "w-[600px]"} max-w-full ${written ? "" : FRAME}`}
    >
      <div className={`relative ${written ? FRAME : ""}`}>
        <div
          ref={inside}
          id={id}
          data-file-inside
          onFocus={onFocus}
          // A place in the page that is folded away was looked for.
          onScroll={({ currentTarget: el }) => {
            if (!shownPage || open || el.scrollTop < 5) return;
            el.scrollTop = 0;
            setOpen(true);
          }}
          // What scrolls has to be reachable without a mouse.
          {...(open &&
            !shownPage && {
              tabIndex: 0,
              role: "region",
              "aria-label": `Inside ${file.fileName}`,
            })}
          className={
            shownPage
              ? "overflow-hidden"
              : `pc-scroll overflow-x-auto ${open ? "overflow-y-auto" : "overflow-y-hidden"}`
          }
          style={
            shownPage
              ? { maxHeight: open ? undefined : FOLDED }
              : !start
                ? { height: roomFor(file) }
                : open
                  ? { maxHeight: `max(${FILE_FOLDED}px, 60dvh)` }
                  : { maxHeight: more ? FILE_FOLDED : undefined }
          }
        >
          {shownPage ? (
            <PageInside
              page={shownPage}
              name={file.fileName}
              of={file.ref}
              run={run}
            />
          ) : start ? (
            <FileStart shown={start.shown} open={open} wrap={wrap} />
          ) : (
            <div
              className={`flex flex-col items-center justify-center px-6 text-center text-[13.5px] text-[var(--pc-text-2)] ${loads ? "pc-shimmer" : ""}`}
              style={{ height: roomFor(file) }}
            >
              {waits && (
                <>
                  <p>
                    The app closed the last time that this{" "}
                    {written ? "page" : "file"} was shown.
                  </p>
                  <button
                    type="button"
                    onClick={() => setWaits(false)}
                    className="px-3 py-1.5 text-[#8fb8ff] hover:underline max-md:py-3!"
                  >
                    Show it again
                  </button>
                </>
              )}
              {error && <p>{error.message}</p>}
              {error && !(error instanceof Hopeless) && (
                <button
                  type="button"
                  onClick={retry}
                  className="px-3 py-1.5 text-[#8fb8ff] hover:underline max-md:py-3!"
                >
                  Try again
                </button>
              )}
            </div>
          )}
          {start && open && goesOn(start.shown) && (
            <button
              type="button"
              onClick={(e) => enlarge(e.currentTarget)}
              className="sticky left-0 block px-4 py-3 text-[14px] text-[#8fb8ff] hover:underline"
            >
              There is more. Open the whole file
            </button>
          )}
        </div>
        {start && more && !open && (
          <div
            className={`pointer-events-none absolute inset-x-0 bottom-0 bg-linear-to-t to-transparent ${written ? "h-20 from-black/60" : shownPage ? "h-6 from-black/25" : "h-12 from-[var(--pc-side)]"}`}
          />
        )}
        {written && start && more && !open && (
          <button
            type="button"
            aria-expanded={false}
            aria-controls={id}
            onClick={() => setOpen(true)}
            className="absolute bottom-3 left-1/2 flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-full bg-[var(--pc-raised)] pr-2.5 pl-3.5 text-[13px] font-medium text-[var(--pc-text)] shadow-[0_4px_16px_rgba(0,0,0,0.4)] hover:brightness-115 max-md:h-11! max-md:pr-4! max-md:pl-5!"
          >
            Show all
            <ChevronIcon size={15} />
          </button>
        )}
      </div>
      {written ? (
        <PageFoot
          about={about}
          choices={[
            ...(open && more
              ? [{ label: "Show less", onSelect: () => setOpen(false) }]
              : []),
            ...(error || waits
              ? [{ label: "Show the code", onSelect: written.onCode }]
              : []),
            ...(canRun
              ? [
                  {
                    label: run.running ? "Stop" : "Run it",
                    onSelect: () => (run.running ? run.stop() : void run.run()),
                  },
                ]
              : []),
          ]}
        />
      ) : (
        <div className="flex items-center gap-1 border-t border-[var(--pc-line)] bg-[var(--pc-chat)] p-1.5">
          <IconButton
            label={open ? "Fold" : "Unfold"}
            aria-expanded={open}
            aria-controls={id}
            disabled={!start || (!open && !more)}
            onClick={() => setOpen(!open)}
            className={`${BUTTON} bg-[var(--pc-raised)]/60`}
          >
            <ChevronIcon size={18} className={open ? "rotate-180" : ""} />
          </IconButton>
          <div className="min-w-0 flex-1 px-1.5">
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={(e) => enlarge(e.currentTarget)}
              className="block max-w-full truncate text-left text-[14px] leading-tight font-medium hover:underline max-md:relative! max-md:-my-[13px]! max-md:py-[13px]!"
            >
              {file.fileName}
            </button>
            <span
              role="status"
              className="block truncate text-[12px] text-[var(--pc-text-3)]"
            >
              {about || formatBytes(file.sizeBytes)}
            </span>
          </div>
          {canRun && (
            <GhostButton
              className="shrink-0 bg-[var(--pc-raised)] max-md:h-11!"
              onClick={() => (run.running ? run.stop() : void run.run())}
            >
              {run.running ? "Stop" : "Run"}
            </GhostButton>
          )}
          {twoWays && !narrow && (
            <IconButton
              label={other.label}
              aria-pressed={other.on}
              onClick={other.onSelect}
              className={`${BUTTON} ${other.on ? "bg-[var(--pc-raised)]" : ""}`}
            >
              {other.icon}
            </IconButton>
          )}
          <IconButton
            label="Open large"
            aria-haspopup="dialog"
            onClick={(e) => enlarge(e.currentTarget)}
            className={BUTTON}
          >
            <ExpandIcon size={18} />
          </IconButton>
          <IconButton
            label="More"
            aria-haspopup="menu"
            aria-expanded={menu !== null}
            onClick={(e) => setMenu(menu ? null : e.currentTarget)}
            className={BUTTON}
          >
            <MoreIcon size={18} />
          </IconButton>
        </div>
      )}
      {menu && <FileMenu from={menu} choices={choices()} onClose={closeMenu} />}
    </section>
  );
}
