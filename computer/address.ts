/** Which addresses this program talks to. */

const onThisComputer = (url: URL) =>
  /^(localhost|127(\.\d+){3}|\[::1\])$/.test(url.hostname);

function urlOf(typed: string): URL | null {
  try {
    const url = new URL(typed);
    const plain =
      !url.username && !url.password && !url.search && !url.hash && url.host;
    return plain ? url : null;
  } catch {
    return null;
  }
}

const whole = (url: URL) => `${url.origin}${url.pathname.replace(/\/+$/, "")}`;

/** Power Chat's address: https, or http on this computer. */
export function powerChatAddress(typed: string): string | null {
  const url = urlOf(typed.trim());
  if (!url) return null;
  if (url.protocol === "https:") return whole(url);
  return url.protocol === "http:" && onThisComputer(url) ? whole(url) : null;
}

/**
 * A model server's address, on this computer only: `8084`, `localhost:8084`,
 * `http://127.0.0.1:8084/v1`. "localhost" becomes a number, so that nothing
 * can point the name elsewhere.
 */
export function modelAddress(typed: string): string | null {
  const text = typed.trim();
  const url = urlOf(
    /^\d+$/.test(text)
      ? `http://127.0.0.1:${text}`
      : /^[a-z]+:\/\//i.test(text)
        ? text
        : `http://${text}`,
  );
  if (!url || url.protocol !== "http:" || !onThisComputer(url)) return null;
  if (url.hostname === "localhost") url.hostname = "127.0.0.1";
  return whole(url);
}

export const portOf = (address: string): number =>
  Number(new URL(address).port || "80");
