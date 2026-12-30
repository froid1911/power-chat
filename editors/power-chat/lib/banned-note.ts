/**
 * Says that someone is banned where Connect only says that a drive isn't
 * there, or that they have no access to it. A ban closes the drive too, so
 * Power Chat's own page can't show; and on a new device Connect doesn't even
 * know the drive. Like the card of a call it is plain DOM with its own
 * styles, above whatever Connect shows.
 */
import { ambientRenownTokenProvider } from "@powerhousedao/reactor-browser";
import { ChatApi, graphqlBaseOf } from "./api.js";
import { BANNED_TEXT, BANNED_TITLE, isBanned } from "./bans.js";
import { drivePathOf } from "./push.js";
import { type RefusedSync, refusedAt } from "./unlock.js";
import { voice } from "./voice.js";

const LOOK_MS = 2_000;
const ASK_MS = 15_000;

type Deps = {
  now: () => number;
  /** The drive in the address that Connect can't open, by slug or id; null while all is well. */
  closedDrive: () => string | null;
  /** Whether a ban keeps the person looking out of its chat; null if that can't be told. */
  banned: (drive: string) => Promise<boolean | null>;
  show: (shown: boolean) => void;
  /**
   * Let in again: Connect finds the drive only after a reload. It is asked for
   * until it comes, as a call goes on first.
   */
  reload: () => void;
};

/** Looks after one page: call it again and again. */
export function createBannedNote(deps: Deps) {
  let about: string | null = null;
  let shown = false;
  let letIn = false;
  let askedAt = -Infinity;
  let asking = false;
  const set = (to: boolean) => {
    if (shown === to) return;
    shown = to;
    deps.show(to);
  };
  return async (): Promise<void> => {
    const drive = deps.closedDrive();
    if (drive !== about) {
      about = drive;
      askedAt = -Infinity;
      letIn = false;
      set(false);
    }
    if (drive === null || asking || deps.now() - askedAt < ASK_MS) return;
    asking = true;
    askedAt = deps.now();
    try {
      const banned = await deps.banned(drive);
      if (about !== drive || banned === null) return;
      letIn = !banned && (letIn || shown);
      if (letIn) deps.reload();
      set(banned);
    } finally {
      asking = false;
    }
  };
}

// ── this page ─────────────────────────────────────────────────────────────

/** The parts of Connect's page state that are read here. */
type Connect = {
  drives?: Array<{ header: { id: string; slug?: string | null } }>;
  defaultDrivesUrl?: string;
  switchboardUrl?: string;
  reactorClientModule?: {
    reactorModule?: { syncModule?: { syncManager?: RefusedSync } };
  };
};
const connect = () => (window as { ph?: Connect }).ph;

function closedDrive(): string | null {
  const slug = drivePathOf(location.pathname)?.split("/").at(-1);
  // While the app is there, it says so itself.
  if (!slug || document.querySelector(".pc-root")) return null;
  const ph = connect();
  // Connect is still starting.
  if (!ph?.drives) return null;
  const drive = ph.drives.find(
    ({ header }) => header.id === slug || header.slug === slug,
  );
  if (!drive) return decodeURIComponent(slug);
  const sync = ph.reactorClientModule?.reactorModule?.syncModule?.syncManager;
  return sync && refusedAt(sync, drive.header.id) ? drive.header.id : null;
}

async function askWhetherBanned(drive: string): Promise<boolean | null> {
  const token = await ambientRenownTokenProvider().catch(() => undefined);
  if (!token) return null;
  const { switchboardUrl, defaultDrivesUrl } = connect() ?? {};
  const api = new ChatApi(graphqlBaseOf(switchboardUrl, defaultDrivesUrl));
  try {
    await api.checkDoor(drive);
    return false;
  } catch (error) {
    return isBanned(error) ? true : null;
  }
}

const ID = "power-chat-banned";

function showNote(shown: boolean): void {
  document.getElementById(ID)?.remove();
  if (!shown) return;
  const note = document.createElement("div");
  note.id = ID;
  note.setAttribute("role", "alert");
  note.style.cssText =
    "position:fixed;z-index:2147483000;top:calc(16px + env(safe-area-inset-top));left:50%;transform:translateX(-50%);width:min(460px,calc(100vw - 24px));box-sizing:border-box;padding:16px 18px;border-radius:20px;background:#1d1829;color:#f3eefc;border:1px solid rgb(255 255 255 / .08);box-shadow:0 18px 60px rgb(0 0 0 / .45)";
  const title = document.createElement("div");
  title.style.cssText =
    "font:700 16px/1.35 system-ui,sans-serif;margin-bottom:6px";
  title.textContent = BANNED_TITLE;
  const text = document.createElement("div");
  text.style.cssText = "font:14px/1.5 system-ui,sans-serif;color:#cfc6e0";
  text.textContent = BANNED_TEXT;
  note.append(title, text);
  document.body.append(note);
}

let watching = false;
/** Once a page, from the module that Connect loads with the package. */
export function watchForBan(): void {
  // Switchboard loads the package as well.
  if (watching || typeof document === "undefined") return;
  watching = true;
  const look = createBannedNote({
    now: Date.now,
    closedDrive,
    banned: askWhetherBanned,
    show: showNote,
    reload: () => {
      if (voice.get().phase === "idle") location.reload();
    },
  });
  // Hidden, it asks nothing and forgets nothing: the ban may be lifted meanwhile.
  setInterval(() => {
    if (!document.hidden) void look();
  }, LOOK_MS);
}
