/**
 * How times of day are written here: 14:30, or 2:30 PM.
 *
 * A page can't ask the operating system. The browser tells what its language
 * is used to, which is right for most people. But English (US) is what
 * browsers come with everywhere: with that one, the time zone says whether
 * the people around here use AM and PM. Whoever wants it otherwise chooses,
 * for this device.
 */
import { useSyncExternalStore } from "react";

export type ClockChoice = "auto" | "24h" | "12h";

type Device = { locale: string; hourCycle?: string; timeZone?: string };
type SmallStorage = Pick<Storage, "getItem" | "setItem">;

const KEY = "power-chat:clock";
const CHOICES: ClockChoice[] = ["auto", "24h", "12h"];

/** Time zones that name a place, outside the Americas, Australia and the Pacific. */
const OLD_WORLD = /^(Africa|Antarctica|Arctic|Asia|Atlantic|Europe|Indian)\//;
/** Those of them where English speakers use AM and PM. */
const SAYS_PM = new RegExp(
  `/(${[
    ["Accra", "Addis_Ababa", "Algiers", "Cairo", "Khartoum", "Tripoli"],
    ["Aden", "Amman", "Baghdad", "Bahrain", "Beirut", "Damascus", "Dubai"],
    ["Gaza", "Hebron", "Kuwait", "Muscat", "Nicosia", "Qatar", "Riyadh"],
    ["Brunei", "Calcutta", "Dhaka", "Hong_Kong", "Karachi", "Kolkata"],
    ["Kuala_Lumpur", "Kuching", "Macau", "Manila", "Phnom_Penh", "Seoul"],
    ["Singapore", "Taipei", "Thimphu", "Athens", "Bermuda", "Tunis"],
  ]
    .flat()
    .join("|")})$`,
);

/** Whether times are written as 14:30 on such a device. */
export function usually24h({ locale, hourCycle, timeZone }: Device): boolean {
  if (hourCycle === "h23" || hourCycle === "h24") return true;
  if (locale !== "en-US" && locale !== "en") return false;
  return (
    timeZone !== undefined &&
    OLD_WORLD.test(timeZone) &&
    !SAYS_PM.test(timeZone)
  );
}

function thisDevice(): Device {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
  }).resolvedOptions();
}

export function createClock(
  storage: SmallStorage,
  device: () => Device = thisDevice,
) {
  let choice: ClockChoice = "auto";
  try {
    const kept = storage.getItem(KEY) as ClockChoice;
    if (CHOICES.includes(kept)) choice = kept;
  } catch {
    // No storage: what the device is used to.
  }
  const usual = usually24h(device());
  const listeners = new Set<() => void>();
  return {
    /** What the device is used to, whatever is chosen. */
    usual,
    get: () => choice,
    is24h: () => (choice === "auto" ? usual : choice === "24h"),
    set: (next: ClockChoice): void => {
      choice = next;
      try {
        storage.setItem(KEY, next);
      } catch {
        // It holds until the page closes.
      }
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const clock = createClock({
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
});

/** Whether times are written as 14:30, now and when that changes. */
export function useClock24h(): boolean {
  return useSyncExternalStore(clock.subscribe, clock.is24h, clock.is24h);
}

export function useClockChoice(): ClockChoice {
  return useSyncExternalStore(clock.subscribe, clock.get);
}

const made = new Map<string, Intl.DateTimeFormat>();

/** Writes a date with a time of day the way it is written here. */
export function formatTime(
  at: Date,
  is24h: boolean,
  rest: Intl.DateTimeFormatOptions = {},
): string {
  const key = JSON.stringify([is24h, rest]);
  let format = made.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(undefined, {
      ...rest,
      hour: is24h ? "2-digit" : "numeric",
      minute: "2-digit",
      hourCycle: is24h ? "h23" : "h12",
    });
    made.set(key, format);
  }
  return format.format(at);
}
