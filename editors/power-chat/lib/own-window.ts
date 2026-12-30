/** Not "fullscreen": a browser's tab can be that too. */
const OWN_WINDOW =
  "(display-mode: standalone), (display-mode: minimal-ui), (display-mode: window-controls-overlay)";

/** Whether the installed app shows this page, not a browser's tab. */
export function isOwnWindow(page: Window): boolean {
  const iPhone = page.navigator as { standalone?: boolean } | undefined;
  return !!(iPhone?.standalone || page.matchMedia?.(OWN_WINDOW).matches);
}
