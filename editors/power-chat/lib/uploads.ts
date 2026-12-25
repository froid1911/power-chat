/**
 * Files waiting to be sent with the next message. Each uploads to Switchboard
 * as soon as it is added, so sending is instant; the message then carries
 * the files' references.
 */
import { useAttachments } from "@powerhousedao/reactor-browser";
import { generateId } from "document-model";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Attachment, ChatFeatures } from "./api.js";
import { useUnsaved } from "./unsaved.js";
import {
  extensionOf,
  formatBytes,
  isImage,
  isVideo,
  seedFileUrl,
} from "./files.js";

export type PendingUpload = {
  key: string;
  name: string;
  size: number;
  type: string;
  /** A local preview of an image or a video. */
  previewUrl: string | null;
  status: "uploading" | "done" | "error";
  /** 0 to 1. */
  progress: number;
  attachment?: Attachment;
  error?: string;
};

function imageSize(
  url: string,
): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () =>
      resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

export function useUploads(
  serverId: string,
  features: ChatFeatures | null,
  onError: (message: string) => void,
) {
  const client = useAttachments();
  const [items, setItems] = useState<PendingUpload[]>([]);
  const aborts = useRef(new Map<string, AbortController>());
  // Previews that became a sent message's local copy stay alive.
  const kept = useRef(new Set<string>());
  const count = useRef(0);
  useEffect(() => {
    count.current = items.length;
  }, [items]);
  // Only this page has them, also those that are up and wait to be sent.
  useUnsaved(items.length > 0);

  const update = useCallback((key: string, change: Partial<PendingUpload>) => {
    setItems((list) =>
      list.map((item) => (item.key === key ? { ...item, ...change } : item)),
    );
  }, []);

  const start = useCallback(
    async (key: string, file: File, previewUrl: string | null) => {
      if (!client) return;
      const controller = new AbortController();
      aborts.current.set(key, controller);
      try {
        const size =
          previewUrl && isImage(file.type) ? await imageSize(previewUrl) : null;
        const prepared = await client.preprocess(file, {
          documentId: serverId,
        });
        await client.upload(
          { preprocessed: prepared, signal: controller.signal },
          {
            onProgress: (p) =>
              update(key, {
                progress: p.total ? Math.min(1, p.loaded / p.total) : 0,
              }),
          },
        );
        if (previewUrl && isImage(file.type)) {
          seedFileUrl(prepared.ref, previewUrl);
          kept.current.add(previewUrl);
        }
        update(key, {
          status: "done",
          progress: 1,
          attachment: {
            id: key,
            ref: prepared.ref,
            fileName: file.name || "file",
            mimeType: file.type,
            sizeBytes: prepared.sizeBytes,
            width: size?.width ?? null,
            height: size?.height ?? null,
          },
        });
      } catch (error) {
        if (controller.signal.aborted) return;
        update(key, {
          status: "error",
          error:
            (error as Error).name === "UploadTooLarge"
              ? "Too large for this Switchboard"
              : "Upload failed",
        });
      } finally {
        aborts.current.delete(key);
      }
    },
    [client, serverId, update],
  );

  const add = useCallback(
    (files: File[]) => {
      if (files.length === 0) return;
      if (!client || !features?.files) {
        onError("This Switchboard doesn't take files.");
        return;
      }
      const room = features.maxFiles - count.current;
      if (files.length > room) {
        onError(`You can send ${features.maxFiles} files at a time.`);
      }
      const fresh: Array<{ item: PendingUpload; file: File }> = [];
      for (const original of files.slice(0, Math.max(0, room))) {
        const extension = extensionOf(original.name);
        if (extension && features.blockedFileTypes.includes(extension)) {
          onError(`.${extension} files can't be sent here.`);
          continue;
        }
        if (original.size > features.maxFileBytes) {
          onError(
            `${original.name} is larger than ${formatBytes(features.maxFileBytes)}.`,
          );
          continue;
        }
        // Switchboard refuses a file without a media type.
        const file = original.type
          ? original
          : new File([original], original.name, {
              type: "application/octet-stream",
            });
        const previewUrl =
          isImage(file.type) || isVideo(file.type)
            ? URL.createObjectURL(file)
            : null;
        fresh.push({
          file,
          item: {
            key: generateId(),
            name: file.name || "file",
            size: file.size,
            type: file.type,
            previewUrl,
            status: "uploading",
            progress: 0,
          },
        });
      }
      if (fresh.length === 0) return;
      setItems((list) => [...list, ...fresh.map((f) => f.item)]);
      for (const { item, file } of fresh)
        void start(item.key, file, item.previewUrl);
    },
    [client, features, onError, start],
  );

  const remove = useCallback((key: string) => {
    aborts.current.get(key)?.abort();
    setItems((list) => {
      const item = list.find((i) => i.key === key);
      if (item?.previewUrl && !kept.current.has(item.previewUrl)) {
        URL.revokeObjectURL(item.previewUrl);
      }
      return list.filter((i) => i.key !== key);
    });
  }, []);

  /** Takes the uploaded files for a message and empties the tray. */
  const take = useCallback((): Attachment[] => {
    const done = items.flatMap((i) => (i.attachment ? [i.attachment] : []));
    for (const item of items) {
      if (item.previewUrl && !kept.current.has(item.previewUrl)) {
        URL.revokeObjectURL(item.previewUrl);
      }
    }
    setItems([]);
    return done;
  }, [items]);

  // Leaving the channel cancels uploads in flight.
  useEffect(() => {
    const running = aborts.current;
    return () => {
      for (const controller of running.values()) controller.abort();
    };
  }, []);

  return {
    items,
    add,
    remove,
    take,
    /** Whether the Switchboard and Connect can take files. */
    enabled: Boolean(client && features?.files),
    uploading: items.some((i) => i.status === "uploading"),
    ready: items.some((i) => i.status === "done"),
  };
}

export type Uploads = ReturnType<typeof useUploads>;
