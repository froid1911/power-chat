/**
 * Which Power Chat this is. An open page keeps the app it was loaded with:
 * Connect fetches a package when the page loads, and not again. So after an
 * update the server is newer than the pages that were open, until each of
 * them is loaded again; see update.ts.
 */
import pkg from "../../../package.json" with { type: "json" };

export const APP_VERSION: string = pkg.version;

/**
 * The address of one of this app's files that holds after the next release
 * too. Connect loads a package from an address without its version, where the
 * registry has the latest one's files only; those of each version stay under
 * their own. Null where the address isn't a registry's.
 */
export function lastingUrl(url: string): string | null {
  const at = `/${pkg.name}/`;
  return url.includes(at)
    ? url.replace(at, `/${pkg.name}@${APP_VERSION}/`)
    : null;
}

/** The numbers of a version; what follows a "-" or "+" doesn't count. */
const parts = (version: string): number[] =>
  version
    .split(/[-+]/)[0]
    .split(".")
    .map((part) => Number.parseInt(part, 10) || 0);

/** Whether `version` is a later release than `than`. */
export function isNewer(version: string, than: string): boolean {
  const [a, b] = [parts(version), parts(than)];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const [left, right] = [a[i] ?? 0, b[i] ?? 0];
    if (left !== right) return left > right;
  }
  return false;
}
