/**
 * The bytes of files someone has looked at, kept by content: scrolling back,
 * opening a file large, or downloading it then loads nothing again.
 */
import { createContext, useCallback, useEffect, useState } from "react";
import type { Attachment, ChatMessage } from "./api.js";
import { useChat } from "./chat.js";
import { plainError } from "./plain-error.js";

const MOST_BYTES = 48 * 1024 * 1024;
const kept = new Map<string, { blob: Promise<Blob>; size: number }>();

/** Without an answer from the server, a browser only says "Failed to fetch". */
const inWords = (e: unknown): never => {
  if (!(e instanceof TypeError)) throw e;
  throw new Error(plainError(e, "load this file"));
};

export function keepBytes(
  { ref, sizeBytes }: Pick<Attachment, "ref" | "sizeBytes">,
  load: () => Promise<Blob>,
): Promise<Blob> {
  const known = kept.get(ref) ?? {
    blob: load().catch(inWords),
    size: sizeBytes,
  };
  // A failed load is forgotten, so the next look tries again.
  if (!kept.has(ref)) known.blob.catch(() => kept.delete(ref));
  // The one looked at last goes last.
  kept.delete(ref);
  kept.set(ref, known);
  let total = 0;
  for (const { size } of kept.values()) total += size;
  for (const [oldest, { size }] of kept) {
    if (total <= MOST_BYTES || oldest === ref) break;
    kept.delete(oldest);
    total -= size;
  }
  return known.blob;
}

/**
 * Gets the bytes of a message's file. Until the server has said whether it has
 * files, that waits.
 */
export function useBytes() {
  const { api, features } = useChat();
  const path = features && features.filesPath;
  const isTold = features !== null;
  const [later] = useState(() => {
    let tell: (path: string | null) => void = () => undefined;
    const path = new Promise<string | null>((done) => (tell = done));
    return { path, tell };
  });
  useEffect(() => {
    if (isTold) later.tell(path);
  }, [isTold, path, later]);
  return useCallback(
    async (message: ChatMessage, file: Attachment): Promise<Blob> => {
      const from = isTold ? path : await later.path;
      if (!from) throw new Error("Files aren't available here yet.");
      return keepBytes(file, () => api.fetchFile(from, message.id, file.id));
    },
    [api, isTold, path, later],
  );
}

/**
 * Shows a file over the whole window; `from` is what one opened it with. One
 * that was written into a message, rather than sent with it, brings its bytes.
 */
export const OpenFile = createContext<
  | ((
      message: ChatMessage,
      file: Attachment,
      from: HTMLElement,
      bytes?: Blob,
    ) => void)
  | null
>(null);
