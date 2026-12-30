/**
 * What one can do with a file or a page in a message, on top of it, so that it
 * has all the width and nothing moves. Under a mouse it is a small bar, there
 * while one points at the file or uses something in it with the keyboard. A
 * finger points at nothing: it has one button, with everything in its menu.
 * Both stay in sight as long as any of the file is.
 */
import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { usePoints } from "../lib/narrow.js";
import { type Choice, FileMenu } from "./FileMenu.js";
import { MoreIcon } from "./icons.js";
import { IconButton } from "./ui.js";

export type Control = Choice & {
  /** It has a place in the bar, rather than in the menu. */
  quick?: boolean;
  /** It looks switched on. Its label says what a click does, so no more is said. */
  on?: boolean;
  /** For one that opens something. */
  aria?: {
    "aria-haspopup"?: "dialog";
    "aria-expanded"?: boolean;
  };
};

/**
 * Whether someone went with Tab into the frame of the page that this lies on.
 * No style knows that: to the chat, its window has lost the focus. A click
 * goes in there too, but then the mouse says what shows.
 */
function useFocusInFrame(ref: RefObject<HTMLElement | null>): boolean {
  const [inFrame, setInFrame] = useState(false);
  useEffect(() => {
    const look = () => {
      const around = ref.current?.parentElement;
      const { activeElement: at } = document;
      setInFrame(
        at instanceof HTMLIFrameElement &&
          !!around?.contains(at) &&
          !around.matches(":hover"),
      );
    };
    window.addEventListener("blur", look);
    window.addEventListener("focus", look);
    return () => {
      window.removeEventListener("blur", look);
      window.removeEventListener("focus", look);
    };
  }, [ref]);
  return inFrame;
}

export function FileControls({
  name,
  size,
  said,
  folded,
  controls,
}: {
  name: string;
  size: string;
  /** What became of the last thing that was done: it shows for that long. */
  said: string | null;
  /** It ends in a button of its own, which stays free. */
  folded: boolean;
  controls: Control[];
}) {
  const points = usePoints();
  const ref = useRef<HTMLDivElement>(null);
  const inFrame = useFocusInFrame(ref);
  /** The button that the menu is open at. */
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const close = useCallback(() => setMenu(null), []);
  const inBar = points ? controls.filter(({ quick }) => quick) : [];
  const inMenu = points ? controls.filter(({ quick }) => !quick) : controls;
  const more = {
    "aria-haspopup": "menu" as const,
    "aria-expanded": menu !== null,
    onClick: (e: { currentTarget: HTMLElement }) =>
      setMenu(menu ? null : e.currentTarget),
  };
  return (
    <div
      ref={ref}
      className={`pointer-events-none absolute inset-x-0 top-0 z-[5] ${folded ? "bottom-14" : "bottom-0"}`}
    >
      <div
        role="group"
        aria-label={`${name}, ${size}`}
        className="sticky top-2 flex justify-end"
      >
        {points ? (
          <div
            data-file-bar
            className={`m-2 flex max-w-[calc(100%-16px)] items-center rounded-lg border border-[var(--pc-line)] bg-[var(--pc-side)] p-0.5 shadow-lg transition-opacity duration-100 ${
              menu || said || inFrame
                ? "pointer-events-auto"
                : "opacity-0 group-hover/file:pointer-events-auto! group-hover/file:opacity-100! group-has-[[data-pointed]]/file:pointer-events-auto! group-has-[[data-pointed]]/file:opacity-100! group-has-[:focus-visible]/file:pointer-events-auto! group-has-[:focus-visible]/file:opacity-100!"
            }`}
          >
            <span className="flex min-w-0 items-baseline gap-2 px-2 text-[12.5px]">
              <span className="max-w-[280px] truncate font-medium">{name}</span>
              <span
                role="status"
                className="shrink-0 text-[11.5px] text-[var(--pc-text-3)]"
              >
                {said ?? size}
              </span>
            </span>
            {inBar.map(({ label, icon, onSelect, on, aria }) => (
              <IconButton
                key={label}
                label={label}
                {...aria}
                active={on}
                onClick={(e) => onSelect(e.currentTarget)}
                className="h-7 w-7 shrink-0"
              >
                {icon}
              </IconButton>
            ))}
            <IconButton label="More" {...more} className="h-7 w-7 shrink-0">
              <MoreIcon size={17} />
            </IconButton>
          </div>
        ) : (
          <>
            <span
              role="status"
              className={
                said
                  ? "my-2 rounded-lg bg-[var(--pc-side)] px-2.5 py-1 text-[12.5px] shadow-lg"
                  : ""
              }
            >
              {said}
            </span>
            <button
              type="button"
              aria-label={`What to do with ${name}`}
              {...more}
              className="pointer-events-auto flex h-11 w-11 shrink-0 items-center justify-center text-[var(--pc-text-2)]"
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--pc-side)]/75">
                <MoreIcon size={17} />
              </span>
            </button>
          </>
        )}
      </div>
      {menu && (
        <div className="pointer-events-auto">
          <FileMenu
            from={menu}
            title={points ? undefined : { name, size }}
            choices={inMenu}
            onClose={close}
          />
        </div>
      )}
    </div>
  );
}
