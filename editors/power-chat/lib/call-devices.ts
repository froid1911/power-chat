import type { CallOptions } from "./voice-options.js";

export type Device = Pick<MediaDeviceInfo, "deviceId" | "kind" | "label">;
export function available(
  devices: readonly Device[],
  kind: MediaDeviceKind,
  id: string,
) {
  return devices.some((d) => d.kind === kind && d.deviceId === id) ? id : "";
}

/**
 * Whether a chosen device is unplugged. Until the browser may tell the
 * devices apart, it lists none, or gives them no ids: then nobody knows.
 */
export function isAway(
  devices: readonly Device[],
  kind: MediaDeviceKind,
  id: string,
): boolean {
  const alike = devices.filter((d) => d.kind === kind);
  const known = (alike.length > 0 ? alike : devices).some((d) => d.deviceId);
  return !!id && known && !available(devices, kind, id);
}

export function audioCapture(o: CallOptions, phone: boolean, id: string) {
  return {
    echoCancellation: (phone && o.echo ? "all" : o.echo) as boolean,
    noiseSuppression: o.noise,
    autoGainControl: o.gain,
    ...(id && { deviceId: { exact: id } }),
  };
}
export function resolution(quality: CallOptions["quality"]) {
  const height = quality === "auto" ? 720 : Number(quality);
  return { width: Math.round((height * 8) / 9) * 2, height, frameRate: 30 };
}

export async function playOn(
  player: HTMLMediaElement,
  id: string,
  volume: number,
) {
  player.volume = volume;
  if (player.setSinkId && player.sinkId !== id) {
    try {
      await player.setSinkId(id);
    } catch {
      await player.setSinkId("");
    }
  }
}

export function talkKey(e: KeyboardEvent) {
  return (
    e.code === "Space" &&
    !e.repeat &&
    !e.defaultPrevented &&
    !e.isComposing &&
    !e.altKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.shiftKey &&
    !e
      .composedPath()
      .some(
        (el) =>
          el instanceof HTMLElement &&
          (el.isContentEditable ||
            el.matches(
              "input,textarea,select,button,a,summary,[role=button],[role=textbox],[role=slider],[role=tab],[role=switch]",
            )),
      )
  );
}
