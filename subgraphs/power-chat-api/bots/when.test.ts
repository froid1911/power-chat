import { describe, expect, it } from "vitest";
import {
  checkClock,
  checkedPlan,
  checkedWhen,
  clocksIn,
  dateIn,
  DAYS,
  firstOf,
  inWords,
  isZone,
  type JobWhen,
  latestUpTo,
  momentOf,
  nextAfter,
  placeOf,
  planIn,
  sameClock,
  timeIn,
} from "./when.js";

const at = (iso: string) => Date.parse(iso);
const iso = (ms: number | null) =>
  ms === null ? null : new Date(ms).toISOString().slice(0, 16);

const weekly = (
  days: JobWhen["days"],
  time: string,
  zone: string,
): JobWhen => ({
  kind: "WEEKLY",
  date: null,
  days,
  dayOfMonth: null,
  time,
  zone,
});
const daily = (time: string, zone: string) => weekly([...DAYS], time, zone);
const monthly = (dayOfMonth: number, time: string, zone: string): JobWhen => ({
  kind: "MONTHLY",
  date: null,
  days: null,
  dayOfMonth,
  time,
  zone,
});
const once = (date: string, time: string, zone: string): JobWhen => ({
  kind: "ONCE",
  date,
  days: null,
  dayOfMonth: null,
  time,
  zone,
});
/** The next times after a moment, as many as asked. */
const times = (when: JobWhen, after: string, count: number) => {
  const all: Array<string | null> = [];
  let from: number | null = at(after);
  for (let i = 0; i < count && from !== null; i++) {
    from = nextAfter(when, from);
    all.push(iso(from));
  }
  return all;
};

describe("a time on the clocks of a place", () => {
  it.each([
    ["2026-07-01", "16:00", "Europe/Berlin", "2026-07-01T14:00"],
    ["2026-12-31", "16:00", "Europe/Berlin", "2026-12-31T15:00"],
    ["2026-12-31", "16:00", "UTC", "2026-12-31T16:00"],
    // Half hours and quarters.
    ["2026-12-31", "09:00", "Asia/Kolkata", "2026-12-31T03:30"],
    ["2026-12-31", "09:00", "Asia/Kathmandu", "2026-12-31T03:15"],
    ["2026-12-31", "09:00", "Australia/Eucla", "2026-12-31T00:15"],
    ["2026-07-01", "09:00", "America/St_Johns", "2026-07-01T11:30"],
    // As far from UTC as it gets.
    ["2026-12-31", "01:00", "Pacific/Kiritimati", "2026-12-30T11:00"],
    ["2026-12-31", "23:00", "Pacific/Niue", "2027-01-01T10:00"],
    ["2026-12-31", "00:00", "Etc/GMT+12", "2026-12-31T12:00"],
  ])("%s %s in %s is %s", (date, time, zone, expected) => {
    const moment = momentOf(date, time, zone);
    expect(iso(moment)).toBe(expected);
    expect([dateIn(moment, zone), timeIn(moment, zone)]).toEqual([date, time]);
  });

  it.each([
    // The hour from 2 to 3 is left out: it runs as much later.
    ["2027-03-28", "02:30", "Europe/Berlin", "2027-03-28T01:30", "03:30"],
    ["2027-03-14", "02:00", "America/New_York", "2027-03-14T07:00", "03:00"],
    // By half an hour only.
    ["2026-10-04", "02:15", "Australia/Lord_Howe", "2026-10-03T15:45", "02:45"],
    // At midnight: that day has none.
    ["2027-03-14", "00:30", "America/Havana", "2027-03-14T05:30", "01:30"],
  ])("%s %s in %s, which doesn't exist", (date, time, zone, moment, shown) => {
    expect(iso(momentOf(date, time, zone))).toBe(moment);
    expect(timeIn(momentOf(date, time, zone), zone)).toBe(shown);
  });

  it.each([
    ["2026-10-25", "02:30", "Europe/Berlin", "2026-10-25T00:30"],
    ["2026-11-01", "01:30", "America/New_York", "2026-11-01T05:30"],
    ["2027-04-04", "01:45", "Australia/Lord_Howe", "2027-04-03T14:45"],
  ])("%s %s in %s comes twice, and the first counts", (...given) => {
    const [date, time, zone, expected] = given;
    expect(iso(momentOf(date, time, zone))).toBe(expected);
  });

  it("knows a day that a country skipped", () => {
    const moment = momentOf("2011-12-30", "10:00", "Pacific/Apia");
    expect(dateIn(moment, "Pacific/Apia")).toBe("2011-12-31");
  });

  it("agrees with the clocks in every zone, on every day of two years", () => {
    const zones = Intl.supportedValuesOf("timeZone");
    expect(zones.length).toBeGreaterThan(300);
    for (const [i, zone] of zones.entries()) {
      // Each zone on other days: all of them would take minutes.
      for (let day = i % 23; day < 730; day += 23) {
        const date = new Date(Date.UTC(2026, 0, 1 + day))
          .toISOString()
          .slice(0, 10);
        const moment = momentOf(date, "12:10", zone);
        expect([zone, dateIn(moment, zone), timeIn(moment, zone)]).toEqual([
          zone,
          date,
          "12:10",
        ]);
      }
    }
  });
});

