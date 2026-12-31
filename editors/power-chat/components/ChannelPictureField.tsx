import { useRef, useState } from "react";
import type { usePictureDraft } from "../lib/channel-pictures.js";
import { plainError } from "../lib/plain-error.js";
import { PICTURE_TYPES, squarePicture } from "../lib/webhook-picture.js";
import { useFileDrop } from "./DropField.js";
import { ImageIcon } from "./icons.js";
import { GhostButton } from "./ui.js";

export function ChannelPictureField({
  draft,
  busy,
}: {
  draft: ReturnType<typeof usePictureDraft>;
  busy: boolean;
}) {
  const { picture, setDraft, reading, setReading } = draft;
  const file = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState("");
  const take = async (chosen?: File) => {
    if (!chosen || busy || reading) return;
    setReading(true);
    setError("");
    try {
      setDraft(await squarePicture(chosen));
    } catch (e) {
      setError(plainError(e, "use this picture"));
    } finally {
      setReading(false);
    }
  };
  const { over, dragProps } = useFileDrop((files) => void take(files[0]));
  if (!draft.pictures) return null;
  return (
    <div className="mb-3">
      <input
        type="file"
        hidden
        ref={file}
        accept={PICTURE_TYPES}
        onChange={(e) => {
          void take(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          ref={button}
          {...dragProps}
          disabled={busy || reading}
          onClick={() => file.current?.click()}
          className="flex items-center gap-3 text-left text-sm"
        >
          <span
            className={`pointer-events-none grid h-14 w-14 place-items-center overflow-hidden rounded-xl border border-dashed ${over ? "border-[var(--pc-amber)] bg-[var(--pc-amber-glow)]" : "border-[var(--pc-text-3)]"}`}
          >
            {picture ? (
              <img
                src={picture}
                alt=""
                className="h-full w-full object-cover"
              />
            ) : (
              <ImageIcon />
            )}
          </span>
          <span className="pointer-events-none">
            {reading
              ? "Reading picture…"
              : picture
                ? "Change picture"
                : "Add a picture"}
            <span className="block text-xs text-[var(--pc-text-2)]">
              Choose or drop an image
            </span>
          </span>
        </button>
        {picture && (
          <GhostButton
            disabled={busy || reading}
            onClick={() => {
              setDraft(null);
              setError("");
              button.current?.focus();
            }}
          >
            Remove picture
          </GhostButton>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-[var(--pc-danger)]">
          {error}
        </p>
      )}
    </div>
  );
}
