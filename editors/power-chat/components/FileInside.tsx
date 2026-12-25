/**
 * A web page right in a message: as high as it is, and running in its place
 * if its reader said so. See FilePage.tsx and FileRun.tsx for its frames.
 */
import { useCallback, useEffect, useState } from "react";
import { asksWindow, FOLDED, follower } from "../lib/page-height.js";
import { type CleanPage, PageView } from "./FilePage.js";
import { Running, type useRun } from "./FileRun.js";
import { PlayIcon } from "./icons.js";

/** Of the last pages on the screen, so that the chat doesn't move for them again. */
const heights = new Map<string, number>();
const MOST_KEPT = 200;
/** A page that says nothing is shown after so long as high as a folded one. */
const QUIET_MS = 1500;

function useHeight(of: string) {
  const [height, setHeight] = useState(() => heights.get(of) ?? null);
  const [follow] = useState(follower);
  const onHeight = useCallback(
    (said: number) => {
      const next = follow(said, Date.now());
      heights.delete(of);
      heights.set(of, next);
      const [oldest] = heights.keys();
      if (heights.size > MOST_KEPT) heights.delete(oldest);
      setHeight(next);
    },
    [of, follow],
  );
  return [height, onHeight] as const;
}

type Run = ReturnType<typeof useRun>;

function Still({
  page,
  name,
  of,
}: {
  page: CleanPage;
  name: string;
  of: string;
}) {
  const [height, onHeight] = useHeight(of);
  const [quiet, setQuiet] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setQuiet(true), QUIET_MS);
    return () => clearTimeout(timer);
  }, []);
  const known = height !== null || quiet;
  return (
    <div
      className={known ? "relative bg-white" : "pc-shimmer relative"}
      style={{ height: height ?? FOLDED }}
    >
      <div className={known ? "" : "invisible"}>
        <PageView html={page.html} name={name} onHeight={onHeight} />
      </div>
    </div>
  );
}

function Moving({
  page: { raw, wants },
  name,
  url,
  onState,
}: {
  page: CleanPage;
  name: string;
  url: string;
  onState: Run["onState"];
}) {
  const [follow] = useState(follower);
  const [height, setHeight] = useState(FOLDED);
  // One that goes by its window gets one that stays as it is.
  const [stays] = useState(() => asksWindow(raw));
  const onHeight = useCallback(
    (said: number) => {
      if (!stays) setHeight(follow(said, Date.now()));
    },
    [stays, follow],
  );
  return (
    <div className="relative bg-white" style={{ height }}>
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
  run: { url, running, run, onState },
}: {
  page: CleanPage;
  name: string;
  /** Which page it is, by its content. */
  of: string;
  run: Run;
}) {
  if (running && url) return <Moving {...{ page, name, url, onState }} />;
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
  return <Still key={of} {...{ page, name, of }} />;
}
