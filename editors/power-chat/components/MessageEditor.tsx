import { useEffect, useRef, useState } from "react";
import { isHandheld } from "../lib/active.js";
import { isForWord, isSendKey } from "../lib/enter.js";
import { write } from "../lib/keyboard.js";
import { useEmoticons } from "../lib/use-emoticons.js";
import { GhostButton, PrimaryButton } from "./ui.js";

/** A message's text while its author changes it. */
export function MessageEditor({
  content,
  hasFiles = false,
  onSave,
  onClose,
}: {
  content: string;
  /** Then it needs no text. */
  hasFiles?: boolean;
  /** Resolves to whether it was saved. */
  onSave: (content: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(content);
  const ref = useRef<HTMLTextAreaElement>(null);
  const saving = useRef(false);
  // A phone has neither Escape nor an Enter that saves.
  const [touch] = useState(isHandheld);
  const emoticons = useEmoticons(ref, draft, setDraft);

  useEffect(() => {
    const el = ref.current;
    write(el);
    el?.setSelectionRange(el.value.length, el.value.length);
  }, []);

  const save = async () => {
    // What it has already stays as it was sent.
    emoticons.keep(content);
    const next = emoticons.finish(draft).trim();
    if ((!next && !hasFiles) || next === content) return onClose();
    if (saving.current) return;
    saving.current = true;
    const saved = await onSave(next);
    saving.current = false;
    // What was typed meanwhile stays.
    if (saved && ref.current?.value.trim() === draft.trim()) onClose();
  };

  return (
    <div className="mt-1">
      <textarea
        ref={ref}
        value={draft}
        onChange={emoticons.onChange}
        onKeyDown={(e) => {
          emoticons.onKeyDown(e);
          if (isSendKey(e)) {
            e.preventDefault();
            void save();
          }
          // While a keyboard puts words together, it only drops those.
          if (e.key === "Escape" && !isForWord(e)) onClose();
        }}
        // For browsers that don't size a field by its content.
        rows={Math.min(8, draft.split("\n").length)}
        aria-label="Edit message"
        className="field-sizing-content max-h-60 w-full resize-none rounded-lg bg-[var(--pc-input)] px-3 py-2 text-[15px] outline-none"
      />
      {touch ? (
        <div className="mt-1 flex justify-end gap-2">
          <GhostButton onClick={onClose}>Cancel</GhostButton>
          <PrimaryButton onClick={() => void save()}>Save</PrimaryButton>
        </div>
      ) : (
        <p className="mt-1 text-[12px] text-[var(--pc-text-3)]">
          Escape to cancel, Enter to save
        </p>
      )}
    </div>
  );
}
