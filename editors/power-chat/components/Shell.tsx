/** What everything of the app is drawn in: its fonts and its colors. */
import { useEffect } from "react";
import type { ReactNode } from "react";
import { useRoomForKeyboard } from "../lib/keyboard.js";
import { useNarrow } from "../lib/narrow.js";
import { usePageColor } from "../lib/page-color.js";
import { useBehindBody, usePageMark } from "../lib/page-mark.js";

const FONTS_URL =
  "https://fonts.googleapis.com/css2?family=Onest:wght@400;500;600;700&family=Unbounded:wght@500;600;700&family=JetBrains+Mono:wght@400;500&display=swap";

/**
 * Loads the app's fonts once. A link in the page, not a CSS @import: in a
 * package's bundled stylesheet an @import lands after other rules and is ignored.
 */
function useFonts(): void {
  useEffect(() => {
    if (document.getElementById("power-chat-fonts")) return;
    const link = document.createElement("link");
    link.id = "power-chat-fonts";
    link.rel = "stylesheet";
    link.href = FONTS_URL;
    document.head.appendChild(link);
  }, []);
}

export function Shell({ children }: { children: ReactNode }) {
  useFonts();
  const narrow = useNarrow();
  usePageColor(narrow);
  useRoomForKeyboard(narrow);
  usePageMark("data-power-chat");
  useBehindBody();
  return (
    // Clipped, not only hidden: what is hidden still scrolls when the focus goes
    // to something outside, and nobody could scroll it back.
    <div className="pc-root relative flex h-full w-full overflow-hidden supports-[overflow:clip]:overflow-clip">
      {children}
    </div>
  );
}
