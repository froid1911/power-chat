import type { BackgroundPicture } from "./background.js";
import { scenes } from "./background-scenes.js";

type Saved = BackgroundPicture & { image: Blob };

function pictures<T>(
  mode: IDBTransactionMode,
  run: (
    store: IDBObjectStore,
    done: (value: T) => void,
    fail: (error: Error) => void,
  ) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("power-chat-backgrounds", 1);
    open.onupgradeneeded = () =>
      open.result.createObjectStore("pictures", { keyPath: "id" });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("pictures", mode);
      db.close();
      let result: T;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error);
      run(
        tx.objectStore("pictures"),
        (value) => {
          result = value;
        },
        reject,
      );
    };
  });
}

export async function listPictures(): Promise<BackgroundPicture[]> {
  const saved = await pictures<Saved[]>("readonly", (store, done) => {
    const all = store.getAll();
    all.onsuccess = () => done(all.result);
  }).catch(() => []);
  return [...scenes, ...saved.map(({ image, ...picture }) => picture)];
}

export async function picture(id: string): Promise<ImageBitmap> {
  const scene = scenes.find((item) => item.id === id);
  if (scene) {
    const img = new Image();
    img.src = scene.thumb;
    await img.decode();
    return createImageBitmap(img);
  }
  const image = await pictures<Blob | undefined>("readonly", (store, done) => {
    const get = store.get(id);
    get.onsuccess = () => done(get.result?.image);
  });
  if (!image) throw new Error("This background is no longer on this device.");
  return createImageBitmap(image);
}

function scaled(bitmap: ImageBitmap, edge: number) {
  const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#292538";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export async function addPicture(file: Blob): Promise<BackgroundPicture> {
  const unreadable = new Error(
    "Couldn't read this picture. Choose a PNG, JPEG, WebP or AVIF file.",
  );
  if (!/^image\/(png|jpeg|webp|avif)$/i.test(file.type)) throw unreadable;
  const bitmap = await createImageBitmap(file).catch(() => {
    throw unreadable;
  });
  try {
    const item = {
      id: crypto.randomUUID(),
      name: (file instanceof File && file.name) || "My background",
      own: true,
      thumb: scaled(bitmap, 240).toDataURL("image/jpeg", 0.8),
    };
    const image = await new Promise<Blob>((resolve, reject) =>
      scaled(bitmap, 1920).toBlob(
        (blob) => (blob ? resolve(blob) : reject(unreadable)),
        "image/jpeg",
        0.92,
      ),
    );
    // Counting and adding share one write transaction, even across tabs.
    return pictures("readwrite", (store, done, fail) => {
      const count = store.count();
      count.onsuccess = () => {
        if (count.result >= 12)
          return fail(
            new Error(
              "Remove a picture first. You can keep up to 12 backgrounds.",
            ),
          );
        store.add({ ...item, image });
        done(item);
      };
    });
  } finally {
    bitmap.close();
  }
}

export function removePicture(id: string): Promise<void> {
  return pictures("readwrite", (store) => {
    store.delete(id);
  });
}
