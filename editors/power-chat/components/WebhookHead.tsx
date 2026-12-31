/** The head of a webhook's page: its picture, its name and how it is doing. */
import { type ReactNode, type RefObject, useRef, useState } from "react";
import type { Webhook } from "../lib/api.js";
import { plainError } from "../lib/plain-error.js";
import { PICTURE_TYPES, squarePicture } from "../lib/webhook-picture.js";
import { ImageIcon } from "./icons.js";
import { GhostButton } from "./ui.js";
import { WebhookAvatar } from "./webhook-parts.js";

export function WebhookHead({
  webhook,
  heading,
  busy,
  onPicture,
  onEdit,
  children,
}: {
  webhook: Pick<Webhook, "id" | "name" | "color" | "picture">;
  heading: RefObject<HTMLHeadingElement | null>;
  busy: boolean;
  /** Null takes it away. Left out while it can't be changed. */
  onPicture?: (picture: string | null) => void;
  /** Left out for whoever may not change it. */
  onEdit?: () => void;
  /** How it is doing. */
  children: ReactNode;
}) {
  const { name, picture } = webhook;
  const file = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const choose = () => file.current?.click();
  const take = async (chosen: File | undefined) => {
    if (!chosen) return;
    setProblem(null);
    try {
      onPicture?.(await squarePicture(chosen));
    } catch (e) {
      setProblem(plainError(e, "use this picture"));
    }
  };
  const label = picture ? "Change picture" : "Add a picture";
  const small = "px-2! py-1! text-[13px]! pointer-coarse:min-h-11";
  return (
    <div className="flex items-start gap-3">
      <input
        ref={file}
        type="file"
        accept={PICTURE_TYPES}
        hidden
        onChange={(e) => {
          void take(e.target.files?.[0]);
          // The same file again counts as chosen, too.
          e.target.value = "";
        }}
      />
      {/* The button beside it says the same to the keyboard and to readers. */}
      {onPicture ? (
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          disabled={busy}
          onClick={choose}
          className="group relative shrink-0 cursor-pointer rounded-full"
        >
          <WebhookAvatar webhook={webhook} size={56} />
          <span className="absolute -right-1 -bottom-1 grid h-6 w-6 place-items-center rounded-full border-2 border-[var(--pc-chat)] bg-[var(--pc-raised)] text-[var(--pc-text-2)] group-hover:text-[var(--pc-text)]!">
            <ImageIcon size={12} />
          </span>
        </button>
      ) : (
        <WebhookAvatar webhook={webhook} size={56} />
      )}
      <div className="min-w-0 flex-1">
        <h3
          ref={heading}
          tabIndex={-1}
          className="text-[16px] leading-tight font-semibold break-words outline-none!"
        >
          {name}
        </h3>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[13px] text-[var(--pc-text-2)]">
          {children}
        </div>
        {onPicture && (
          <div className="mt-0.5 -ml-2 flex flex-wrap">
            <GhostButton
              className={small}
              aria-label={`${label} of ${name}`}
              disabled={busy}
              onClick={choose}
            >
              {label}
            </GhostButton>
            {picture && (
              <GhostButton
                className={small}
                aria-label={`Remove the picture of ${name}`}
                disabled={busy}
                onClick={() => {
                  setProblem(null);
                  onPicture(null);
                  // This button goes with the picture.
                  heading.current?.focus();
                }}
              >
                Remove
              </GhostButton>
            )}
          </div>
        )}
        {problem && (
          <p role="alert" className="mt-1 text-[13px] text-[var(--pc-danger)]">
            {problem}
          </p>
        )}
      </div>
      {onEdit && (
        <GhostButton
          className="px-3! py-1.5! pointer-coarse:min-h-11"
          aria-label={`Change ${name}`}
          disabled={busy}
          onClick={onEdit}
        >
          Change
        </GhostButton>
      )}
    </div>
  );
}
