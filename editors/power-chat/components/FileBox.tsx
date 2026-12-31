/**
 * A text file or a web page in a message, sent with it or written into it: how
 * it begins, as wide as the message and without a frame, for the message is
 * one. What to do with it floats on top (FileControls.tsx). It is loaded with
 * the first file that comes on the screen; until then MessageFiles.tsx keeps
 * its place. It is as high as what is in it, and folded when that is long
 * (file-room.ts).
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
import { flushSync } from "react-dom";
import type { Attachment, ChatMessage } from "../lib/api.js";
import { copyText, shareFile, sharesFile } from "../lib/file-actions.js";
import { OpenFile, useBytes } from "../lib/file-bytes.js";
import { kindOf } from "../lib/file-kinds.js";
import { isFolded, keepHeight, roomFor, useFold } from "../lib/file-room.js";
import { Hopeless } from "../lib/file-reader.js";
import { formatBytes } from "../lib/files.js";
import { pageGuard } from "../lib/heavy-page.js";
import { offerPage } from "../lib/page-actions.js";
import { plainError } from "../lib/plain-error.js";
import { type Control, FileControls } from "./FileControls.js";
import { PageInside } from "./FileInside.js";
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
  ShareIcon,
  WrapIcon,
} from "./icons.js";
import { PageFoot } from "./PageFoot.js";

type Start = { shown: Drawable; bytes: Blob };

/** What was read of the last files on the screen, by content. */
const kept = new Map<string, Start>();
const MOST_KEPT = 60;
/** Those that can't be shown: one made to be slow isn't tried again and again. */
const hopeless = new Map<string, Error>();

const guard = pageGuard(() => window.localStorage);
window.addEventListener("pagehide", guard.leave);
window.addEventListener("storage", ({ key }) => guard.heard(key));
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
        const text = plainError(error, "show this file");
        setFailed({
          key,
          error: error instanceof Hopeless ? error : new Error(text),
        });
      })
      .finally(() => done?.());
    return () => gone.abort();
  }, [seen, sent, key, source, bytesOf, attempt]);
  // Newer files push it out of `kept`, also while this one is on the screen.
  const [own, setOwn] = useState<{ key: string; start: Start } | null>(null);
  const found = kept.get(key);
  if (found && found !== own?.start) setOwn({ key, start: found });
  const start = found ?? (own?.key === key ? own.start : null);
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

