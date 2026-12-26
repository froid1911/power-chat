/** Copies a text, and says whether that worked. */
import { useEffect, useState } from "react";
import { GhostButton } from "./ui.js";

export function CopyButton({
  text,
  describe,
  children = "Copy",
}: {
  text: string;
  /** What a screen reader says, where the label alone is one of many. */
  describe: string;
  children?: string;
}) {
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => {
    if (copied === null) return;
    const timer = setTimeout(() => setCopied(null), 2500);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = async () => {
    try {
      // Without a safe connection there is no clipboard at all.
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <span className="flex items-center gap-2">
      <GhostButton
        className="px-3! py-1.5!"
        aria-label={describe}
        onClick={() => void copy()}
      >
        {children}
      </GhostButton>
      <span
        role="status"
        className="text-[12.5px] text-[var(--pc-text-2)] empty:hidden"
      >
        {copied === null ? "" : copied ? "Copied" : "Couldn't copy it"}
      </span>
    </span>
  );
}
