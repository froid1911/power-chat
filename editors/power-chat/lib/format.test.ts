import { afterEach, expect, it, vi } from "vitest";
import { isEmojiOnly, reactedWith, stamp } from "./format.js";

it("says who reacted, and counts whoever doesn't fit", () => {
  const people = Array.from({ length: 13 }, (_, i) => `P${i + 1}`);
  const said = (n: number) => reactedWith(people.slice(0, n), "🎅");
  expect(said(1)).toBe("P1 reacted with 🎅");
  expect(said(2)).toBe("P1 and P2 reacted with 🎅");
  expect(said(3)).toBe("P1, P2 and P3 reacted with 🎅");
  // Naming the last one is as short as counting them.
  expect(said(11)).toMatch(/, P10 and P11 reacted/);
  expect(said(13)).toMatch(/, P9, P10 and 3 more reacted/);
});

it("shows nothing but emoji big, and no numbers", () => {
  const england =
    "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}";
  for (const emoji of [
    ...["😀", "😀 😀", "🎉🎉🎉", "❤️", "👍🏽", "👨‍👩‍👧‍👦", "👩🏽‍🚒", "👨‍🦰", "🏳️‍🌈"],
    ...["🇩🇪", "🇩🇪🇫🇷", england, "1️⃣", "#️⃣", "1️⃣2️⃣", "©️"],
  ]) {
    expect(isEmojiOnly(emoji), emoji).toBe(true);
  }
  for (const text of [
    ...["1412", "999", "1", "0", "12 34", "#", "*", "#1", "2*3", "**", "©"],
    ...["😀 1", "1 😀", "ok 😀", "", " ", "\u200d", "\ufe0f"],
  ]) {
    expect(isEmojiOnly(text), text).toBe(false);
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("knows yesterday also when the clocks change", () => {
  vi.stubEnv("TZ", "Europe/Berlin");
  const at = (now: string, then: string) => {
    vi.useFakeTimers({ now: new Date(now) });
    return stamp(new Date(then).toISOString(), true);
  };
  // Sunday had 23 hours, and it is half past midnight.
  const monday = "2027-03-29T00:30:00+02:00";
  expect(at(monday, "2027-03-28T12:00:00+02:00")).toMatch(/^Yesterday at /);
  expect(at(monday, "2027-03-27T23:45:00+01:00")).not.toContain("Yesterday");
  // This one has 25, and it is half an hour before its end.
  const sunday = "2027-10-31T23:30:00+01:00";
  expect(at(sunday, "2027-10-30T12:00:00+02:00")).toMatch(/^Yesterday at /);
  expect(at(sunday, "2027-10-31T00:10:00+02:00")).toMatch(/^Today at /);
});
