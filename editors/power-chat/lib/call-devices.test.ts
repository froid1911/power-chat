import { expect, it } from "vitest";
import { type Device, isAway } from "./call-devices.js";

const mic = (deviceId: string): Device => ({
  kind: "audioinput",
  deviceId,
  label: "",
});
const camera: Device = { kind: "videoinput", deviceId: "cam", label: "" };

it("calls a device away only where the browser tells the devices apart", () => {
  const usb = (devices: Device[]) => isAway(devices, "audioinput", "usb");
  expect(usb([mic("built-in")])).toBe(true);
  // The only one, unplugged.
  expect(usb([camera])).toBe(true);
  expect(usb([mic("built-in"), mic("usb")])).toBe(false);
  // Not listed yet, or without the permission.
  expect(usb([])).toBe(false);
  expect(usb([mic("")])).toBe(false);
  expect(usb([mic(""), camera])).toBe(false);
  expect(isAway([mic("built-in")], "audioinput", "")).toBe(false);
});
