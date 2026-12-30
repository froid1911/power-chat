/** The buttons of the picture viewer. */
import { type ReactNode, useEffect, useState } from "react";
import type { Attachment, ChatMessage } from "../lib/api.js";
import { typeToDraw } from "../lib/file-kinds.js";
import { STEP } from "../lib/picture-stage.js";
import {
  CopyIcon,
  DownloadIcon,
  MinusIcon,
  PlusIcon,
  ReplyIcon,
  RotateIcon,
  ShareIcon,
} from "./icons.js";
import { useFile } from "./MessageFiles.js";
import { IconButton } from "./ui.js";

/** How one looks that does nothing now. */
const OFF = "cursor-default opacity-40 hover:bg-transparent!";

/**
 * One that is large enough for a thumb. Where it does nothing now it says
 * so, and stays where the focus can be: a button that is disabled lets go of
 * it, and the keys of whoever pressed it then go to the page behind.
 */
export function Tool({
  className = "",
  disabled = false,
  onClick,
  ...props
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <IconButton
      active
      aria-disabled={disabled || undefined}
      onClick={disabled ? undefined : onClick}
      className={`h-12 w-12 shrink-0 rounded-full! ${disabled ? OFF : ""} ${className}`}
      {...props}
    />
  );
}

export function ZoomTools({
  zoom,
  most,
  own,
  onZoomBy,
  onZoomTo,
}: {
  zoom: number;
  most: number;
  /** The zoom that shows the picture in its own size. */
  own: number;
  onZoomBy: (by: number) => void;
  onZoomTo: (zoom: number) => void;
}) {
  const whole = zoom <= 1;
  const percent = `${Math.round((zoom / own) * 100)}%`;
  const does = whole ? "Original size" : "Fit to the screen (0)";
  const fixed = whole && own <= 1;
  return (
    <span className="flex items-center">
      <Tool
        label="Zoom out (−)"
        disabled={whole}
        onClick={() => onZoomBy(1 / STEP)}
      >
        <MinusIcon size={22} />
      </Tool>
      <button
        type="button"
        title={does}
        aria-label={`Zoom ${percent}. ${does}`}
        aria-disabled={fixed || undefined}
        onClick={() => fixed || onZoomTo(whole ? own : 1)}
        className={`h-12 w-14 rounded-lg text-[13.5px] ${fixed ? "cursor-default opacity-40" : "hover:bg-[var(--pc-hover)]"}`}
      >
        {percent}
      </button>
      <Tool
        label="Zoom in (+)"
        disabled={zoom >= most}
        onClick={() => onZoomBy(STEP)}
      >
        <PlusIcon size={22} />
      </Tool>
    </span>
  );
}

/** What can be done with a picture, besides looking at it. */
export function PictureTools({
  own,
  waits,
  risky,
  touch,
  onDownload,
  onTurn,
  onReply,
  onSay,
}: {
  /** The picture as a file, once it is loaded. */
  own: File | null;
  /** It is on its way, for a download too. */
  waits: boolean;
  /** By its name it is something else, which could run code. */
  risky: boolean;
  /** On a phone or a tablet. */
  touch: boolean;
  onDownload: () => void;
  onTurn: (() => void) | null;
  /** Null where the person looking can't write. */
  onReply: (() => void) | null;
  /** Tells them how it went. */
  onSay: (text: string) => void;
}) {
  // The phone's own sheet: to other apps, and on an iPhone to its photos.
  const shares =
    touch &&
    !risky &&
    "canShare" in navigator &&
    (!own || navigator.canShare({ files: [own] }));
  const copies = !touch && "ClipboardItem" in window && !!navigator.clipboard;
  return (
    <>
      {shares && (
        <Tool
          label="Share"
          disabled={!own}
          onClick={() => {
            if (!own) return;
            navigator.share({ files: [own] }).catch((e: Error) => {
              // They closed the sheet.
              if (e.name !== "AbortError") onSay("Sharing didn't work");
            });
          }}
        >
          <ShareIcon size={23} />
        </Tool>
      )}
      <Tool label="Download" disabled={waits} onClick={onDownload}>
        <DownloadIcon size={23} />
      </Tool>
      {onTurn && copies && (
        <Tool
          label="Copy picture"
          disabled={!own}
          onClick={() => {
            if (!own) return;
            navigator.clipboard
              .write([new ClipboardItem({ "image/png": asPng(own) })])
              .then(() => onSay("Picture copied"))
              .catch(() => onSay("Copying didn't work"));
          }}
        >
          <CopyIcon size={22} />
        </Tool>
      )}
      {onTurn && (
        <Tool label="Rotate" onClick={onTurn}>
          <RotateIcon size={22} />
        </Tool>
      )}
      {onReply && (
        <Tool label="Reply" onClick={onReply}>
          <ReplyIcon size={23} />
        </Tool>
      )}
    </>
  );
}

/**
 * The picture as a file, ready before anyone asks for it: a phone opens its
 * sheet only right after a tap.
 */
export function useOwnFile(
  message: ChatMessage,
  file: Attachment,
  load: boolean,
): { own: File | null; error?: string } {
  const { fileName, mimeType } = file;
  const { url, error } = useFile(message, file, load);
  const [own, setOwn] = useState<{ file: File; url: string } | null>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    fetch(url)
      .then((answer) => answer.blob())
      .then((blob) => {
        if (!live) return;
        const file = new File([blob], fileName, { type: mimeType });
        setOwn({ file, url });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [url, fileName, mimeType]);
  // Not the one that showed before, nor the same picture under another name.
  const isIt = own && own.url === url && own.file.name === fileName;
  return { own: isIt ? own.file : null, error };
}

/** A picture as a canvas takes it. */
async function drawable(file: File) {
  const type = typeToDraw({ fileName: file.name, mimeType: file.type });
  if (type !== "image/svg+xml") return createImageBitmap(file);
  // No browser makes a bitmap of a drawing's bytes. From a blob's address,
  // some don't let the canvas be read again.
  const picture = new Image();
  picture.src = `data:${type};charset=utf-8,${encodeURIComponent(await file.text())}`;
  await picture.decode();
  return picture;
}

/** The one kind of picture that every browser puts on the clipboard. */
async function asPng(file: File): Promise<Blob> {
  const picture = await drawable(file);
  const canvas = document.createElement("canvas");
  canvas.width = picture.width;
  canvas.height = picture.height;
  canvas.getContext("2d")?.drawImage(picture, 0, 0);
  return new Promise((done, failed) =>
    canvas.toBlob((png) =>
      png ? done(png) : failed(new Error("It can't be drawn")),
    ),
  );
}
