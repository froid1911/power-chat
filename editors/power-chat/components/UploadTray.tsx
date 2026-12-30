/** The files waiting to go with the next message, above the composer. */
import { useEffect, useRef, useState } from "react";
import { formatBytes, isImage, isVideo } from "../lib/files.js";
import type { Size } from "../lib/smaller/types.js";
import type { PendingUpload } from "../lib/uploads.js";
import { CloseIcon, FileIcon } from "./icons.js";

const nameOf = (size: Size, item: PendingUpload): string => {
  if (size === "original")
    return item.originalTooLarge ? "Original, too large" : "Original";
  if (!isVideo(item.type)) return "Smaller";
  const about = item.about?.[size];
  // What was chosen says how it turned out by itself.
  const how =
    size === item.chosen || about === undefined
      ? ""
      : about === null
        ? ", too large"
        : `, about ${formatBytes(about)}`;
  return `${{ hd: "HD, 1080p", small: "Small, 720p", smallest: "Smallest, 480p" }[size]}${how}`;
};

/** Plainly, and not more exactly than one can know. */
export function leftIn(seconds: number): string {
  if (seconds < 8) return "a few seconds left";
  const tens = Math.ceil(seconds / 10) * 10;
  if (tens < 60) return `about ${tens} seconds left`;
  const minutes = Math.max(1, Math.round(seconds / 60));
  return `about ${minutes} minute${minutes === 1 ? "" : "s"} left`;
}

function making(item: PendingUpload): string {
  const { chosen, progress, doing, left } = item;
  if (doing === "waits")
    return isVideo(item.type)
      ? "Waits for the other video"
      : "Waits for its turn";
  const part = progress > 0 ? `, ${percent(progress)}` : "";
  if (doing === "looks") return `Trying how small it gets${part}`;
  const what = chosen === "original" ? "Getting it ready" : "Making it smaller";
  return `${what}${part}${left === undefined ? "" : `, ${leftIn(left)}`}`;
}

const percent = (part: number) => `${Math.round(part * 100)}%`;

/** What its bar measures, for a screen reader. */
function barOf({ status, chosen, name }: PendingUpload): string {
  if (status !== "making") return `Uploading ${name}`;
  return `${chosen === "original" ? "Getting ready" : "Making smaller"}: ${name}`;
}

/** What is happening with a file, or its size. */
export function stateOf(item: PendingUpload): string {
  if (item.status === "making") return making(item);
  if (item.status === "uploading") return `Uploading ${percent(item.progress)}`;
  const size = item.was
    ? `${formatBytes(item.was)} → ${formatBytes(item.size)}`
    : formatBytes(item.size);
  return item.lowered ? `${size}, ${item.lowered}` : size;
}

/** What a screen reader hears: once for each step, not for each percent. */
export function heard(item: PendingUpload): string {
  if (item.status === "making")
    return `${item.name}: ${item.chosen === "original" ? "getting it ready" : "making it smaller"}`;
  if (item.status === "asks") return `${item.name}: ${ASKS}`;
  if (item.status === "error")
    return `${item.name}: ${item.error}${item.help ? ` ${item.help}` : ""}`;
  if (item.status !== "done") return "";
  const size = item.was
    ? `${formatBytes(item.was)}, now ${formatBytes(item.size)}`
    : formatBytes(item.size);
  return `${item.name} is ready, ${size}${item.lowered ? `, ${item.lowered}` : ""}${item.note ? `. ${item.note}` : ""}`;
}

/** Says what changed last. */
function Spoken({ items }: { items: PendingUpload[] }) {
  const said = useRef(new Map<string, string>());
  const [words, setWords] = useState("");
  useEffect(() => {
    const fresh = items.flatMap((item) => {
      const now = heard(item);
      if (!now || said.current.get(item.key) === now) return [];
      said.current.set(item.key, now);
      return [now];
    });
    if (fresh.length > 0) setWords(fresh.join(". "));
  }, [items]);
  return (
    <p role="status" className="sr-only">
      {words}
    </p>
  );
}

const ASKS = "It may say where it was taken, and that can't be taken out.";

