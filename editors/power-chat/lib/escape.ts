/** What closes each open dialog, the one on top last. */
const open: Array<() => void> = [];
const onKey = (e: KeyboardEvent) => {
  if (e.key === "Escape") open.at(-1)?.();
};

/**
 * Escape calls `close` while nothing else is open on top, until the returned
 * call. One listener for all: with one each, a key also closed what is below.
 */
export function closeOnEscape(close: () => void): () => void {
  open.push(close);
  window.addEventListener("keydown", onKey);
  return () => {
    open.splice(open.lastIndexOf(close), 1);
    if (open.length === 0) window.removeEventListener("keydown", onKey);
  };
}
