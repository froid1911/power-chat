/** The files waiting to go with the next message, above the composer. */
import { formatBytes, isImage, isVideo } from "../lib/files.js";
import type { PendingUpload } from "../lib/uploads.js";
import { CloseIcon, FileIcon } from "./icons.js";

export function UploadTray({
  items,
  onRemove,
}: {
  items: PendingUpload[];
  onRemove: (key: string) => void;
}) {
  return (
    <ul
      aria-label="Files to send"
      className="pc-scroll flex gap-2.5 overflow-x-auto px-3 pb-2 pt-3"
    >
      {items.map((item) => (
        <li key={item.key} className="relative w-[128px] shrink-0">
          <div className="relative flex h-[104px] items-center justify-center overflow-hidden rounded-lg bg-[var(--pc-side)]">
            {item.previewUrl && isImage(item.type) ? (
              <img
                src={item.previewUrl}
                alt=""
                className="h-full w-full object-cover"
              />
            ) : item.previewUrl && isVideo(item.type) ? (
              <video
                src={item.previewUrl}
                muted
                className="h-full w-full object-cover"
              />
            ) : (
              <span className="text-[var(--pc-text-3)]">
                <FileIcon size={36} />
              </span>
            )}
            {item.status === "uploading" && (
              <span
                className="absolute inset-x-2 bottom-2 h-1.5 overflow-hidden rounded-full bg-black/40"
                role="progressbar"
                aria-label={`Uploading ${item.name}`}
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
          <p className="text-[11.5px] text-[var(--pc-text-3)]">
            {item.status === "uploading"
              ? `Uploading ${Math.round(item.progress * 100)}%`
              : formatBytes(item.size)}
          </p>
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
  );
}
