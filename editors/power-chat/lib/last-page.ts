/**
 * The installed app opens where one was. Connect's `start_url` is its home
 * page, so a window of the installed app keeps the address of the drive or
 * document it shows, and a start from the icon goes there before Connect makes
 * its router. Only the path is kept: a query may hold an invitation or a call.
 */
import { drivePathOf } from "./push.js";
import { type RefusedSync, shutOut } from "./unlock.js";

const KEY = "workos:last-page:";
/** Not "fullscreen": a browser's tab can be that too. */
const OWN_WINDOW =
  "(display-mode: standalone), (display-mode: minimal-ui), (display-mode: window-controls-overlay)";
/** By then Connect knows whether the drive is refused. */
const WATCH_MS = 60_000;
const LOOK_MS = 1_000;

/** The place, and whose it is: a person's address, or "" for a guest. */
type Kept = { who: string; drive: string; slug?: string | null; path: string };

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
  navigation?: { open: (to: undefined, how: { replace: boolean }) => void };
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
  if (!iPhone?.standalone && !page.matchMedia?.(OWN_WINDOW).matches) return;

  const [load] = page.performance.getEntriesByType(
    "navigation",
  ) as PerformanceNavigationTiming[];
  const loadedAnew = load?.type !== "navigate";
  // A page of ours that leads to the home page means the home page.
  let starting =
    !loadedAnew &&
    !location.search &&
    !location.hash &&
    !page.document.referrer.startsWith(location.origin);
  /** Where a reload found this window: it didn't move there. */
  let found = loadedAnew ? location.pathname : null;

  const home = () => {
    const base = page.ph?.routerBasename ?? page.ph?.basePath ?? "/";
    return base.endsWith("/") ? base : `${base}/`;
  };
  const isKeepable = (path: string) =>
    path.startsWith(home()) &&
    /^d\/[^/]+(\/[^/]+)?\/?$/.test(path.slice(home().length));
  const who = () => page.ph?.renown?.user?.address?.toLowerCase() ?? "";
  const driveOf = (id: string) =>
    page.ph?.drives?.find(({ header }) => header.id === id)?.header;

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
    const drive = page.ph.selectedDriveId;
    write(
      drive && isKeepable(path)
        ? { who: who(), drive, slug: driveOf(drive)?.slug, path }
        : null,
    );
  };

  /** Home again if the drive turns out to be closed to them, and not there next time. */
  const watch = ({ drive, path }: Kept) => {
    const until = Date.now() + WATCH_MS;
    const timer = setInterval(() => {
      if (
        Date.now() > until ||
        drivePathOf(location.pathname) !== drivePathOf(path)
      ) {
        clearInterval(timer);
        return;
      }
      const sync =
        page.ph?.reactorClientModule?.reactorModule?.syncModule?.syncManager;
      if (!page.ph?.navigation || !sync || !shutOut(sync, drive)) return;
      clearInterval(timer);
      write(null);
      page.ph.navigation.open(undefined, { replace: true });
    }, LOOK_MS);
  };

  // Connect lists the drives after the sign-in and before it makes the router.
  page.addEventListener("ph:drivesUpdated", () => {
    if (!starting || !page.ph?.drives || !page.ph.renown) return;
    starting = false;
    const isHome = [home(), home().slice(0, -1)].includes(location.pathname);
    const kept = read();
    if (page.ph.navigation || !isHome || !kept || kept.who !== who()) return;
    const drive = driveOf(kept.drive);
    // With another slug the address may lead nowhere.
    if (!drive || (drive.slug ?? null) !== (kept.slug ?? null)) {
      write(null);
      return;
    }
    page.history.replaceState(page.history.state, "", kept.path);
    watch(kept);
  });
  page.addEventListener("ph:selectedDriveIdUpdated", moved);
  page.addEventListener("ph:selectedNodeIdUpdated", moved);
  page.addEventListener("ph:renownUpdated", () => {
    let before = who();
    page.ph?.renown?.on?.("user", () => {
      if (who() === before) return;
      before = who();
      found = null;
      // The page that somebody leaves behind isn't the next one's.
      if (before) moved();
      else write(null);
    });
  });
}
