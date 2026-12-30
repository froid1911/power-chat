/**
 * ☰ on a phone: brings the channel list in, and says what waits there. On a
 * computer the button in the same place closes the sidebar and opens it.
 */
import { useContext } from "react";
import { WaitingElsewhere, waitingWords } from "../lib/waiting.js";
import { SidebarClosed } from "../lib/sidebar.js";
import { MenuIcon, SidebarIcon } from "./icons.js";
import { IconButton } from "./ui.js";

export function MenuButton({ onClick }: { onClick: () => void }) {
  const { mentions, direct, unread } = useContext(WaitingElsewhere);
  const isClosed = useContext(SidebarClosed);
  if (isClosed === false)
    return (
      <IconButton
        label="Close the sidebar"
        aria-expanded={true}
        onClick={onClick}
        className="-ml-1.5 shrink-0"
      >
        <SidebarIcon size={20} />
      </IconButton>
    );
  const count = mentions + direct;
  const name = isClosed ? "Open the sidebar" : "Channels";
  return (
    <IconButton
      label={
        count > 0 || unread
          ? `${name}, ${waitingWords(mentions, direct)}`
          : name
      }
      aria-expanded={isClosed ? false : undefined}
      onClick={onClick}
      className={`relative ${isClosed ? "-ml-1.5 shrink-0" : "md:hidden!"}`}
    >
      {isClosed ? <SidebarIcon size={20} /> : <MenuIcon size={22} />}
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
