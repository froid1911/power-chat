/**
 * A web page opened large. First as it looks, without what acts in it and
 * without anything from the internet. Where that leaves something out, a line
 * above says so, and lets it run: in a frame of Switchboard's that the page
 * can't get out of (see run-page.ts there). Nobody's choice is remembered.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { useClock24h } from "../lib/clock.js";
import { pageOnClock } from "../lib/own-clock.js";
import { useChat } from "../lib/chat.js";
import type { Wants } from "../lib/page-wants.js";
import { runnable, saidIn } from "../lib/run-page.js";
import { type CleanPage, frameLook, PageView } from "./FilePage.js";
import { GhostButton } from "./ui.js";

/** How it goes, or why it doesn't run any more. */
type State = "runs" | "gone" | "left" | "failed";

/** How long the frame may take to come from Switchboard. */
const START_MS = 15_000;
/** A page may open so many links: one for a click, with a moment between. */
const LINK_EVERY_MS = 1000;

const LEFT_OUT = ({ scripts, internet }: Wants) =>
  scripts && internet
    ? "This page has scripts and loads things from the internet. Both are left out here."
    : scripts
      ? "This page has scripts, which are left out here."
      : "This page loads things from the internet, which are left out here.";
const RUNS =
  "This page is running, cut off from the chat and your account. Whoever made it can tell that it was opened. Don't enter passwords in it.";
const GONE =
  "This page wanted to go to another address, which it can't do in here.";
const LEFT = "This page was stopped, as the chat was about to be left.";
const NO_START = "The page couldn't be started. Look at your connection.";
const OLD =
  "To run it here, this Switchboard needs a newer version of Power Chat.";

/** Lets a page run, once its reader says so. */
export function useRun(wants: Wants | undefined) {
  const { api } = useChat();
  const some = !!wants && (wants.scripts || wants.internet);
  /** Where it runs: null where it can't, undefined until that is known. */
  const [url, setUrl] = useState<string | null>();
  const [running, setRunning] = useState(false);
  const [state, setState] = useState<State>("runs");
  /** Counts up with each start and stop: an answer for an earlier one comes too late. */
  const turn = useRef(0);
  useEffect(() => {
    if (!some) return;
    let live = true;
    api.runUrl().then(
      (url) => live && setUrl(url),
      // Asked again when they press the button.
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [api, some]);

  const run = async () => {
    const own = ++turn.current;
    setState("runs");
    try {
      const to = url === undefined ? await api.runUrl() : url;
      setUrl(to);
      if (own === turn.current) setRunning(to !== null);
    } catch {
      if (own === turn.current) setState("failed");
    }
  };
  const onState = useCallback((state: State) => {
    setState(state);
    if (state === "failed" || state === "left") setRunning(false);
  }, []);
  const stop = useCallback(() => {
    turn.current++;
    setRunning(false);
  }, []);
  return { some, url, running, state, run, stop, onState };
}

export function PageStage({
  page: { html, raw, wants, dark },
  name,
  zoom,
}: {
  page: CleanPage;
  name: string;
  zoom: number;
}) {
  const { some, url, running, state, run, stop, onState } = useRun(wants);
  const text = running
    ? state === "gone"
      ? GONE
      : RUNS
    : state === "failed"
      ? NO_START
      : state === "left"
        ? LEFT
        : LEFT_OUT(wants);
  return (
    <div className="flex h-full flex-col">
      {some && (
        <div className="flex shrink-0 items-center gap-3 border-b border-[var(--pc-line)] bg-[var(--pc-side)] py-1.5 pr-2 pl-4">
          <p
            role="status"
            className="min-w-0 flex-1 text-[13px] leading-snug text-[var(--pc-text-2)]"
          >
            {text}
            {!running && url === null && ` ${OLD}`}
          </p>
          {url !== null && (
            <GhostButton
              className="shrink-0 bg-[var(--pc-raised)] max-md:h-11!"
              onClick={() => (running ? stop() : void run())}
            >
              {running ? "Stop" : state === "failed" ? "Try again" : "Run it"}
            </GhostButton>
          )}
        </div>
      )}
      {/* A browser draws the frame a moment before the page: white behind a
          dark one would flash. */}
      <div
        className={`relative min-h-0 flex-1 overflow-hidden ${dark && !running ? "" : "bg-white"}`}
      >
        {running && url ? (
          <Running
            {...{ url, raw, name, zoom, onState }}
            hasBase={wants.base}
          />
        ) : (
          <PageView {...{ html, name, zoom }} dark={dark ? true : undefined} />
        )}
      </div>
    </div>
  );
}

type RunProps = {
  url: string;
  raw: string;
  hasBase: boolean;
  name: string;
  zoom: number;
  onState: (state: State) => void;
  /** How high the page is, for one that runs in a message. */
  onHeight?: (height: number) => void;
};

// The outer frame accepts a page only once.
export function Running(props: RunProps) {
  const is24h = useClock24h();
  const raw = pageOnClock(props.raw, is24h);
  return (
    <RunFrame
      key={raw === props.raw ? "original" : String(is24h)}
      {...props}
      raw={raw}
    />
  );
}

function RunFrame({
  url,
  raw,
  hasBase,
  name,
  zoom,
  onState,
  onHeight,
}: RunProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  /** It gets the page once, whoever asks again. */
  const given = useRef(false);
  const lastLink = useRef(0);
  // As soon as the frame is there, so that nothing it says is missed.
  useLayoutEffect(() => {
    const timer = setTimeout(() => {
      if (!given.current) onState("failed");
    }, START_MS);
    const hear = ({ source, data }: MessageEvent) => {
      // The page itself is a frame further in, and talks to nobody but that.
      const { contentWindow } = frame.current ?? {};
      if (!contentWindow || source !== contentWindow) return;
      const said = saidIn(data);
      if (said?.is === "ready") {
        if (given.current) return;
        given.current = true;
        // Its origin has no name that could be given here.
        contentWindow.postMessage({ html: runnable(raw, hasBase) }, "*");
      } else if (said?.is === "link") {
        // Only after a click or a key in the page: not the one that ran it,
        // and also where the browser lets this site open whatever it wants.
        if (document.activeElement !== frame.current) return;
        if ("userActivation" in navigator && !navigator.userActivation.isActive)
          return;
        const at = Date.now();
        if (at - lastLink.current < LINK_EVERY_MS) return;
        lastLink.current = at;
        window.open(said.to, "_blank", "noopener,noreferrer");
      } else if (said?.is === "height") onHeight?.(said.height);
      else if (said) onState(said.is);
    };
    window.addEventListener("message", hear);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("message", hear);
    };
  }, [raw, hasBase, onState, onHeight]);

  // Firefox and Safari let the page go back in the history of the whole tab,
  // and so out of the chat. There the browser asks first. Safari asks only
  // once, so the page is gone by the time that question is answered.
  useEffect(() => {
    if ("userAgentData" in navigator) return;
    const ask = (e: Event) => {
      e.preventDefault();
      flushSync(() => onState("left"));
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [onState]);

  return (
    <iframe
      ref={frame}
      data-scrolls
      title={name}
      src={url}
      sandbox="allow-scripts allow-forms"
      allow=""
      referrerPolicy="no-referrer"
      {...frameLook(zoom)}
    />
  );
}
