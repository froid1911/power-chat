/**
 * The installed app opens where one was. Connect's `start_url` is its home
 * page, so a window of the installed app keeps the address of the drive or
 * document it shows, and a start from the icon goes there before Connect makes
 * its router. Only the path is kept: a query may hold an invitation or a call.
 */
import { drivePathOf } from "./push.js";
import { mayRead, type RefusedSync, refusedAt } from "./unlock.js";

const KEY = "workos:last-page:";
/** Not "fullscreen": a browser's tab can be that too. */
const OWN_WINDOW =
  "(display-mode: standalone), (display-mode: minimal-ui), (display-mode: window-controls-overlay)";
/** By then Connect knows whether the drive is refused. */
const WATCH_MS = 60_000;
const LOOK_MS = 2_000;
/** The Switchboard says "Forbidden" too while it can't look a drive up. */
const LASTING = 3;

/** The place, and whose it is: a person's address, or "" for a guest. */
type Kept = { who: string; drive: string; path: string };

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
  /** Whether Connect lists that drive, and still finds it by this address. */
  const isThere = ({ drive, path }: Kept) => {
    const [, name = ""] = path.slice(home().length).split("/");
    const ref = decodeURIComponent(name);
    return page.ph?.drives?.some(
      ({ header: { id, slug } }) =>
        id === drive && (ref === slug || ref.endsWith(id)),
    );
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
    const drive = page.ph.selectedDriveId;
    write(drive && isKeepable(path) ? { who: who(), drive, path } : null);
  };

  /** Home again if the drive turns out to be closed to them, and not there next time. */
  const watch = ({ who: whose, drive, path }: Kept) => {
    const until = Date.now() + WATCH_MS;
    let asking = false;
    let refused = 0;
    const isOver = () =>
      Date.now() > until ||
      who() !== whose ||
      drivePathOf(location.pathname) !== drivePathOf(path);
    const look = async () => {
      const { navigation, reactorClientModule } = page.ph ?? {};
      const sync = reactorClientModule?.reactorModule?.syncModule?.syncManager;
      const url = sync && refusedAt(sync, drive);
      if (!navigation || !url) return;
      // Connect's own count tells nothing: a refusal may pass, and a sync that
      // is paused is refused only once.
      const may = await mayRead(url, drive, !whose);
      if (may) clearInterval(timer);
      if (may !== false || ++refused < LASTING || isOver()) return;
      clearInterval(timer);
      write(null);
      navigation.open(undefined, { replace: true });
    };
    const timer = setInterval(() => {
      if (isOver()) clearInterval(timer);
      else if (!asking) {
        asking = true;
        void look()
          .catch(() => {}) // No connection: asked again.
          .finally(() => (asking = false));
      }
    }, LOOK_MS);
  };

  // Connect lists the drives after the sign-in and before it makes the router.
  page.addEventListener("ph:drivesUpdated", () => {
    if (!starting || !page.ph?.drives || !page.ph.renown) return;
    starting = false;
    const isHome = [home(), home().slice(0, -1)].includes(location.pathname);
    const kept = read();
    if (page.ph.navigation || !isHome || !kept || kept.who !== who()) return;
    if (!isThere(kept)) {
      write(null);
      return;
    }
    // Above the home page, so that "back" leads there as ever.
    page.history.pushState(null, "", kept.path);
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
