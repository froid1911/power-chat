/** ☰ on a phone: brings the channel list in, and says what waits there. */
import { useContext } from "react";
import { WaitingElsewhere, waitingWords } from "../lib/waiting.js";
import { MenuIcon } from "./icons.js";
import { IconButton } from "./ui.js";

export function MenuButton({ onClick }: { onClick: () => void }) {
  const { mentions, direct, unread } = useContext(WaitingElsewhere);
  const count = mentions + direct;
  return (
    <IconButton
      label={
        count > 0 || unread
          ? `Channels, ${waitingWords(mentions, direct)}`
          : "Channels"
      }
      onClick={onClick}
      className="relative md:hidden!"
    >
      <MenuIcon size={22} />
      {/* Above the icon's lines, so that even "99+" leaves all three in sight. */}
      {count > 0 ? (
        <span
          aria-hidden="true"
          className="absolute -top-1.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--pc-amber)] px-1 text-[10px] font-bold text-[var(--pc-amber-ink)] tabular-nums"
        >
          {count > 99 ? "99+" : count}
        </span>
      ) : (
        unread && (
          <span
            aria-hidden="true"
            className="absolute top-0.5 right-0.5 h-2 w-2 rounded-full bg-[var(--pc-text)]"
          />
        )
      )}
    </IconButton>
  );
}