function Choice({
  item,
  onChoose,
}: {
  item: PendingUpload;
  onChoose: (key: string, size: Size) => void;
}) {
  // While it is made, what it can be isn't known yet; the original always is.
  const sizes: Size[] =
    item.sizes ??
    (item.status === "making" ? [item.chosen ?? "small", "original"] : []);
  const all = [...new Set(sizes)];
  if (all.length < 2 || !item.chosen) return null;
  const isTooLarge = (size: Size) =>
    size === "original" ? item.originalTooLarge : item.about?.[size] === null;
  // Nothing is left to choose.
  if (item.status === "error" && all.every(isTooLarge)) return null;
  return (
    <select
      aria-label={`Size of ${item.name}`}
      value={item.chosen}
      onChange={(e) => onChoose(item.key, e.target.value as Size)}
      className="mt-1 w-full rounded-md border border-[var(--pc-line)] bg-[var(--pc-rail)] px-1.5 py-1 text-[12.5px] text-[var(--pc-text)] outline-none focus:border-[var(--pc-amber)] max-md:min-h-11! max-md:text-base!"
    >
      {all.map((size) => (
        <option
          key={size}
          value={size}
          disabled={isTooLarge(size) && size !== item.chosen}
        >
          {nameOf(size, item)}
        </option>
      ))}
    </select>
  );
}

/** What helps takes some lines more. */
const widthOf = ({ status, help, chosen }: PendingUpload) => {
  if (status === "error" && help) return "w-[260px]";
  return chosen ? "w-[176px] max-md:w-[156px]!" : "w-[128px]";
};

export function UploadTray({
  items,
  onRemove,
  onChoose,
  onSendAsIs,
}: {
  items: PendingUpload[];
  onRemove: (key: string) => void;
  /** Another size for a picture or a video. */
  onChoose: (key: string, size: Size) => void;
  /** Sends a file though it may say where it was taken. */
  onSendAsIs: (key: string) => void;
}) {
  return (
    <>
      <Spoken items={items} />
      <ul
        aria-label="Files to send"
        className="pc-scroll flex gap-2.5 overflow-x-auto px-3 pb-2 pt-3"
      >
        {items.map((item) => (
          <li key={item.key} className={`relative shrink-0 ${widthOf(item)}`}>
            <div className="relative flex h-[104px] items-center justify-center overflow-hidden rounded-lg bg-[var(--pc-side)]">
              {item.previewUrl && isImage(item.type) ? (
                <img
                  src={item.previewUrl}
                  alt=""
                  className="h-full w-full object-cover"
                />
              ) : item.previewUrl && isVideo(item.type) ? (
                <video
                  src={`${item.previewUrl}#t=0.5`}
                  preload="metadata"
                  playsInline
                  muted
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="text-[var(--pc-text-3)]">
                  <FileIcon size={36} />
                </span>
              )}
              {(item.status === "uploading" || item.status === "making") && (
                <span
                  className="absolute inset-x-2 bottom-2 h-1.5 overflow-hidden rounded-full bg-black/40"
                  role="progressbar"
                  aria-label={barOf(item)}
                  aria-valuenow={Math.round(item.progress * 100)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <span
                    className="block h-full rounded-full bg-[var(--pc-amber)] transition-[width]"
                    style={{ width: `${Math.max(4, item.progress * 100)}%` }}
                  />
                </span>
              )}
              {item.status === "asks" && (
                <span className="absolute inset-0 flex items-center justify-center bg-black/75 px-2.5 text-center text-[12.5px] font-medium text-white">
                  {ASKS}
                </span>
              )}
              {item.status === "error" && (
                <span className="absolute inset-0 flex items-center justify-center bg-[#2a0a10]/80 px-2 text-center text-[12px] font-medium text-[#ffb3c0]">
                  {item.error}
                </span>
              )}
            </div>
            <p
              className="mt-1 truncate text-[12.5px] text-[var(--pc-text)]"
              title={item.name}
            >
              {item.name}
            </p>
            <p className="text-[11.5px] tabular-nums text-[var(--pc-text-3)]">
              {stateOf(item)}
            </p>
            {item.status === "error" && item.help && (
              <p className="text-[11.5px] text-[var(--pc-text-2)]">
                {item.help}
              </p>
            )}
            {item.note && (
              <p className="text-[11.5px] text-[var(--pc-text-2)]">
                {item.note}
              </p>
            )}
            {item.status === "asks" ? (
              <button
                type="button"
                onClick={() => onSendAsIs(item.key)}
                className="mt-1 w-full rounded-md border border-[var(--pc-line)] px-1.5 py-1 text-[12.5px] font-medium text-[var(--pc-text)] hover:border-[var(--pc-amber)] max-md:min-h-11!"
              >
                Send it anyway
              </button>
            ) : (
              <Choice item={item} onChoose={onChoose} />
            )}
            <button
              type="button"
              onClick={() => onRemove(item.key)}
              aria-label={`Remove ${item.name}`}
              title="Remove"
              className="absolute -right-1.5 -top-1.5 flex h-6 w-6 items-center justify-center rounded-full border border-[var(--pc-line)] bg-[var(--pc-side)] text-[var(--pc-text-2)] shadow hover:text-[var(--pc-danger)]"
            >
              <CloseIcon size={13} />
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
