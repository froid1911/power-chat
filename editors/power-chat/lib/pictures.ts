/** Loaded profile pictures, each once however many avatars show it. */

const RETRY_MS = 60_000;
const MAX_KEPT = 400;

export function createPictures(
  toUrl: (blob: Blob) => string,
  clock: () => number = Date.now,
) {
  type Entry = {
    url: string | null;
    failedAt: number | null;
    loading: Promise<string | null>;
  };
  const kept = new Map<string, Entry>();
  return {
    /** The URL if it has loaded already, so that it shows without a flicker. */
    ready: (key: string): string | null => kept.get(key)?.url ?? null,
    /** Resolves to null when it can't be loaded, and doesn't try for a while. */
    get(key: string, load: () => Promise<Blob>): Promise<string | null> {
      const known = kept.get(key);
      if (
        known &&
        (known.failedAt === null || clock() - known.failedAt < RETRY_MS)
      ) {
        return known.loading;
      }
      const entry: Entry = {
        url: null,
        failedAt: null,
        loading: Promise.resolve(null),
      };
      entry.loading = load().then(
        (blob) => (entry.url = toUrl(blob)),
        () => {
          entry.failedAt = clock();
          return null;
        },
      );
      kept.delete(key);
      kept.set(key, entry);
      if (kept.size > MAX_KEPT) {
        // Avatars on the page keep what they show; the bytes stay with them.
        for (const oldest of kept.keys()) {
          kept.delete(oldest);
          break;
        }
      }
      return entry.loading;
    },
  };
}