describe("the next time", () => {
  it("stays on the wall clock when the clocks change", () => {
    const friday = weekly(["FRI"], "16:00", "Europe/Berlin");
    expect(times(friday, "2026-10-20T00:00Z", 3)).toEqual([
      "2026-10-23T14:00",
      "2026-10-30T15:00",
      "2026-11-06T15:00",
    ]);
    expect(times(friday, "2027-03-20T00:00Z", 2)).toEqual([
      "2027-03-26T15:00",
      "2027-04-02T14:00",
    ]);
  });

  it("is once a day, also on the days of a change", () => {
    expect(
      times(daily("02:30", "Europe/Berlin"), "2027-03-27T00:00Z", 4),
    ).toEqual([
      "2027-03-27T01:30",
      "2027-03-28T01:30",
      "2027-03-29T00:30",
      "2027-03-30T00:30",
    ]);
    // Not a second time an hour later.
    expect(
      times(daily("02:30", "Europe/Berlin"), "2026-10-24T12:00Z", 2),
    ).toEqual(["2026-10-25T00:30", "2026-10-26T01:30"]);
  });

  it("every day of a year, in many zones, is one day after the other", () => {
    for (const zone of [
      "Europe/Berlin",
      "America/New_York",
      "America/Havana",
      "Asia/Kolkata",
      "Australia/Lord_Howe",
      "Africa/Casablanca",
      "Africa/Cairo",
      "Pacific/Auckland",
      "Pacific/Kiritimati",
      "America/St_Johns",
      "Pacific/Chatham",
      "Asia/Beirut",
    ]) {
      for (const time of ["00:00", "00:30", "02:15", "23:45"]) {
        const when = daily(time, zone);
        let last = at("2026-01-01T00:00Z");
        const days = new Set<string>();
        for (let i = 0; i < 366; i++) {
          const next = nextAfter(when, last) ?? 0;
          const gap = (next - last) / 3_600_000;
          expect([zone, time, i, gap > 0 && gap <= 25.5]).toEqual([
            zone,
            time,
            i,
            true,
          ]);
          days.add(dateIn(next, zone));
          last = next;
        }
        expect(days.size).toBe(366);
      }
    }
  });

  it("is the day of the place, not of the server", () => {
    // Monday 08:00 in Auckland is still Sunday in UTC.
    const monday = weekly(["MON"], "08:00", "Pacific/Auckland");
    expect(times(monday, "2026-12-26T10:00Z", 1)).toEqual(["2026-12-27T19:00"]);
    const sunday = weekly(["SUN"], "22:00", "America/Los_Angeles");
    expect(times(sunday, "2026-12-26T10:00Z", 1)).toEqual(["2026-12-28T06:00"]);
  });

  it("is never the moment itself", () => {
    const when = weekly(["SAT"], "10:00", "UTC");
    expect(times(when, "2026-12-26T09:59:59Z", 1)).toEqual([
      "2026-12-26T10:00",
    ]);
    expect(times(when, "2026-12-26T10:00Z", 1)).toEqual(["2027-01-02T10:00"]);
  });

  it("is on the last day of each month, however long it is", () => {
    const last = monthly(31, "18:00", "Europe/Berlin");
    expect(times(last, "2028-01-15T00:00Z", 5)).toEqual([
      "2028-01-31T17:00",
      "2028-02-29T17:00",
      "2028-03-31T16:00",
      "2028-04-30T16:00",
      "2028-05-31T16:00",
    ]);
    expect(times(last, "2027-02-01T00:00Z", 1)).toEqual(["2027-02-28T17:00"]);
    const first = monthly(1, "00:15", "Asia/Tokyo");
    expect(times(first, "2026-12-26T00:00Z", 2)).toEqual([
      "2026-12-31T15:15",
      "2027-01-31T15:15",
    ]);
    expect(times(monthly(28, "09:00", "UTC"), "2026-12-28T09:00Z", 1)).toEqual([
      "2027-01-28T09:00",
    ]);
  });

  it("comes once for what is once", () => {
    const when = once("2026-12-31", "09:00", "Europe/Berlin");
    expect(times(when, "2026-12-26T00:00Z", 3)).toEqual([
      "2026-12-31T08:00",
      null,
    ]);
  });
});

