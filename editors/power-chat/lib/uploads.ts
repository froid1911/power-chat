/**
 * Files waiting to be sent with the next message. Each uploads to Switchboard
 * as soon as it is added, so sending is instant; the message then carries
 * the files' references. Pictures and videos are made smaller before that, and
 * lose where they were taken (smaller/), whatever size someone chooses.
 */
import { useAttachments } from "@powerhousedao/reactor-browser";
import { generateId } from "document-model";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Attachment, ChatFeatures } from "./api.js";
import { loadAgain } from "./load-part.js";
import { ownClient } from "./own-client.js";
import { useUnsaved } from "./unsaved.js";
import {
  blockedAs,
  formatBytes,
  isImage,
  isVideo,
  seedFileUrl,
} from "./files.js";
import type { About, Outcome, Progress, Size } from "./smaller/types.js";

export type PendingUpload = {
  key: string;
  name: string;
  size: number;
  type: string;
  /** What it was before it was made smaller. */
  was?: number;
  /** A local preview of an image or a video. */
  previewUrl: string | null;
  /** While "asks", its place can't be taken out, and someone has to decide. */
  status: "making" | "uploading" | "asks" | "done" | "error";
  /** 0 to 1. */
  progress: number;
  /** While it is made: what for, before that, and the seconds that are left. */
  doing?: Progress["doing"];
  left?: number;
  attachment?: Attachment;
  error?: string;
  /** What helps against that. */
  help?: string;
  /** What was asked for, and what it can be, if there is a choice. */
  chosen?: Size;
  sizes?: Size[];
  /** How large it gets in each size, where that is known. */
  about?: About;
  /** The original is too large to be sent. */
  originalTooLarge?: boolean;
  /** Why it isn't smaller. */
  note?: string;
  /** What had to be lowered so that it can be sent. */
  lowered?: string;
};

/**
 * Whether a file may be a picture or a video: then smaller/ looks into it.
 * Browsers name no type for some of them, such as HEIC on a PC.
 */
export const mayBeMedia = ({ type }: Pick<File, "type">): boolean =>
  type === "" ||
  type === "application/octet-stream" ||
  /^(image|video)\/(?!svg)/.test(type);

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

/** The size of a video as it plays, or null where the browser can't tell soon. */
function videoSize(
  url: string,
): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    const done = () => {
      clearTimeout(timer);
      const { videoWidth: width, videoHeight: height } = video;
      video.removeAttribute("src");
      video.load();
      resolve(width && height ? { width, height } : null);
    };
    const timer = setTimeout(done, 4000);
    video.onloadedmetadata = done;
    video.onerror = done;
    video.preload = "metadata";
    video.muted = true;
    video.src = url;
  });
}

/** Switchboard refuses a file without a media type. */
const typed = (file: File): File =>
  file.type
    ? file
    : new File([file], file.name, { type: "application/octet-stream" });

const tooLarge = (file: File, limit: number) =>
  `${formatBytes(file.size)} is too large. The most here is ${formatBytes(limit)}.`;

/** What the tray shows after a file was looked into, and what goes up: nothing while `file` is null. */
export function whatNext(
  file: File,
  outcome: Outcome,
  limit: number,
): { change: Partial<PendingUpload>; file: File | null } {
  // The tray may still show what an earlier size has made of it.
  const { name, size, type } = file;
  const picked = { name: name || "file", size, ...(type && { type }) };
  const no = (error: string, more: Partial<PendingUpload> = {}) => ({
    change: { ...picked, status: "error" as const, error, ...more },
    file: null,
  });
  if (outcome.as === "no") {
    const { why, help, sizes, about } = outcome;
    return no(why, { help, sizes, about });
  }
  const ready = typed(outcome.as === "ready" ? outcome.file : file);
  if (ready.size > limit) return no(tooLarge(ready, limit));
  if (outcome.as === "asks")
    return { change: { ...picked, status: "asks", sizes: [] }, file: null };
  if (outcome.as === "other")
    return {
      change: { ...picked, sizes: [], chosen: undefined },
      file: ready,
    };
  return {
    change: {
      name: ready.name,
      size: ready.size,
      type: ready.type,
      was: ready.size < file.size * 0.95 ? file.size : undefined,
      sizes: outcome.sizes,
      about: outcome.about,
      note: outcome.note,
      lowered: outcome.lowered,
    },
    file: ready,
  };
}

