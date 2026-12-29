/**
 * A web page right in a message: as high as it is, and running in its place
 * if its reader said so. See FilePage.tsx and FileRun.tsx for its frames.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { heightOf, keepHeight } from "../lib/file-room.js";
import { asksWindow, follower } from "../lib/page-height.js";
import { type CleanPage, PageView } from "./FilePage.js";
import { Running, type useRun } from "./FileRun.js";
import { PlayIcon } from "./icons.js";

/** A page that says nothing is shown after so long, as high as it was guessed. */
const QUIET_MS = 1500;

/** Follows the height that a page in this place says, for `tell`. */
function useHeight(tell: (height: number) => void) {
  const place = useRef<HTMLDivElement>(null);
  const [follow] = useState(follower);
  const onHeight = useCallback(
    (said: number) =>
      tell(follow(said, Date.now(), place.current?.clientWidth ?? 0)),
    [tell, follow],
  );
  return [place, onHeight] as const;
}

type Run = ReturnType<typeof useRun>;

function Still({
  page,
  name,
  of,
  room,
}: {
  page: CleanPage;
  name: string;
  of: string;
  room: number;
}) {
  // The chat doesn't move again for a page that was on the screen before.
  const [height, setHeight] = useState(() => heightOf(of) ?? null);
  const [place, onHeight] = useHeight(
    useCallback(
      (height: number) => {
        keepHeight(of, height);
        setHeight(height);
      },
      [of],
    ),
  );
  const [quiet, setQuiet] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setQuiet(true), QUIET_MS);
    return () => clearTimeout(timer);
  }, []);
  const known = height !== null || quiet;
  return (
    <div
      ref={place}
      className={`relative overflow-hidden rounded-xl ${known ? "" : "pc-shimmer"}`}
      style={{ height: height ?? room }}
    >
      <div className={known ? "" : "invisible"}>
        <PageView {...{ html: page.html, name, onHeight }} dark={page.dark} />
      </div>
    </div>
  );
}

function Moving({
  page: { raw, wants },
  name,
  url,
  room,
  onState,
}: {
  page: CleanPage;
  name: string;
  url: string;
  room: number;
  onState: Run["onState"];
}) {
  const [height, setHeight] = useState(room);
  // One that goes by its window gets one that stays as it is.
  const [stays] = useState(() => asksWindow(raw));
  const [place, onHeight] = useHeight(setHeight);
  return (
    <div
      ref={place}
      className="relative bg-white"
      style={{ height: stays ? room : height }}
    >
      <Running
        {...{ url, raw, name, onState, onHeight }}
        hasBase={wants.base}
        zoom={1}
      />
    </div>
  );
}

export function PageInside({
  page,
  name,
  of,
  room,
  run: { url, running, run, onState },
}: {
  page: CleanPage;
  name: string;
  /** Which page it is, by its content. */
  of: string;
  /** How high it is until it says so itself. */
  room: number;
  run: Run;
}) {
  if (running && url) return <Moving {...{ page, name, url, room, onState }} />;
  if (page.empty && page.wants.scripts && url !== null)
    return (
      <div className="flex h-[168px] flex-col items-center justify-center gap-3 px-6 text-center text-[13.5px] text-[var(--pc-text-2)]">
        <button
          type="button"
          onClick={() => void run()}
          className="flex h-11 items-center gap-2 rounded-lg bg-[var(--pc-raised)] px-4 text-[14px] font-medium text-[var(--pc-text)] hover:brightness-110"
        >
          <PlayIcon size={15} />
          Run this page
        </button>
        Its scripts draw all of it, so there is nothing to see before.
      </div>
    );
  return <Still key={of} {...{ page, name, of, room }} />;
}
