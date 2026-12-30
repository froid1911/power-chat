/** Emoji in a voice room: the bar to pick them, and how they float by. */
import { type RefObject, useEffect, useRef, useState } from "react";
import { useBackInHand } from "../lib/back.js";
import { useChatEvents } from "../lib/chat.js";
import { EmojiPicker } from "./EmojiPicker.js";
import { PlusIcon } from "./icons.js";

const QUICK = ["👍", "❤️", "😂", "👏", "🎉", "🔥", "😮", "😢"];
const FLOAT_MS = 3200;
const MOST = 30;

type Floating = { id: number; emoji: string; name: string; left: number };

/** What people in the room react with, rising over the pictures. */
export function FloatingReactions({ channelId }: { channelId: string }) {
  const [floating, setFloating] = useState<Floating[]>([]);
  const next = useRef(0);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const all = timers.current;
    return () => all.forEach(clearTimeout);
  }, []);
  useChatEvents((event) => {
    if (event.kind !== "CALL_REACTION" || event.channelId !== channelId) return;
    const { emoji, user } = event;
    if (!emoji || !user) return;
    const id = next.current++;
    // Spread out, so that several at once don't hide each other.
    const left = 4 + ((id * 0.618) % 1) * 78;
    setFloating((list) => [
      ...list.slice(1 - MOST),
      { id, emoji, name: user.userName, left },
    ]);
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      setFloating((list) => list.filter((f) => f.id !== id));
    }, FLOAT_MS);
    timers.current.add(timer);
  });
  return (
    <div
      // Over the pictures, not over the buttons below them.
      className="pointer-events-none absolute inset-x-0 bottom-28 top-0 z-10 overflow-hidden max-md:bottom-40!"
      aria-live="polite"
    >
      {floating.map((f) => (
        <span
          key={f.id}
          className="pc-float absolute bottom-2 flex flex-col items-center gap-1"
          style={{ left: `${f.left}%` }}
        >
          <span className="text-[44px] leading-none">{f.emoji}</span>
          <span className="max-w-32 truncate rounded-full bg-black/65 px-2 py-0.5 text-[12px] font-medium">
            {f.name}
          </span>
        </span>
      ))}
    </div>
  );
}

/** Stays open, since one clap rarely comes alone. */
export function ReactionBar({
  button,
  onReact,
  onClose,
}: {
  /** What opened it, and closes it itself. */
  button: RefObject<HTMLElement | null>;
  onReact: (emoji: string) => void;
  onClose: () => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState<HTMLElement | null>(null);
  // Going back closes this bar, never the call it belongs to.
  useBackInHand(true, onClose);
  useEffect(() => {
    if (more) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!bar.current?.contains(target) && !button.current?.contains(target))
        onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [button, more, onClose]);
  return (
    <>
      <div
        ref={bar}
        role="toolbar"
        aria-label="Reactions"
        className="absolute bottom-full left-1/2 z-20 mb-3 flex max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-0.5 rounded-full bg-[var(--pc-raised)] p-1.5 shadow-2xl"
      >
        {QUICK.map((emoji) => (
          <button
            key={emoji}
            type="button"
            aria-label={`React with ${emoji}`}
            onClick={() => onReact(emoji)}
            className="flex h-9 w-9 shrink items-center justify-center rounded-full text-[22px] transition hover:bg-[var(--pc-hover)] active:scale-125 max-md:w-8!"
          >
            {emoji}
          </button>
        ))}
        <button
          type="button"
          aria-label="More emoji"
          title="More emoji"
          onClick={(e) => setMore(more ? null : e.currentTarget)}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--pc-text-2)] hover:bg-[var(--pc-hover)]"
        >
          <PlusIcon size={18} />
        </button>
      </div>
      {/* Not in the bar: that is shifted, and would shift it too. */}
      {more && (
        <EmojiPicker
          anchor={more}
          align="right"
          onPick={(emoji) => {
            setMore(null);
            onReact(emoji);
          }}
          onClose={() => setMore(null)}
        />
      )}
    </>
  );
}
