/**
 * Files that are dragged over the page. They can be dropped in the message
 * field only, which says so for as long as they are over the window. Connect's
 * own drop zone is off for this app (`isDragAndDropEnabled`), so a file that
 * is let go elsewhere would open in the browser and close the chat: that is
 * kept from happening here.
 */
import { useEffect, useState } from "react";

/** The field that takes them. Connect's drop zone leaves such an element alone, too. */
export const TAKES_FILES = "data-accepts-files";
/** Browsers say "over" again and again, the slowest every 350 ms. */
const GONE_AFTER_MS = 1200;

type Drag = Pick<DragEvent, "preventDefault" | "target" | "relatedTarget"> & {
  type: string;
  dataTransfer: Pick<DataTransfer, "types" | "dropEffect"> | null;
};

export const hasFiles = (drag: Pick<Drag, "dataTransfer">): boolean =>
  drag.dataTransfer?.types.includes("Files") ?? false;

const isInField = (target: EventTarget | null): boolean =>
  !!(target as Element | null)?.closest?.(`[${TAKES_FILES}]`);

/** Whether files are over the window after this; null: this says nothing about it. */
export function filesOver(drag: Drag): boolean | null {
  if (!hasFiles(drag)) return null;
  if (drag.type === "drop") {
    // The field has its own handler. Anywhere else, the browser would open it.
    if (!isInField(drag.target)) drag.preventDefault();
    return false;
  }
  // Out of the window, or given up with Escape.
  if (drag.type === "dragleave") return drag.relatedTarget ? null : false;
  if (!isInField(drag.target)) {
    drag.preventDefault();
    if (drag.dataTransfer) drag.dataTransfer.dropEffect = "none";
  }
  return true;
}

const EVENTS = ["dragenter", "dragover", "dragleave", "drop"] as const;

/**
 * Keeps a file that is let go anywhere from opening in place of the page, also
 * where nothing takes files: that would end a call.
 */
export function useNoStrayFiles(): void {
  useEffect(() => {
    for (const name of EVENTS) window.addEventListener(name, filesOver);
    return () => {
      for (const name of EVENTS) window.removeEventListener(name, filesOver);
    };
  }, []);
}

/** Whether somebody is dragging files over the window right now. */
export function useFilesOverWindow(): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    let gone: ReturnType<typeof setTimeout> | undefined;
    const on = (e: DragEvent) => {
      const now = filesOver(e);
      if (now === null) return;
      clearTimeout(gone);
      setOver(now);
      // Some browsers never say that a drag ended outside.
      if (now) gone = setTimeout(() => setOver(false), GONE_AFTER_MS);
    };
    for (const name of EVENTS) window.addEventListener(name, on);
    return () => {
      clearTimeout(gone);
      for (const name of EVENTS) window.removeEventListener(name, on);
    };
  }, []);
  return over;
}
