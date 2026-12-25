import { describe, expect, it, vi } from "vitest";
import { createClock, formatTime, usually24h } from "./clock.js";

const store = (kept?: string) => {
  const map = new Map(kept ? [["power-chat:clock", kept]] : []);
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
};
const us = (timeZone?: string) => ({
  locale: "en-US",
  hourCycle: "h12",
  timeZone,
});

describe("what a device is used to", () => {
  it("is what the browser says, where that is a 24-hour clock", () => {
    expect(
      usually24h({
        locale: "pt-PT",
        hourCycle: "h23",
        timeZone: "America/New_York",
      }),
    ).toBe(true);
  });

  it("goes by the time zone in a browser in plain English", () => {
    for (const zone of ["Europe/Lisbon", "Europe/Berlin", "Asia/Tokyo"])
      expect(usually24h(us(zone)), zone).toBe(true);
    for (const zone of [
      "America/New_York",
      "Australia/Sydney",
      "Pacific/Auckland",
      "Asia/Kolkata",
      "Asia/Singapore",
      "Africa/Cairo",
    ])
      expect(usually24h(us(zone)), zone).toBe(false);
  });

  it("is what the browser says when the time zone tells no place", () => {
    expect(usually24h(us("UTC"))).toBe(false);
    expect(usually24h(us("Etc/GMT+1"))).toBe(false);
    expect(usually24h(us(undefined))).toBe(false);
  });

  it("leaves AM and PM to a language that was chosen for it", () => {
    const korean = { hourCycle: "h12", timeZone: "Europe/Berlin" };
    expect(usually24h({ locale: "ko-KR", ...korean })).toBe(false);
    expect(usually24h({ locale: "en-AU", ...korean })).toBe(false);
  });
});

describe("the choice", () => {
  const lisbon = () => us("Europe/Lisbon");

  it("follows the device until someone chooses, and is kept", () => {
    const storage = store();
    const clock = createClock(storage, lisbon);
    expect([clock.get(), clock.is24h()]).toEqual(["auto", true]);
    const heard = vi.fn();
    const stop = clock.subscribe(heard);
    clock.set("12h");
    expect(clock.is24h()).toBe(false);
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    expect(createClock(storage, lisbon).get()).toBe("12h");
  });

  it("starts over from a value it doesn't know", () => {
    expect(createClock(store("sundial"), lisbon).get()).toBe("auto");
  });

  it("works where nothing can be stored", () => {
    const refuse = () => {
      throw new Error("denied");
    };
    const clock = createClock({ getItem: refuse, setItem: refuse }, lisbon);
    clock.set("12h");
    expect(clock.is24h()).toBe(false);
  });
});

describe("writing a time", () => {
  const at = (hour: number) => new Date(2026, 11, 24, hour, 5);

  it("pads the hour on a 24-hour clock only", () => {
    expect(formatTime(at(9), true)).toBe("09:05");
    expect(formatTime(at(0), true)).toBe("00:05");
    expect(formatTime(at(14), true)).toBe("14:05");
    expect(formatTime(at(14), false)).toMatch(/^2:05\sPM$/);
  });

  it("can say the day as well", () => {
    expect(formatTime(at(14), true, { weekday: "short" })).toMatch(
      /^Thu.*14:05$/,
    );
  });
});
