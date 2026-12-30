/**
 * The installed app opens where one was. Connect's `start_url` is its home
 * page, so a window of the installed app keeps the address of the drive or
 * document it shows, and a start from the icon goes there before Connect makes
 * its router. Only the path is kept: a query may hold an invitation or a call.
 */
import { type RefusedSync, refusedAt } from "./unlock.js";

const KEY = "workos:last-page:";
/** Not "fullscreen": a browser's tab can be that too. */
const OWN_WINDOW =
  "(display-mode: standalone), (display-mode: minimal-ui), (display-mode: window-controls-overlay)";
const LOOK_MS = 2_000;

/** The place, and whose it is: a person's address, or "" for a guest. */
type Kept = {
  who: string;
  drive: string;
  path: string;
  /** Closed to them when last looked at: the next start is at home. */
  refused?: true;
};

/** The parts of Connect's page state that are read here. */
type Connect = {
  basePath?: string;
  routerBasename?: string;
  drives?: Array<{ header: { id: string; slug?: string | null } }>;
  selectedDriveId?: string;
  renown?: {
    user?: { address?: string };
    on?: (event: "user", listener: () => void) => unknown;
  };
  /** There as soon as the router is. */
  navigation?: unknown;
  reactorClientModule?: {
    reactorModule?: { syncModule?: { syncManager?: RefusedSync } };
  };
};

/** Once a page, from the module that Connect loads with the package. */
export function openLastPage(): void {
  // Switchboard and Connect's worker load the package as well.
  if (typeof window === "undefined") return;
  const page = window as unknown as Omit<Window, "ph"> & { ph?: Connect };
  const { location } = page;
  const iPhone = page.navigator as { standalone?: boolean } | undefined;
  const installed = iPhone?.standalone || page.matchMedia?.(OWN_WINDOW).matches;

  /** Whom this window is open for: it isn't told of a sign-out in another. */
  let person = "";
  /** Where a reload found this window: it didn't move there. */
  let found: string | null = null;

  const home = () => {
    const base = page.ph?.routerBasename ?? page.ph?.basePath ?? "/";
    return base.endsWith("/") ? base : `${base}/`;
  };
  const isKeepable = (path: string) =>
    path.startsWith(home()) &&
    /^d\/[^/]+(\/[^/]+)?\/?$/.test(path.slice(home().length));
  const who = () => page.ph?.renown?.user?.address?.toLowerCase() ?? "";
  /**
   * The place under the drive's address of today: a new drive may get its slug
   * after it was opened. Null if Connect doesn't list the drive.
   */
  const addressOf = ({ drive, path }: Kept) => {
    const listed = page.ph?.drives?.find(({ header }) => header.id === drive);
    if (!listed) return null;
    const { id, slug } = listed.header;
    const [, name = "", ...rest] = path.slice(home().length).split("/");
    const now =
      slug && slug !== id
        ? encodeURIComponent(slug)
        : name.endsWith(id)
          ? name
          : id;
    return `${home()}${["d", now, ...rest].join("/")}`;
  };

  const read = (): Kept | null => {
    try {
      const kept = JSON.parse(
        page.localStorage.getItem(KEY + home()) ?? "null",
      ) as Kept | null;
      return typeof kept?.path === "string" && isKeepable(kept.path)
        ? kept
        : null;
    } catch {
      return null;
    }
  };
  const write = (next: Kept | null) => {
    try {
      const text = next && JSON.stringify(next);
      if (page.localStorage.getItem(KEY + home()) === text) return;
      // First, so that a full storage doesn't keep an older place.
      page.localStorage.removeItem(KEY + home());
      if (text) page.localStorage.setItem(KEY + home(), text);
    } catch {
      // The app starts at home then.
    }
  };

  const moved = () => {
    const path = location.pathname;
    // While Connect starts, nobody went anywhere.
    if (!page.ph?.navigation || path === found) return;
    found = null;
    if (who() !== person) return;
    const drive = page.ph.selectedDriveId;
    write(drive && isKeepable(path) ? { who: who(), drive, path } : null);
  };

  /** Marked, not removed: a refusal may pass, also with a reload. */
  const look = () => {
    const kept = read();
    if (kept?.path !== location.pathname || kept.who !== who()) return;
    const sync =
      page.ph?.reactorClientModule?.reactorModule?.syncModule?.syncManager;
    if (!sync) return;
    write({ ...kept, refused: refusedAt(sync, kept.drive) ? true : undefined });
  };

  page.addEventListener("ph:renownUpdated", () => {
    person = who();
    page.ph?.renown?.on?.("user", () => {
      if (who() === person) return;
      person = who();
      found = null;
      // The page that somebody leaves behind isn't the next one's.
      if (!person) write(null);
      else if (installed) moved();
    });
  });
  // A browser's tab only forgets the place of somebody who signs out.
  if (!installed) return;

  const [load] = page.performance.getEntriesByType(
    "navigation",
  ) as PerformanceNavigationTiming[];
  const loadedAnew = load?.type !== "navigate";
  if (loadedAnew) found = location.pathname;
  let starting = !loadedAnew && !location.search && !location.hash;
  // Connect lists the drives after the sign-in and before it makes the router.
  page.addEventListener("ph:drivesUpdated", () => {
    if (!starting || !page.ph?.drives || !page.ph.renown) return;
    starting = false;
    const isHome = [home(), home().slice(0, -1)].includes(location.pathname);
    if (page.ph.navigation || !isHome) return;
    const kept = read();
    // A page of ours that leads to the home page means the home page.
    const fromIcon = !page.document.referrer.startsWith(location.origin);
    const mayUse = fromIcon && kept?.who === who() && !kept.refused;
    const address = mayUse ? addressOf(kept) : null;
    // Above the home page, so that "back" leads there as ever.
    if (address) page.history.pushState(null, "", address);
    else write(null);
  });
  page.addEventListener("ph:selectedDriveIdUpdated", moved);
  page.addEventListener("ph:selectedNodeIdUpdated", moved);
  setInterval(look, LOOK_MS);
}
