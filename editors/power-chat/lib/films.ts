/**
 * Addresses that a player loads a film from while it plays. A server gives
 * one for a few hours; asked again meanwhile, it is the same one, so that the
 * browser finds what it has already loaded.
 */
const FRESH_MS = 60 * 60_000;
const MOST = 200;
const films = new Map<
  string,
  { at: number; address: Promise<string | null> }
>();

/** Null where the server has none: then all of the film is loaded first. */
export function filmAddress(
  key: string,
  ask: () => Promise<string | null>,
): Promise<string | null> {
  const known = films.get(key);
  if (known && Date.now() - known.at < FRESH_MS) return known.address;
  const film = { at: Date.now(), address: ask().catch(() => null) };
  films.delete(key);
  films.set(key, film);
  void film.address.then((address) => {
    if (!address && films.get(key) === film) films.delete(key);
  });
  const [oldest] = films.keys();
  if (films.size > MOST) films.delete(oldest);
  return film.address;
}

export const forgetFilm = (key: string): void => void films.delete(key);

/** How far it can play on from where it is, in seconds. */
export function loadedUntil({
  buffered,
  currentTime,
}: Pick<HTMLVideoElement, "buffered" | "currentTime">): number {
  for (let i = 0; i < buffered.length; i++)
    if (
      buffered.start(i) <= currentTime + 0.1 &&
      currentTime <= buffered.end(i)
    )
      return buffered.end(i);
  return currentTime;
}