describe("after an outage", () => {
  it("only the last time counts", () => {
    const when = daily("09:00", "UTC");
    const latest = (planned: string, now: string) =>
      iso(latestUpTo(when, at(planned), at(now)));
    expect(latest("2026-12-25T09:00Z", "2026-12-26T10:00Z")).toBe(
      "2026-12-26T09:00",
    );
    expect(latest("2026-12-25T09:00Z", "2026-12-26T08:00Z")).toBe(
      "2026-12-25T09:00",
    );
    // Years later, it doesn't count them all.
    expect(latest("2016-12-25T09:00Z", "2026-12-26T08:00Z")).toBe(
      "2026-12-25T09:00",
    );
    const single = once("2026-12-25", "09:00", "UTC");
    expect(
      iso(latestUpTo(single, at("2026-12-25T09:00Z"), at("2027-12-25T09:00Z"))),
    ).toBe("2026-12-25T09:00");
  });
});

describe("what somebody said", () => {
  const plan = (given: object, saidAt: string) =>
    checkedPlan({ kind: "ONCE", ...given }, saidAt, at(saidAt));

  it("takes tomorrow from where they are", () => {
    // Late in the evening in UTC: in Berlin it is the next day already.
    const saidAt = "2026-12-26T23:30:00.000Z";
    const tomorrow = plan({ inDays: 1, time: "9:00" }, saidAt);
    expect(planIn(tomorrow, "Europe/Berlin").date).toBe("2026-12-28");
    expect(planIn(tomorrow, "America/New_York").date).toBe("2026-12-27");
    expect(iso(firstOf(tomorrow, "Pacific/Auckland", at(saidAt)))).toBe(
      "2026-12-27T20:00",
    );
    // Whoever presses a day later still gets the day that was meant.
    const later = at("2026-12-28T06:00:00Z");
    expect(iso(firstOf(tomorrow, "Europe/Berlin", later))).toBe(
      "2026-12-28T08:00",
    );
    expect(firstOf(tomorrow, "America/New_York", later)).toBeNull();
    expect(
      firstOf(tomorrow, "Europe/Berlin", at("2026-12-28T08:00Z")),
    ).toBeNull();
  });

  it("takes minutes as they are, whatever the clocks do", () => {
    // In the hour that comes twice, the second time.
    const saidAt = "2026-10-25T01:10:20.000Z";
    const soon = plan({ inMinutes: 20 }, saidAt);
    expect(iso(firstOf(soon, "Europe/Berlin", at(saidAt)))).toBe(
      "2026-10-25T01:31",
    );
    expect(planIn(soon, "Europe/Berlin")).toMatchObject({
      date: "2026-10-25",
      time: "02:31",
    });
  });

  it("refuses what is over everywhere, and leaves the rest to the place", () => {
    const now = "2026-12-26T10:00:00.000Z";
    expect(() => plan({ date: "2026-12-25", time: "09:00" }, now)).toThrow(
      /over already/,
    );
    // Over in Berlin, but not in Honolulu.
    const today = plan({ inDays: 0, time: "10:30" }, now);
    expect(firstOf(today, "Europe/Berlin", at(now))).toBeNull();
    expect(iso(firstOf(today, "Pacific/Honolulu", at(now)))).toBe(
      "2026-12-26T20:30",
    );
  });

  it("refuses what makes no sense, in words that help", () => {
    const now = "2026-12-26T10:00:00.000Z";
    for (const [given, words] of [
      [{ time: "09:00" }, /inDays, date or inMinutes/],
      [{ inDays: 1, date: "2026-12-30", time: "09:00" }, /one of these/],
      [{ inDays: 1 }, /time of day/],
      [{ inDays: 1, time: "25:00" }, /time of day/],
      [{ inDays: -1, time: "09:00" }, /whole number/],
      [{ inMinutes: 0 }, /whole number/],
      [{ inMinutes: 1.5 }, /whole number/],
      [{ date: "2027-02-29", time: "09:00" }, /day that there is/],
      [{ date: "2028-06-01", time: "09:00" }, /more than a year/],
      [{ kind: "DAILY", time: "09:00" }, /ONCE, WEEKLY or MONTHLY/],
      [{ kind: "WEEKLY", time: "09:00" }, /day of the week/],
      [{ kind: "WEEKLY", days: ["MON", "XYZ"], time: "09:00" }, /of the week/],
      [{ kind: "MONTHLY", dayOfMonth: 30, time: "09:00" }, /1 to 28/],
      [{ kind: "MONTHLY", dayOfMonth: "x", time: "09:00" }, /1 to 28/],
      [null, /ONCE, WEEKLY or MONTHLY/],
    ] as const) {
      expect(() =>
        given ? plan(given, now) : checkedPlan({}, now, at(now)),
      ).toThrow(words);
    }
  });
});

