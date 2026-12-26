/** Copies a text, and knows for a moment whether that worked. */
import { useCallback, useEffect, useState } from "react";

export function useCopied(text: string) {
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => {
    if (copied === null) return;
    const timer = setTimeout(() => setCopied(null), 2500);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = useCallback(async () => {
    try {
      // Without a safe connection there is no clipboard at all.
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }, [text]);
  const says =
    copied === null ? "" : copied ? "Copied" : "The browser didn't allow it";
  return { copied, says, copy };
}
