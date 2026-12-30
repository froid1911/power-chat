/**
 * Starts the slower asking of `sync-pace.ts` on this page of Connect and
 * tells it what is open. Loaded after Connect is up, by `sync-pace-later.ts`.
 *
 * Which drives are "in use":
 * - the drive that is open, unless its app shows other people's changes from
 *   a stream of its own (Power Chat, Calendar) or says that it asks itself
 *   when there is news (Issueyard, `ASKS_ITSELF`);
 * - every drive while an app is open that shows documents of several drives
 *   as Connect holds them (Atelier, and Billing, whose private drafts may lie
 *   in a drive of the reader's own Switchboard): there nothing changes.
 * Never one whose documents stay on the Switchboard: only its list of files
 * comes this way, and `from-server.ts` hears of changes itself.
 *
 * An app that knows of news can ask for it at once:
 * `window.dispatchEvent(new CustomEvent("workos:sync-pull", { detail: { driveId } }))`.
 */
import { getPHStore, subscribeToPHValue } from "@powerhousedao/reactor-browser";
import { servedDrive } from "./served-drive.js";
import { createSyncPace, type PacedSync, type Scene } from "./sync-pace.js";
import { PULL_EVENT } from "./sync-pull.js";

/** Apps whose own stream brings what others changed: their open drive may be asked slowly too. */
const OWN_STREAM = new Set(["power-chat", "calendar"]);
/**
 * The drives whose app asks for news itself, with the event above: a `Set` of
 * drive ids that the app puts on the page and takes away when it closes.
 */
export const ASKS_ITSELF = Symbol.for("workos.sync-asks-itself");
/** Apps that read several drives through Connect: every drive stays as fast as Connect chose. */
const EVERY_DRIVE = new Set(["atelier-office", "billing"]);

const RUNNING = Symbol.for("workos.sync-pace");

type Store = NonNullable<ReturnType<typeof getPHStore>>;

const editorOf = (store: Store | undefined, driveId: string | undefined) =>
  store?.drives?.find(({ header }) => header.id === driveId)?.header.meta
    ?.preferredEditor ?? "";

const asksItself = (driveId: string) =>
  (globalThis as { [ASKS_ITSELF]?: Set<string> })[ASKS_ITSELF]?.has(driveId) ??
  false;

/** What is on the screen, as the pace needs it. */
export function sceneOf(store: Store | undefined, hidden: boolean): Scene {
  const open = store?.selectedDriveId;
  const editor = editorOf(store, open);
  return {
    hidden,
    inUse: (driveId) =>
      !servedDrive(driveId, store) &&
      (EVERY_DRIVE.has(editor) ||
        (driveId === open && !OWN_STREAM.has(editor) && !asksItself(driveId))),
  };
}

/** Starts it once per page, whichever package asks. Returns what stops it. */
export function runSyncPace(): () => void {
  const page = globalThis as { [RUNNING]?: () => void };
  if (page[RUNNING]) return page[RUNNING];
  const pace = createSyncPace({
    sync: () =>
      getPHStore()?.reactorClientModule?.reactorModule?.syncModule
        ?.syncManager as PacedSync | undefined,
    scene: () => sceneOf(getPHStore(), document.hidden),
  });
  let wasHidden = document.hidden;
  const look = () => {
    const asked = pace.apply();
    if (wasHidden && !document.hidden) pace.pull(undefined, asked);
    wasHidden = document.hidden;
  };
  const onPull = (event: Event) => {
    const driveId = (event as CustomEvent<{ driveId?: unknown }>).detail
      ?.driveId;
    // An app that asks may have opened or closed since the last look.
    const asked = pace.apply();
    pace.pull(typeof driveId === "string" ? driveId : undefined, asked);
  };
  const ends = [
    subscribeToPHValue("selectedDriveId", look),
    subscribeToPHValue("drives", look),
    subscribeToPHValue("reactorClientModule", look),
  ];
  document.addEventListener("visibilitychange", look);
  window.addEventListener("online", look);
  window.addEventListener(PULL_EVENT, onPull);
  look();
  const stop = () => {
    for (const end of ends) end();
    document.removeEventListener("visibilitychange", look);
    window.removeEventListener("online", look);
    window.removeEventListener(PULL_EVENT, onPull);
    pace.stop();
    delete page[RUNNING];
  };
  page[RUNNING] = stop;
  return stop;
}
