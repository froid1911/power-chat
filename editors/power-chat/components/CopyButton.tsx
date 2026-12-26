/** Copies a text, and says whether that worked. */
import { useCopied } from "../lib/use-copied.js";
import { GhostButton } from "./ui.js";

export function CopyButton({
  text,
  describe,
  isRaised = false,
  children = "Copy",
}: {
  text: string;
  /** What a screen reader says, where the label alone is one of many. */
  describe: string;
  /** Stands out, where copying is what one is here for. */
  isRaised?: boolean;
  children?: string;
}) {
  const { says, copy } = useCopied(text);
  return (
    <span className="flex items-center gap-2">
      <GhostButton
        className={`px-3! py-1.5! pointer-coarse:min-h-11 ${isRaised ? "bg-[var(--pc-raised)] text-[var(--pc-text)]!" : ""}`}
        aria-label={describe}
        onClick={() => void copy()}
      >
        {children}
      </GhostButton>
      <span
        role="status"
        className="text-[12.5px] text-[var(--pc-text-2)] empty:hidden"
      >
        {says}
      </span>
    </span>
  );
}
