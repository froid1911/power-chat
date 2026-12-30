/**
 * What would be lost if the page were loaded again now, and can't be seen in
 * its fields: files that wait to be sent or are on their way up, the message
 * someone is replying to. Whoever has such a thing holds it here until it is
 * sent or dropped, and the page doesn't load itself anew meanwhile; see
 * update.ts. Text someone wrote is kept anyway, see drafts.ts.
 */
import { useEffect } from "react";

/** A reload costs a reply only what it answers, and the rest for good. */
type Kind = "work" | "reply";

function createUnsaved() {
  const held = new Map<object, Kind>();
  const listeners = new Set<() => void>();
  const tell = () => {
    for (const listener of [...listeners]) listener();
  };
  return {
    /** Whether there is something, or something of this kind. */
    any: (kind?: Kind): boolean =>
      kind ? [...held.values()].includes(kind) : held.size > 0,
    /** Something is unsaved until the returned call. */
    hold(kind: Kind = "work"): () => void {
      const mine = {};
      held.set(mine, kind);
      tell();
      return () => {
        if (held.delete(mine)) tell();
      };
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export const unsaved = createUnsaved();

/** While `is`, the page isn't loaded again by itself. */
export function useUnsaved(is: boolean, kind?: Kind): void {
  useEffect(() => (is ? unsaved.hold(kind) : undefined), [is, kind]);
}
