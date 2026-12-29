/**
 * Whether the page is used with a finger: a phone or a tablet. Connect spares
 * the battery only there; on a computer it stays as Powerhouse made it.
 */
export const onPhone = (): boolean =>
  globalThis.matchMedia?.("(pointer: coarse)").matches ?? false;