describe("what somebody sets", () => {
  const now = at("2026-12-26T10:00:00Z");
  it("is brought into one form", () => {
    expect(
      checkedWhen(
        {
          kind: "WEEKLY",
          days: ["Friday", "mon", "FRI"],
          date: "2020-01-01",
          time: "9:05",
          zone: "Europe/Berlin",
        },
        now,
      ),
    ).toEqual({
      kind: "WEEKLY",
      date: null,
      days: ["MON", "FRI"],
      dayOfMonth: null,
      time: "09:05",
      zone: "Europe/Berlin",
    });
  });

  it("needs a place that there is", () => {
    for (const zone of ["", "Mars/Base", "+05:30", "Etc/Unknown", null, "x y"])
      expect(() =>
        checkedWhen(
          { kind: "WEEKLY", days: ["MON"], time: "09:00", zone },
          now,
        ),
      ).toThrow(/time zone/);
    expect(isZone("Asia/Kolkata")).toBe(true);
    expect(isZone("UTC")).toBe(true);
  });

  it("is in the future, there", () => {
    const given = { kind: "ONCE", date: "2026-12-26", time: "10:30" };
    expect(() => checkedWhen({ ...given, zone: "Europe/Berlin" }, now)).toThrow(
      /over already/,
    );
    expect(checkedWhen({ ...given, zone: "Europe/London" }, now).time).toBe(
      "10:30",
    );
  });
});