/** What the line under a page says about it. */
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
  /** A page that was written into the message, and how to see its code there. */
  written?: { bytes: Blob; onCode: () => void };
  /** It has come near the screen. */
  seen: boolean;
  /** How a download goes, if there is one. */
  note?: string | null;
  onDownload: () => void;
}) {
  const openLarge = useContext(OpenFile);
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
  useEffect(
    () =>
      waits ? guard.onWrong(() => setWaits(guard.diedOf(name))) : undefined,
    [waits, name],
  );
  useEffect(() => (start ? guard.drawing(name) : undefined), [start, name]);
  // A new object each time: the same words again get their full time.
  const [said, setSaid] = useState<{ text: string | null }>({ text: null });
  const say = (text: string | null) => setSaid({ text });
  useEffect(() => {
    const timer = said.text
      ? setTimeout(() => setSaid({ text: null }), 2500)
      : undefined;
    return () => clearTimeout(timer);
  }, [said]);

  const { ref } = file;
  const fold = useFold(file);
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
      setMore(isFolded(el.scrollHeight, fold));
      // A page says it itself, and its code is another matter.
      if (!shownPage && !source) keepHeight(ref, el.scrollHeight);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    // A page gets its height once it is drawn.
    if (el.firstElementChild) watch.observe(el.firstElementChild);
    return () => watch.disconnect();
  }, [start, open, wrap, run.running, shownPage, source, ref, fold]);

  const canRun = !!shownPage && run.some && run.url !== null;
  const folds = !!start && more;
  const unfold = useCallback(() => setOpen(true), []);
  const enlarge = (from: HTMLElement) =>
    openLarge?.(message, file, from, written?.bytes);
  /** Someone went with Tab to a link that is folded away. */
  const onFocus = ({ currentTarget: el, target }: FocusEvent<HTMLElement>) => {
    if (open) return;
    const { bottom } = el.getBoundingClientRect();
    if (target.getBoundingClientRect().bottom > bottom) return setOpen(true);
    // A link that moves while the mouse is down on it wouldn't open.
    if (el.scrollTop === 0 || !target.matches(":focus-visible")) return;
    // Browsers scroll to it before they say so, which hides the beginning.
    flushSync(() => setOpen(true));
    el.scrollTop = 0;
    target.scrollIntoView({ block: "nearest" });
  };
  useEffect(() => {
    const { current: el } = box;
    if (!el || !isPage || written) return;
    offerPage(el, () => (start ? { html: start.bytes, others: [] } : null));
  }, [isPage, written, start]);

  const controls = (): Control[] => {
    const shown = start?.shown;
    const list: Control[] = [];
    if (folds)
      list.push({
        label: open ? "Show less" : "Show all",
        icon: <ChevronIcon size={17} className={open ? "rotate-180" : ""} />,
        quick: true,
        aria: { "aria-expanded": open },
        onSelect: () => setOpen(!open),
      });
    if (source || isPage || (shown && isMeant(shown)))
      list.push({
        ...(isPage
          ? source
            ? { label: "Show the page", icon: <EyeIcon size={17} /> }
            : { label: "Show the code", icon: <CodeIcon size={17} /> }
          : {
              label: source
                ? "Show it as it is meant"
                : "Show it as it is written",
              icon: <CodeIcon size={17} />,
              on: source,
            }),
        quick: true,
        onSelect: () => {
          if (written) return written.onCode();
          run.stop();
          setWaits(false);
          setSource(!source);
        },
      });
    list.push(
      {
        label: "Open large",
        icon: <ExpandIcon size={17} />,
        quick: true,
        aria: { "aria-haspopup": "dialog" },
        onSelect: enlarge,
      },
      {
        label: "Download",
        icon: <DownloadIcon size={17} />,
        onSelect: onDownload,
      },
    );
    if (!start) return list;
    const { bytes } = start;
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
    if (shown?.is === "text") {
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
      aria-label={file.fileName}
      className="group/file mb-1 w-full"
    >
      {/* A line shows how far it goes: a page could look like a message. */}
      <div
        className={`relative rounded outline-1 outline-offset-4 group-hover/file:outline-[var(--pc-line)]! group-has-[[data-pointed]]/file:outline-[var(--pc-line)]! group-has-[:focus-visible]/file:outline-[var(--pc-line)]! ${
          run.running ? "outline-[var(--pc-line)]" : "outline-transparent"
        }`}
      >
        <div
          ref={inside}
          id={id}
          data-file-inside
          data-folded={(folds && !open) || undefined}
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
              ? "overflow-hidden rounded"
              : `pc-scroll overflow-x-auto ${open ? "overflow-y-auto" : "overflow-y-hidden"}`
          }
          style={
            !start
              ? waits || error
                ? // A sentence may need more room than a small file.
                  { display: "grid", minHeight: roomFor(file, fold) }
                : { height: roomFor(file, fold) }
              : !open
                ? { maxHeight: more ? fold : undefined }
                : shownPage
                  ? undefined
                  : { maxHeight: `max(${fold}px, 80dvh)` }
          }
        >
          {shownPage ? (
            <PageInside
              page={shownPage}
              name={file.fileName}
              of={file.ref}
              room={roomFor(file, fold)}
              run={run}
            />
          ) : start ? (
            <FileStart
              shown={start.shown}
              open={open}
              wrap={wrap}
              onUnfold={folds && !open ? unfold : undefined}
            />
          ) : (
            <div
              className={`flex h-full min-w-0 flex-col items-center justify-center px-6 text-center text-[13.5px] text-[var(--pc-text-2)] ${loads ? "pc-shimmer" : ""}`}
            >
              {(waits || error) && (
                <p className="max-w-full truncate font-medium text-[var(--pc-text)]">
                  {file.fileName}
                </p>
              )}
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
          {/* Folded, it is there too: it counts for how high all of it is. */}
          {start && goesOn(start.shown) && (
            <button
              type="button"
              tabIndex={folds && !open ? -1 : undefined}
              onClick={(e) => enlarge(e.currentTarget)}
              className="sticky left-0 block py-3 text-[14px] text-[#8fb8ff] hover:underline"
            >
              There is more. Open the whole file
            </button>
          )}
        </div>
        {folds && !open && (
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
        <FileControls
          name={file.fileName}
          size={formatBytes(file.sizeBytes)}
          said={note ?? said.text}
          folded={folds && !open}
          controls={controls()}
        />
      </div>
      <PageFoot
        about={shownPage ? aboutPage(shownPage, run) : ""}
        choices={[
          ...(folds && open
            ? [{ label: "Show less", onSelect: () => setOpen(false) }]
            : []),
          ...(written && (error || waits)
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
    </section>
  );
}
