import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  botFolds,
  startsOpen,
  useBotFolding,
  foldFor,
  PREVIEW,
} from "../lib/bot-fold.js";
import { useNarrow } from "../lib/narrow.js";

export const Folded = createContext<"preview" | "details" | false | null>(null);

/** Keep the full content measurable, including after a change of width. */
export function FoldPart({
  children,
  lines = 0,
  enabled = true,
}: {
  enabled?: boolean;
  children: ReactNode;
  lines?: 0 | 2 | 6;
}) {
  const folded = useContext(Folded);
  if (!enabled || folded === null) return children;
  const limit = lines === 6 ? PREVIEW : lines * 20;
  const clip = !!folded && (lines !== 6 || folded === "preview");
  return (
    <div
      data-fold-limit={limit}
      inert={(clip && lines !== 2) || undefined}
      className="flow-root"
      style={
        clip
          ? {
              maxHeight: limit,
              overflow: "clip",
              maskImage:
                lines === 6
                  ? "linear-gradient(black 108px, transparent 144px)"
                  : undefined,
            }
          : undefined
      }
    >
      <div className="flow-root">{children}</div>
    </div>
  );
}

export function useMessageOpen(
  id: string,
  newest: boolean,
  highlighted: boolean,
) {
  const [open, setOpen] = useState(() =>
    startsOpen(botFolds.open(id), newest, highlighted),
  );
  useLayoutEffect(() => {
    if (highlighted) setOpen(true);
  }, [highlighted]);
  return [open, setOpen] as const;
}

export function BotMessage({
  id,
  content,
  newest,
  highlighted,
  children,
}: {
  id: string;
  content: string;
  newest: boolean;
  highlighted: boolean;
  children: ReactNode;
}) {
  const narrow = useNarrow();
  const enabled = useBotFolding();
  const body = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState<"preview" | "details" | false>(false);
  const [open, setOpen] = useMessageOpen(id, newest, highlighted);
  const [writing, setWriting] = useState(false);
  const previous = useRef(content);
  // The chat sends edits, without a separate end-of-answer event. Leave
  // what grew here open even after the last edit and the next message.
  useLayoutEffect(() => {
    if (previous.current === content) return;
    previous.current = content;
    setOpen(true);
    setWriting(true);
    const timer = setTimeout(() => setWriting(false), 2000);
    return () => clearTimeout(timer);
  }, [content, setOpen]);

  useLayoutEffect(() => {
    const node = body.current;
    if (!node || !enabled) return;
    const measure = () => {
      setLong(foldFor(node, narrow));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [content, enabled, narrow]);
  const toggle = enabled && !writing && long;
  return (
    <>
      <div ref={body} className="flow-root">
        <Folded value={!open && toggle}>{children}</Folded>
      </div>
      {toggle && (
        <button
          type="button"
          data-card-toggle
          aria-expanded={open}
          className="min-h-8 rounded px-1 text-[13px] font-medium text-[var(--pc-amber)] hover:underline max-md:min-h-10 pointer-coarse:min-h-10"
          onClick={() => {
            botFolds.remember(id, !open);
            setOpen(!open);
          }}
        >
          {open ? "See less" : "See more"}
        </button>
      )}
    </>
  );
}
