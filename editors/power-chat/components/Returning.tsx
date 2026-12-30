import { useEffect, useState } from "react";
import type { Channel } from "../lib/server.js";
import { SkeletonRows } from "./ChatView.js";
import { MenuIcon } from "./icons.js";
import { IconButton } from "./ui.js";

/** As a rule the list is there by then, and words would only flicker. */
const SAY_AFTER_MS = 600;

/**
 * The chat while it isn't known yet whether last time's conversation is
 * still there: its frame, and nothing that could count as read. On a slow
 * connection it says what it waits for, and offers the channel instead.
 */
export function Returning({
  onOpenNav,
  instead,
  onInstead,
}: {
  onOpenNav: () => void;
  /** The channel behind the conversation, if there is one. */
  instead: Channel | null;
  onInstead: (channel: Channel) => void;
}) {
  const [long, setLong] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLong(true), SAY_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    // Sideways moves are ours here too: a swipe brings the channels in.
    <div className="flex min-w-0 flex-1 touch-pan-y flex-col bg-[var(--pc-chat)]">
      <header className="flex h-14 shrink-0 items-center border-b border-black/25 px-4 max-md:px-2!">
        <IconButton label="Channels" onClick={onOpenNav} className="md:hidden!">
          <MenuIcon size={22} />
        </IconButton>
      </header>
      {/* Only this: a screen reader may keep quiet about what is busy. */}
      <div className="min-h-0 flex-1 overflow-hidden" aria-busy="true">
        {long && <SkeletonRows count={8} />}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-2 px-4 pb-6 pt-2">
        {/* There before it says anything, so that what it says is read out. */}
        <p role="status" className="text-[14px] text-[var(--pc-text-2)]">
          {long ? "Opening your conversation…" : ""}
        </p>
        {long && instead && (
          <button
            type="button"
            onClick={() => onInstead(instead)}
            className="min-h-9 px-2 text-[14px] font-medium text-[#8fb8ff] hover:underline pointer-coarse:min-h-11"
          >
            Go to {instead.kind === "VOICE" ? "" : "#"}
            {instead.name} instead
          </button>
        )}
      </div>
    </div>
  );
}