const loadSmaller = () => import("./smaller/client.js");

/** Null once nobody waits for it. */
async function smaller(
  file: File,
  size: Size,
  features: ChatFeatures,
  signal: AbortSignal,
  onProgress: (progress: Progress) => void,
): Promise<Outcome | null> {
  try {
    const { makeSmaller } = await loadAgain(loadSmaller);
    return await makeSmaller(
      {
        file,
        size,
        limit: features.maxFileBytes,
        blocked: features.blockedFileTypes,
      },
      { signal, onProgress },
    );
  } catch (error) {
    if (signal.aborted) return null;
    // Without it nothing takes the place out, so nothing is sent unasked.
    console.warn("[power-chat] A file wasn't looked into:", error);
    return { as: "asks" };
  }
}

export function useUploads(
  serverId: string,
  features: ChatFeatures | null,
  onError: (message: string) => void,
  /** An address on the chat's Switchboard. */
  address: string,
) {
  const client = useAttachments();
  const [items, setItems] = useState<PendingUpload[]>([]);
  const aborts = useRef(new Map<string, AbortController>());
  /** The files as they were picked, for another size. */
  const originals = useRef(new Map<string, File>());
  // Previews that became a sent message's local copy stay alive.
  const kept = useRef(new Set<string>());
  const count = useRef(0);
  const latest = useRef(items);
  useEffect(() => {
    count.current = items.length;
    latest.current = items;
  }, [items]);
  // Only this page has them, also those that are up and wait to be sent.
  useUnsaved(items.length > 0);

  const update = useCallback((key: string, change: Partial<PendingUpload>) => {
    setItems((list) =>
      list.map((item) => (item.key === key ? { ...item, ...change } : item)),
    );
  }, []);

  /** Puts another picture in the tray, and lets go of the one before. */
  const show = useCallback((key: string, file: File) => {
    const previewUrl = URL.createObjectURL(file);
    setItems((list) =>
      list.map((item) => {
        if (item.key !== key) return item;
        if (item.previewUrl && !kept.current.has(item.previewUrl))
          URL.revokeObjectURL(item.previewUrl);
        return { ...item, previewUrl };
      }),
    );
    return previewUrl;
  }, []);

  const upload = useCallback(
    async (key: string, file: File, controller: AbortController) => {
      if (!client) return;
      try {
        const image = isImage(file.type);
        const previewUrl = image || isVideo(file.type) ? show(key, file) : null;
        const size = previewUrl
          ? await (image ? imageSize : videoSize)(previewUrl)
          : null;
        const prepared = await client.preprocess(file, {
          documentId: serverId,
        });
        const send = (through: Pick<typeof client, "upload">) =>
          through.upload(
            { preprocessed: prepared, signal: controller.signal },
            {
              onProgress: (p) => {
                if (!controller.signal.aborted)
                  update(key, {
                    progress: p.total ? Math.min(1, p.loaded / p.total) : 0,
                  });
              },
            },
          );
        try {
          await send(client);
        } catch (error) {
          // Refused as signed out: Connect's pass was over, ours lasts longer.
          // Its client says so only in words ("Reservation create failed: 401").
          const signedOut = /failed: 401\b/.test((error as Error).message);
          if (!signedOut || controller.signal.aborted) throw error;
          await send(await ownClient(new URL(address).origin));
        }
        if (controller.signal.aborted) return;
        if (image && previewUrl && seedFileUrl(prepared.ref, previewUrl))
          kept.current.add(previewUrl);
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
        console.error("Couldn't send the file:", error);
        update(key, {
          status: "error",
          error:
            (error as Error).name === "UploadTooLarge"
              ? "Too large to send here"
              : "Upload failed",
        });
      }
    },
    [client, serverId, show, update, address],
  );

  /** Makes a file ready and uploads it; what was being done for it stops. */
  const start = useCallback(
    async (key: string, file: File, chosen: Size, as?: "it is") => {
      if (!features) return;
      aborts.current.get(key)?.abort();
      const controller = new AbortController();
      const { signal } = controller;
      aborts.current.set(key, controller);
      const limit = features.maxFileBytes;
      let ready = typed(file);
      if (mayBeMedia(file) && as !== "it is") {
        update(key, {
          status: "making",
          progress: 0,
          doing: undefined,
          left: undefined,
          chosen,
          error: undefined,
          help: undefined,
          note: undefined,
          lowered: undefined,
          was: undefined,
          attachment: undefined,
        });
        const outcome = await smaller(file, chosen, features, signal, (now) =>
          update(key, {
            progress: now.part,
            doing: now.doing,
            left: now.left,
            ...(now.sizes ? { sizes: now.sizes, about: now.about } : {}),
          }),
        );
        if (signal.aborted || !outcome) return;
        const next = whatNext(file, outcome, limit);
        update(key, next.change);
        if (!next.file) return;
        ready = next.file;
      } else if (ready.size > limit) {
        update(key, { status: "error", error: tooLarge(file, limit) });
        return;
      }
      update(key, { status: "uploading", progress: 0 });
      await upload(key, ready, controller);
    },
    [features, update, upload],
  );

  const add = useCallback(
    (files: File[]) => {
      if (files.length === 0) return;
      if (!client || !features?.files) {
        onError("Sending files isn't available here yet.");
        return;
      }
      const room = features.maxFiles - count.current;
      if (files.length > room) {
        onError(`You can send ${features.maxFiles} files at a time.`);
      }
      const fresh: Array<{ item: PendingUpload; file: File }> = [];
      for (const original of files.slice(0, Math.max(0, room))) {
        const extension = blockedAs(original.name);
        if (extension && features.blockedFileTypes.includes(extension)) {
          onError(`.${extension} files can't be sent here.`);
          continue;
        }
        const isTooLarge = original.size > features.maxFileBytes;
        if (isTooLarge && !mayBeMedia(original)) {
          onError(
            `${original.name} is larger than ${formatBytes(features.maxFileBytes)}.`,
          );
          continue;
        }
        const file = original;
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
            status: mayBeMedia(file) ? "making" : "uploading",
            progress: 0,
            originalTooLarge: isTooLarge,
          },
        });
      }
      if (fresh.length === 0) return;
      setItems((list) => [...list, ...fresh.map((f) => f.item)]);
      for (const { item, file } of fresh) {
        originals.current.set(item.key, file);
        void start(item.key, file, "small");
      }
    },
    [client, features, onError, start],
  );

  /** Makes it anew in another size. */
  const choose = useCallback(
    (key: string, size: Size) => {
      const file = originals.current.get(key);
      if (file) void start(key, file, size);
    },
    [start],
  );

  /** Sends it with its place: someone said so. */
  const sendAsIs = useCallback(
    (key: string) => {
      const file = originals.current.get(key);
      if (file) void start(key, file, "original", "it is");
    },
    [start],
  );

  const remove = useCallback((key: string) => {
    aborts.current.get(key)?.abort();
    originals.current.delete(key);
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
    originals.current.clear();
    setItems([]);
    return done;
  }, [items]);

  // Leaving the channel cancels uploads in flight, and lets go of previews: a
  // smaller video lies in memory as long as its preview does.
  useEffect(() => {
    const running = aborts.current;
    const sent = kept.current;
    return () => {
      for (const controller of running.values()) controller.abort();
      for (const { previewUrl } of latest.current)
        if (previewUrl && !sent.has(previewUrl))
          URL.revokeObjectURL(previewUrl);
    };
  }, []);

  return {
    items,
    add,
    remove,
    take,
    choose,
    sendAsIs,
    /** Whether the Switchboard and Connect can take files. */
    enabled: Boolean(client && features?.files),
    making: items.some((i) => i.status === "making"),
    uploading: items.some((i) => i.status === "uploading"),
    asking: items.some((i) => i.status === "asks"),
    ready: items.some((i) => i.status === "done"),
  };
}

export type Uploads = ReturnType<typeof useUploads>;
