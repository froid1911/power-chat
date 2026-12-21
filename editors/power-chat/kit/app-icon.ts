/**
 * Power Chat's drive icons. Connect draws a drive's tile from the drive's own
 * `icon` (an image URL), and an app can't declare one, so the Power Chat API
 * gives each chat drive the app icon, and the archive drive its own, when it
 * sets them up. The SVGs are `assets/brand/app-icon.svg` and
 * `assets/brand/archive-icon.svg`; a test keeps the copies here identical.
 */
const APP_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512" id="power-chat-app-icon">\n  <title>Power Chat</title>\n  <defs>\n    <linearGradient id="pc-tile" x1="0" y1="0" x2="1" y2="1">\n      <stop offset="0" stop-color="#5a4796"/>\n      <stop offset="1" stop-color="#231b3b"/>\n    </linearGradient>\n  </defs>\n  <rect width="512" height="512" rx="68" fill="url(#pc-tile)"/>\n  <g fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="22">\n    <path stroke="#ffffff" d="M160 132H352a48 48 0 0 1 48 48v112a48 48 0 0 1-48 48H228l-72 58 16-58h-12a48 48 0 0 1-48-48V180a48 48 0 0 1 48-48Z"/>\n    <path stroke="#ffb547" d="M282 176l-50 64h52l-50 64"/>\n  </g>\n</svg>';

const ARCHIVE_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512" id="power-chat-archive-icon">\n  <title>Power Chat Archive</title>\n  <defs>\n    <linearGradient id="pc-archive-tile" x1="0" y1="0" x2="1" y2="1">\n      <stop offset="0" stop-color="#4a4560"/>\n      <stop offset="1" stop-color="#1f1b2c"/>\n    </linearGradient>\n  </defs>\n  <rect width="512" height="512" rx="68" fill="url(#pc-archive-tile)"/>\n  <g fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="22">\n    <path stroke="#cfc8e0" d="M160 132H352a48 48 0 0 1 48 48v112a48 48 0 0 1-48 48H228l-72 58 16-58h-12a48 48 0 0 1-48-48V180a48 48 0 0 1 48-48Z"/>\n    <path stroke="#ffb547" d="M180 196h152M180 236h152M180 276h88"/>\n  </g>\n</svg>';

const svgUrl = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;

/** The app icon as a self-contained image URL, so it works on any host. */
export const APP_ICON_URL = svgUrl(APP_ICON_SVG);

/** The archive drive's icon: the same bubble, muted, holding sealed buckets. */
export const ARCHIVE_ICON_URL = svgUrl(ARCHIVE_ICON_SVG);

/**
 * The icon to give a drive: ours when it has none, or has an earlier version
 * of ours (every version carries the same id); nothing when it has an icon
 * someone chose.
 */
function iconToSet(
  current: string | null | undefined,
  url: string,
  id: string,
): string | null {
  if (!current?.trim()) return url;
  const mark = encodeURIComponent(`id="${id}"`);
  const ours =
    current.startsWith("data:image/svg+xml,") && current.includes(mark);
  return ours && current !== url ? url : null;
}

/** The icon to give a chat drive, or null to leave its icon as it is. */
export function driveIconToSet(
  current: string | null | undefined,
): string | null {
  return iconToSet(current, APP_ICON_URL, "power-chat-app-icon");
}

/** The icon to give the archive drive, or null to leave its icon as it is. */
export function archiveIconToSet(
  current: string | null | undefined,
): string | null {
  return iconToSet(current, ARCHIVE_ICON_URL, "power-chat-archive-icon");
}
