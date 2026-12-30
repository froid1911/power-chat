/** What lies over the picture while two people see each other. */
import type { ReactNode } from "react";
import type { Corner, PairView } from "../lib/call-layout.js";
import { useSmallPicture } from "../lib/pair-view.js";
import {
  ArrowDownIcon,
  ExpandIcon,
  HalvesIcon,
  SmallOverIcon,
  SwapIcon,
  WholeIcon,
} from "./icons.js";

function MenuItem({
  label,
  pressed,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
      className={`flex h-10 w-10 items-center justify-center rounded-full hover:bg-white/20 ${pressed ? "bg-white/20" : ""}`}
    >
      {children}
    </button>
  );
}

/** How the two look at each other. */
export function PairMenu({
  shown,
  view,
  onView,
  isUpright,
  isWhole,
  fullScreen,
  inTalk,
}: {
  shown: boolean;
  view: PairView;
  onView: (change: Partial<PairView>) => void;
  /** The stage of a phone: two of one size stand one above the other. */
  isUpright: boolean;
  /** Whether all of the large picture shows now. */
  isWhole: boolean;
  fullScreen: { can: boolean; isFull: boolean; toggle: () => void };
  /** In a conversation, whose messages are under the call or behind it. */
  inTalk?: { large: boolean; onResize: () => void };
}) {
  return (
    <div
      data-over-picture
      role="toolbar"
      aria-label="How you see each other"
      className={`absolute right-3 top-3 z-20 flex rounded-full bg-black/60 p-1 text-white transition-opacity duration-200 max-md:right-2! max-md:top-2! ${shown ? "" : "pointer-events-none opacity-0"}`}
    >
      <MenuItem
        label="Swap the pictures"
        onClick={() => onView({ swapped: !view.swapped })}
      >
        <SwapIcon size={20} />
      </MenuItem>
      <MenuItem
        label={view.halves ? "One large" : "Both the same size"}
        onClick={() => onView({ halves: !view.halves })}
      >
        {view.halves ? (
          <SmallOverIcon size={20} />
        ) : (
          <HalvesIcon size={20} className={isUpright ? "rotate-90" : ""} />
        )}
      </MenuItem>
      <MenuItem
        label="Show the whole picture"
        pressed={isWhole}
        onClick={() => onView({ whole: !isWhole })}
      >
        <WholeIcon size={20} />
      </MenuItem>
      {fullScreen.can && (
        <MenuItem
          label="Full screen"
          pressed={fullScreen.isFull}
          onClick={fullScreen.toggle}
        >
          <ExpandIcon size={20} />
        </MenuItem>
      )}
      {inTalk && !fullScreen.isFull && (
        <MenuItem
          label={inTalk.large ? "Show the messages" : "Enlarge the call"}
          onClick={inTalk.onResize}
        >
          <ArrowDownIcon
            size={20}
            className={inTalk.large ? "" : "rotate-180"}
          />
        </MenuItem>
      )}
    </div>
  );
}

/** Lies on the small picture: a press swaps the two, dragging moves it. */
export function SmallPictureButton({
  name,
  corner,
  onCorner,
  onSwap,
}: {
  name: string;
  corner: Corner;
  onCorner: (corner: Corner) => void;
  onSwap: () => void;
}) {
  const press = useSmallPicture(corner, onCorner, onSwap);
  return (
    <button
      type="button"
      aria-label={`Enlarge: ${name}. The arrow keys move it to another corner.`}
      title="Click to enlarge, drag to move"
      {...press}
      className="absolute inset-0 cursor-grab touch-none active:cursor-grabbing"
    />
  );
}
