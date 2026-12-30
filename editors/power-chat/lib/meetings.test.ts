import { afterEach, describe, expect, it, vi } from "vitest";
import { meetingLinkIn } from "./meeting-link.js";
import { type Meeting, whenOf, withMeeting } from "./meetings.js";

const PAGE = "https://sb.test/api/@froid1911/powerhouse-calendar/call";
const KEY = `${"A".repeat(16)}.${"b".repeat(24)}`;

describe("meetingLinkIn", () => {
  it("knows a guest link, with and without the meeting in its address", () => {
    const found = {
      origin: "https://sb.test",
      look: `${PAGE}/look`,
      key: KEY,
    };
    expect(meetingLinkIn(`${PAGE}#${KEY}`)).toEqual(found);
    expect(meetingLinkIn(`${PAGE}?m=${"A".repeat(16)}#${KEY}`)).toEqual(found);
  });

  it("takes nothing else for one", () => {
    for (const link of [
      PAGE,
      `${PAGE}#${KEY}x`,
      `${PAGE}/look#${KEY}`,
      `https://sb.test/?to=${PAGE}#${KEY}`,
      "https://sb.test/call",
      "not a link",
    ])
      expect(meetingLinkIn(link), link).toBeNull();
  });
});

const now = new Date(2027, 0, 1, 9);
const at = (day: number, hour: number, minute = 0) =>
  new Date(2027, 0, day, hour, minute).toISOString();
const meeting = (more: Partial<Meeting> = {}): Meeting => ({
  state: "EARLY",
  title: "Kick-off",
  startsAt: at(4, 16),
  endsAt: at(4, 17, 30),
  allDay: false,
  ...more,
});

describe("whenOf", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("says the day once where it ends on the same", () => {
    const said = whenOf(meeting(), true, now);
    expect(said).toMatch(/16:00 – 17:30$/);
    expect(said).not.toContain("2027");
  });

  it("says both days, and the year where it is another", () => {
    expect(whenOf(meeting({ endsAt: at(5, 1) }), true, now)).toMatch(
      /4.*16:00 – .*5.*01:00$/,
    );
    expect(whenOf(meeting(), true, new Date(2026, 11, 29))).toContain("2027");
  });

  it("takes days for days, wherever the reader is", () => {
    const days = { allDay: true, startsAt: "2027-01-04T00:00:00.000Z" };
    const one = { ...days, endsAt: "2027-01-05T00:00:00.000Z" };
    expect(whenOf(meeting(one), true, now)).toMatch(/4/);
    expect(whenOf(meeting(one), true, now)).not.toMatch(/–|:/);
    const two = { ...days, endsAt: "2027-01-06T00:00:00.000Z" };
    expect(whenOf(meeting(two), true, now)).toMatch(/4.* – .*5/);
  });

  it("knows the year of a whole day, also west of UTC", () => {
    vi.stubEnv("TZ", "America/New_York");
    const newYear = meeting({
      ...{ allDay: true, startsAt: "2027-01-01T00:00:00.000Z" },
      endsAt: "2027-01-02T00:00:00.000Z",
    });
    // The reader's own clock says that it begins in 2026.
    expect(new Date(newYear.startsAt!).getFullYear()).toBe(2026);
    const on = (now: string) => whenOf(newYear, true, new Date(now));
    expect(on("2027-01-04T15:00:00.000Z")).not.toContain("2027");
    expect(on("2026-12-30T15:00:00.000Z")).toContain("2027");
  });

  it("is nothing for a meeting without a time", () => {
    expect(whenOf(meeting({ startsAt: null }), true, now)).toBeNull();
  });
});

describe("withMeeting", () => {
  const preview = {
    ...{ link: `${PAGE}#${KEY}`, site: "sb.test", author: null, at: null },
    ...{ title: "Join the call", text: "Type your name", player: null },
    message: null,
    picture: { path: "/p", width: 1200, height: 630, large: true },
  };
  const shown = (more: Partial<Meeting>) =>
    withMeeting(preview, meeting(more), true, now);

  it("has the name, the time and no picture", () => {
    const { title, text, picture, site } = shown({
      repeats: { every: "WEEKLY" },
    });
    expect({ title, picture, site }).toEqual({
      ...{ title: "Kick-off", picture: null, site: "Calendar" },
    });
    expect(text).toMatch(/17:30, every week\nGuests need no account\.$/);
  });

  it("says when a meeting is over, and when a link has ended", () => {
    expect(shown({ state: "OVER" }).text).toMatch(/This meeting is over\.$/);
    expect(withMeeting(preview, { state: "GONE" }, true, now)).toMatchObject({
      title: "Join the call",
      text: "This link has ended.",
    });
  });
});
