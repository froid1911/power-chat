/** The message field while files are dragged over the window. */
import { type DragEvent, useState } from "react";
import { hasFiles, TAKES_FILES } from "../lib/file-drag.js";

export function DropField({
  most,
  onFiles,
}: {
  /** So many go with one message. */
  most: number;
  onFiles: (files: File[]) => void;
}) {
  const { over, dragProps } = useFileDrop(onFiles);
  return (
    <div
      {...dragProps}
      // It grows upwards over the messages, so it is easy to hit and nothing moves.
      className={`absolute inset-x-0 bottom-0 z-20 flex h-full min-h-28 items-center justify-center rounded-xl border-2 border-dashed border-[var(--pc-amber)] text-center ${
        over ? "bg-[#3d3143]" : "bg-[var(--pc-input)]"
      }`}
    >
      <div className="pointer-events-none px-4">
        <p className="text-[15.5px] font-semibold text-[var(--pc-text)]">
          {over ? "Let go to add them to your message" : "Drop files here"}
        </p>
        <p className="mt-0.5 text-[13px] text-[var(--pc-text-2)]">
          Up to {most} files. Nothing is sent until you press Send.
        </p>
      </div>
    </div>
  );
}

export function useFileDrop(onFiles: (files: File[]) => void) {
  const [over, setOver] = useState(false);
  return {
    over,
    dragProps: {
      [TAKES_FILES]: "",
      onDragEnter: (e: DragEvent) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setOver(true);
      },
      onDragOver: (e: DragEvent) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: DragEvent) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setOver(false);
        onFiles([...e.dataTransfer.files]);
      },
    },
  };
}