describe("in words", () => {
  const now = at("2026-12-26T23:30:00Z");
  it.each([
    [weekly(["FRI"], "16:00", "UTC"), "Every Friday at 16:00"],
    [
      weekly(["MON", "TUE", "WED", "THU", "FRI"], "09:00", "UTC"),
      "Every weekday at 09:00",
    ],
    [daily("09:00", "UTC"), "Every day at 09:00"],
    [
      weekly(["THU", "MON", "SAT"], "09:00", "UTC"),
      "Every Monday, Thursday and Saturday at 09:00",
    ],
    [monthly(31, "18:00", "UTC"), "On the last day of each month at 18:00"],
    [monthly(1, "18:00", "UTC"), "On the 1st of each month at 18:00"],
    [monthly(2, "18:00", "UTC"), "On the 2nd of each month at 18:00"],
    [monthly(11, "18:00", "UTC"), "On the 11th of each month at 18:00"],
    [monthly(23, "18:00", "UTC"), "On the 23rd of each month at 18:00"],
    [once("2026-12-27", "09:00", "UTC"), "Tomorrow at 09:00"],
    [once("2026-12-27", "09:00", "Europe/Berlin"), "Today at 09:00"],
    [once("2026-12-31", "09:00", "UTC"), "On Thursday, 31 December at 09:00"],
    [once("2027-01-01", "09:00", "UTC"), "On Friday, 1 January 2027 at 09:00"],
  ])("%#: %s", (when, words) => {
    expect(inWords(when, now)).toBe(words);
  });

  it("names a place only where its clocks differ", () => {
    expect(sameClock("Europe/Berlin", "Europe/Paris", now)).toBe(true);
    // The same in winter, not in summer.
    expect(sameClock("Africa/Lagos", "Europe/Berlin", now)).toBe(false);
    expect(sameClock("Etc/Unknown", "Europe/Berlin", now)).toBe(false);
    // Their clocks change two days apart.
    const later = at("2026-12-28T12:00:00Z");
    expect(sameClock("Asia/Jerusalem", "Europe/Athens", later)).toBe(false);
    expect(placeOf("America/Argentina/Buenos_Aires")).toBe("Buenos Aires");
    expect(placeOf("UTC")).toBe("UTC");
  });
});

describe("a time of day that somebody named", () => {
  it.each([
    ["today at 14:19", [["14:19"]]],
    ["at 4:30, please", [["04:30", "16:30"]]],
    ["every Friday at 4 pm or 12 a.m.", [["16:00"], ["00:00"]]],
    ["at 4:30pm", [["16:30"]]],
    ["jeden Freitag um 16 Uhr", [["16:00"]]],
    ["um 16.30 Uhr", [["16:30"]]],
    ["\u00e0 16h30", [["16:30"]]],
    ["on 31.12. in 2 hours, 120 minutes, at four, 1,400", []],
    ["version 1.8 on 12 January 2027", []],
    ["in 2h, in 1:30 h, in about 2h30, within 0:45", []],
    ["in 2 days at 9:15", [["09:15", "21:15"]]],
  ])("%s", (said, clocks) => {
    expect(clocksIn(said)).toEqual(clocks);
  });

  it("is the one that a job has, and nothing worked out from it", () => {
    const now = at("2026-12-26T13:18:00Z");
    const plan = (when: object) =>
      checkedPlan({ kind: "ONCE", ...when }, "2026-12-26T13:18:00Z", now);
    const today = ["today at 14:19"];
    const check = (when: object, said: string[]) => () =>
      checkClock(plan(when), said);
    // What an AI did that knew only the time in UTC, an hour behind.
    expect(check({ inMinutes: 62 }, today)).toThrow("not inMinutes");
    expect(check({ inDays: 0, time: "15:19" }, today)).toThrow("as they said");
    expect(check({ inDays: 0, time: "14:19" }, today)).not.toThrow();
    expect(check({ inMinutes: 120 }, ["in two hours"])).not.toThrow();
    expect(check({ inDays: 1, time: "16:00" }, ["at four"])).not.toThrow();
  });
});
