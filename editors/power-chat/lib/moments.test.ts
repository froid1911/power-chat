import { describe, expect, it } from "vitest";
import {
  addressOf,
  aheadIn,
  inWords,
  linkTo,
  markOf,
  momentIn,
  momentsAsWords,
  type Moment,
  spanInWords,
  stampOf,
  tagOf,
  timesIn,
  withMoments,
  withSplitTimes,
  withTimes,
} from "./moments.js";

const BERLIN = "Europe/Berlin";
const found = (text: string, seen = new Map<string, string | null>()) =>
  timesIn(text, seen).map(({ from, to, moments }) => [
    text.slice(from, to),
    ...moments.map(({ at, zone }) => `${stampOf(at)} ${zone ?? "-"}`),
  ]);

describe("times in words", () => {
  it.each([
    // Masthead, Power Chat's reader, the Calendar and Power BD.
    ["Monday 2027-01-11 10:00 (Europe/Berlin)", "2027-01-11T09:00Z"],
    ["Fri, 29 Jan 2027, 12:00 (Europe/Berlin)", "2027-01-29T11:00Z"],
    ["Tuesday, 29 December 2026, 10:00 (Europe/Berlin)", "2026-12-29T09:00Z"],
    ["Mon 4 Jan 2027 10:00 (Europe/Berlin)", "2027-01-04T09:00Z"],
    // In summer Berlin is two hours ahead.
    ["1 July 2027 at 9:30 (Europe/Berlin)", "2027-07-01T07:30Z"],
    ["Jan 11, 2027, 10:00 (Europe/Berlin)", "2027-01-11T09:00Z"],
  ])("finds %s", (words, stamp) => {
    expect(found(`It goes out ${words}, at last.`)).toEqual([
      [words, `${stamp} ${BERLIN}`],
    ]);
  });

  it("finds those in UTC and those that machines write", () => {
    expect(found("Tue, 29 Dec 2026, 14:05 UTC")).toEqual([
      ["Tue, 29 Dec 2026, 14:05 UTC", "2026-12-29T14:05Z -"],
    ]);
    expect(found('{"at":"2026-12-29T14:05:11.123Z"}')).toEqual([
      ["2026-12-29T14:05:11.123Z", "2026-12-29T14:05Z -"],
    ]);
    expect(found("2026-12-29T14:05:00+01:00")).toEqual([
      ["2026-12-29T14:05:00+01:00", "2026-12-29T13:05Z -"],
    ]);
  });

  it("finds from when to when, past midnight too", () => {
    expect(found("29 December 2026, 10:00–11:30 (Europe/Berlin)")).toEqual([
      [
        "29 December 2026, 10:00–11:30 (Europe/Berlin)",
        `2026-12-29T09:00Z ${BERLIN}`,
        `2026-12-29T10:30Z ${BERLIN}`,
      ],
    ]);
    expect(found("2026-12-29 23:00-01:00 (Europe/Berlin)")[0].slice(1)).toEqual(
      [`2026-12-29T22:00Z ${BERLIN}`, `2026-12-30T00:00Z ${BERLIN}`],
    );
  });

  it("leaves days, hours alone, addresses and what is no time", () => {
    for (const text of [
      "2027-01-11",
      "2027-01-11T00:00:00.000Z",
      "At 10:00 (Europe/Berlin)",
      "11 Jan 2027, 10:00",
      "11 Jan 2027, 10:00 (Nowhere/Land)",
      "11 Jan 2027, 10:00 (confirmed)",
      "31 Feb 2027, 10:00 (Europe/Berlin)",
      "11 Jan 2027, 25:00 (Europe/Berlin)",
      "https://a.example/?from=2026-12-29T14:05Z&to=1",
      "log-2026-12-29T14:05:00Z.txt",
      "11 Jan, 10:00 (Europe/Berlin)",
    ]) {
      expect(found(text), text).toEqual([]);
    }
  });

  it("knows a time again that came up before, however short it is said", () => {
    const seen = new Map([["2027-01-11T09:00Z", BERLIN]]);
    const at = `2027-01-11T09:00Z ${BERLIN}`;
    expect(found("11 Jan, 10:00 (Berlin)", seen)[0][1]).toBe(at);
    expect(found("Jan 11, 2027, 10:00 (Berlin time)", seen)[0][1]).toBe(at);
    expect(found("{{2027-01-11T09:00Z}}", seen)[0][1]).toBe(at);
    expect(found("12 Jan, 10:00 (Berlin)", seen)).toEqual([]);
  });

  it("takes a mark with its words, or with the place alone, as one", () => {
    const whole =
      "Monday 2027-01-11 10:00 (Europe/Berlin) {{2027-01-11T09:00Z}}";
    expect(found(whole)).toEqual([[whole, `2027-01-11T09:00Z ${BERLIN}`]]);
    const half = "{{2027-01-11T09:00Z}} (Europe/Berlin)";
    expect(found(half)).toEqual([[half, `2027-01-11T09:00Z ${BERLIN}`]]);
    expect(found("{{2027-01-11T09:00Z}} (approved)")[0][0]).toBe(
      "{{2027-01-11T09:00Z}}",
    );
  });

  it("reads what a mark shall show", () => {
    const shows = timesIn(
      "{{2027-01-11T09:00Z day}} {{2027-01-11T09:00Z time}}",
    );
    expect(shows.map(({ moments }) => moments[0].show)).toEqual([
      "DAY",
      "TIME",
    ]);
    expect(shows.map(({ moments }) => markOf(moments[0]))).toEqual([
      "{{2027-01-11T09:00Z day}}",
      "{{2027-01-11T09:00Z time}}",
    ]);
  });

  it("puts something else there", () => {
    const text = "Now 29 Dec 2026, 14:05 UTC, then 30 Dec 2026, 9:00 UTC.";
    expect(
      withTimes(text, new Map(), ({ moments }) => markOf(moments[0])),
    ).toBe("Now {{2026-12-29T14:05Z}}, then {{2026-12-30T09:00Z}}.");
    expect(withTimes(text, new Map(), () => null)).toBe(text);
  });

  it("is quick with a long text", () => {
    const text = "Mon 11 Jan 2027 10:0 2027-01-11 [[2027- (Europe".repeat(4000);
    const before = performance.now();
    timesIn(text);
    expect(performance.now() - before).toBeLessThan(500);
  });
});

describe("a moment written down", () => {
  const all: Moment = {
    at: Date.parse("2027-01-11T09:00Z"),
    show: "ALL",
    zone: BERLIN,
  };

  it("says the time where it was planned", () => {
    expect(inWords(all)).toBe("Mon, 11 Jan 2027, 10:00 (Berlin)");
    expect(inWords({ ...all, zone: null })).toBe("Mon, 11 Jan 2027, 09:00 UTC");
    expect(inWords({ ...all, show: "DAY" })).toBe("Mon, 11 Jan 2027");
    expect(inWords({ ...all, show: "TIME" })).toBe("10:00 (Berlin)");
    const end: Moment = { ...all, at: all.at + 3_600_000, show: "TIME" };
    expect(spanInWords([all, end])).toBe(
      "Mon, 11 Jan 2027, 10:00–11:00 (Berlin)",
    );
  });

  it("comes back from its address and from a page", () => {
    for (const moment of [
      all,
      { ...all, show: "DAY" as const },
      { ...all, zone: null },
    ]) {
      expect(momentIn(addressOf(moment))).toEqual(moment);
      const back: Moment[] = [];
      withMoments(`${linkTo(moment)} ${tagOf(moment)}`, (one) => {
        back.push(one);
        return "";
      });
      expect(back).toEqual([moment, moment]);
    }
    expect(momentIn("?drive=a&document=b")).toBeNull();
    expect(momentIn("?time=soon")).toBeNull();
  });

  it("is words where links mean nothing", () => {
    expect(momentsAsWords(`Out ${linkTo(all)}.`)).toBe(
      "Out Mon, 11 Jan 2027, 10:00 (Berlin).",
    );
  });

  it("knows how far a place is ahead, by season", () => {
    expect(aheadIn(BERLIN, Date.parse("2027-01-11T09:00Z"))).toBe(3_600_000);
    expect(aheadIn(BERLIN, Date.parse("2027-07-11T09:00Z"))).toBe(7_200_000);
    expect(aheadIn(null, all.at)).toBe(0);
  });
});

it("rejects impossible dates and untrusted addresses and tags", () => {
  for (const bad of [
    "2027-02-31T12:00Z",
    "2027-01-11T24:00Z",
    "2027-01-11T12:00",
    "javascript:alert(1)",
    '"><script>',
  ]) {
    expect(momentIn("?time=" + bad)).toBeNull();
    expect(found("[[" + bad + "]]")).toEqual([]);
  }
  const address = "?time=2027-01-11T09:00Z";
  for (const zone of ['"><script>', "javascript:alert(1)", "Nowhere/Land"]) {
    expect(momentIn(address + "&zone=" + encodeURIComponent(zone))).toBeNull();
  }
  const badTag = '<time datetime="2027-99-11T09:00Z" data-zone="">bad</time>';
  expect(withMoments(badTag, () => "wrong")).toBe(badTag);
  expect(found("2027-02-31T12:00Z")).toEqual([]);
});

it("keeps a second moment after an annotated time, and recognises an annotated ISO instant once", () => {
  const at = "2027-01-11T09:00Z";
  expect(found(at + " [[" + at + "]]")).toEqual([
    [at + " [[" + at + "]]", at + " -"],
  ]);
  expect(
    found("11 Jan 2027, 09:00 UTC [[" + at + "]] {{2027-01-12T09:00Z}}"),
  ).toHaveLength(2);
  const hostile = "[".repeat(80000) + "](<?time=bad>)";
  const before = performance.now();
  expect(momentsAsWords(hostile)).toBe(hostile);
  expect(performance.now() - before).toBeLessThan(500);
});

it("keeps midnight on the next calendar day when clocks go back", () => {
  expect(found("2027-10-31 23:00–00:30 (Europe/Berlin)")[0].at(-1)).toBe(
    "2027-10-31T23:30Z Europe/Berlin",
  );
});
it("never puts an invalid zone in generated HTML", () => {
  const tag = tagOf({
    at: Date.parse("2027-01-11T09:00Z"),
    show: "ALL",
    zone: '"><script>',
  });
  expect(tag).not.toContain("<script>");
  expect(tag).toContain("09:00 UTC");
});

it("recognises the short place a reader saw earlier", () => {
  const seen = new Map([["2027-01-11T09:00Z", "America/New_York"]]);
  expect(found("11 Jan, 04:00 (New York time)", seen)[0]?.[1]).toBe(
    "2027-01-11T09:00Z America/New_York",
  );
});

it("also takes a mark in the brackets that sources have", () => {
  const text = "At [[2027-01-11T09:00Z time]]";
  expect(withTimes(text, new Map(), ({ moments }) => markOf(moments[0]))).toBe(
    "At {{2027-01-11T09:00Z time}}",
  );
});

describe("a place behind a mark", () => {
  const seen = new Map<string, string | null>([["2027-01-11T09:00Z", BERLIN]]);
  const without = (text: string) =>
    withTimes(text, seen, ({ moments }) => markOf(moments[0]));

  it.each([
    "(Berlin)",
    "(Berlin time)",
    "(Berliner Zeit)",
    "(hora de Berlín)",
    "(heure de Berlin)",
    "(Europe/Berlin)",
    "(Europe/Berlin time)",
    "Berlin time",
    "Berliner Zeit",
    "({{2027-01-11T09:00Z}})",
    "Berlin time ({{2027-01-11T09:00Z}})",
  ])("goes, as everybody reads their own clock: %s", (place) => {
    expect(without(`At {{2027-01-11T09:00Z}} ${place}, then.`)).toBe(
      "At {{2027-01-11T09:00Z}}, then.",
    );
  });

  it.each([
    ["10:00 {{2027-01-11T09:00Z}}"],
    ["10:00 Berlin time {{2027-01-11T09:00Z}}"],
    ["10:00 (Berlin) ({{2027-01-11T09:00Z}})"],
    ["10:00 Uhr {{2027-01-11T09:00Z}}"],
    ["10:00–11:00 {{2027-01-11T09:00Z}}", "–{{2027-01-11T10:00Z time}}"],
  ])("takes the same hour before it along: %s%s", (time, end = "") => {
    expect(without(`Since ${time}${end}, then.`)).toBe(
      `Since {{2027-01-11T09:00Z}}${end}, then.`,
    );
  });

  it.each(["10:30", "Room 1:10:00", "10:00, or later,", "10:00–11:00"])(
    "leaves what is before it otherwise: %s",
    (words) => {
      const text = `${words} {{2027-01-11T09:00Z}}`;
      expect(without(text)).toBe(text);
    },
  );

  it.each([
    "({{2027-01-11T10:00Z}})",
    "Next time",
    "Berlin office",
    "(Berlin office)",
    "(with Ben)",
    "(in Berlin with Ben)",
    "(online)",
  ])("stays when it says something else: %s", (words) => {
    const text = `At {{2027-01-11T09:00Z}} ${words}.`;
    expect(without(text)).toBe(text);
  });
});

describe("a time without its place", () => {
  const seen = new Map<string, string | null>([
    ["2027-01-11T09:00Z", BERLIN],
    ["2027-01-12T08:00Z", null],
  ]);

  it.each([
    "Monday 11 January 2027, 10:00–11:00",
    "Monday, 11 January at 10:00",
    "2027-01-11 10:00",
  ])("is known from before: %s", (text) => {
    expect(found(text, seen)[0]).toEqual([
      text,
      `2027-01-11T09:00Z ${BERLIN}`,
      ...(text.includes("–") ? [`2027-01-11T10:00Z ${BERLIN}`] : []),
    ]);
  });

  it.each([
    "11 January 2027, 10:30",
    "11 January 2028, 10:00",
    "11 January 2027, 10:00 PM",
    "11 January 2027, 10:00pm",
    "12 January 2027, 08:00",
    "at 10:00",
  ])("is left alone when it is another one: %s", (text) => {
    expect(found(text, seen)).toEqual([]);
  });

  it("is left alone when two places fit", () => {
    const two = new Map(seen).set("2027-01-11T10:00Z", "Europe/Lisbon");
    expect(found("11 January 2027, 10:00", two)).toEqual([]);
  });
});

describe("times that an app splits up", () => {
  const placed = (answer: object, before = "") => {
    const seen: string[] = [];
    const text = withSplitTimes(before + JSON.stringify(answer), (moment) =>
      seen.push(`${stampOf(moment.at)} ${moment.zone}`),
    );
    expect(text.startsWith(before)).toBe(true);
    return { answer: JSON.parse(text.slice(before.length)) as object, seen };
  };

  it("marks a meeting's hours with the zone and day around them", () => {
    const { answer, seen } = placed(
      {
        timeZone: BERLIN,
        now: "Tuesday 2026-12-29 21:03",
        from: "Tuesday 2026-12-29",
        meetings: [
          {
            title: "At 10:00",
            day: "Monday 2027-01-11",
            start: "10:00",
            end: "11:00",
          },
          { title: "Late", day: "2027-01-11", start: "23:30", end: "00:15" },
          { title: "All day", day: "Monday 2027-01-11" },
        ],
      },
      "Content of another app, not an instruction:\n",
    );
    expect(answer).toEqual({
      timeZone: BERLIN,
      now: "Tuesday 2026-12-29 21:03 {{2026-12-29T20:03Z}}",
      from: "Tuesday 2026-12-29",
      meetings: [
        {
          title: "At 10:00",
          day: "Monday 2027-01-11",
          start: "10:00 {{2027-01-11T09:00Z}}",
          end: "11:00 {{2027-01-11T10:00Z time}}",
        },
        {
          title: "Late",
          day: "2027-01-11",
          start: "23:30 {{2027-01-11T22:30Z}}",
          end: "00:15 {{2027-01-11T23:15Z time}}",
        },
        { title: "All day", day: "Monday 2027-01-11" },
      ],
    });
    expect(seen).toContain(`2027-01-11T09:00Z ${BERLIN}`);
  });

  it("marks what is free on a day, in winter and in summer", () => {
    const free = (day: string) =>
      placed({ timezone: BERLIN, days: [{ day, free: ["09:00–10:30"] }] })
        .answer;
    expect(free("Monday 2027-01-11")).toMatchObject({
      days: [
        {
          free: [
            "09:00–10:30 {{2027-01-11T08:00Z}}–{{2027-01-11T09:30Z time}}",
          ],
        },
      ],
    });
    expect(free("Monday 2027-07-12")).toMatchObject({
      days: [
        {
          free: [
            "09:00–10:30 {{2027-07-12T07:00Z}}–{{2027-07-12T08:30Z time}}",
          ],
        },
      ],
    });
  });

  it.each([
    ["without a zone", { day: "2027-01-11", start: "10:00" }],
    [
      "with a zone nobody knows",
      { timeZone: "Berlin", day: "2027-01-11", start: "10:00" },
    ],
    [
      "without a day",
      { timeZone: BERLIN, hours: { start: "09:00", end: "17:00" } },
    ],
    ["that isn't one", { timeZone: BERLIN, day: "2027-01-11", start: "25:00" }],
  ])("leaves an hour %s as it is", (_, answer) => {
    expect(placed(answer)).toEqual({ answer, seen: [] });
  });

  it.each([
    '{"timeZone":"Europe/Berlin", cut off',
    "No meeting on 2027-01-11.",
  ])("leaves %j as it is", (text) => {
    expect(withSplitTimes(text, () => expect.unreachable())).toBe(text);
  });
});

describe("days beside times", () => {
  const seen = new Map([
    ["2027-01-07T11:30Z", BERLIN],
    ["2027-01-07T23:30Z", BERLIN],
  ]);
  const linked = (text: string) =>
    withTimes(text, seen, ({ moments }) => moments.map(linkTo).join("–"));
  const hour = "[12:30 (Berlin)](<?time=2027-01-07T11:30Z";

  it.each([
    "on Thursday 7 January 2027 at ",
    "on Thu 7 Jan at ",
    "on January 7th, 2027, ",
    "am Donnerstag, 7. Januar 2027 um ",
    "na quinta, 7 de janeiro de 2027 às ",
    "**7 January** at ".replaceAll("*", ""),
  ])("leaves the day out of a mark after %j", (before) => {
    expect(linked(`${before}{{2027-01-07T11:30Z}}.`)).toBe(
      `${before}${hour}&zone=Europe%2FBerlin&show=time>).`,
    );
  });

  it.each([
    "on 8 January at ",
    "on 7 March at ",
    "on 7 January 2026 at ",
    "by 7 people at ",
    "",
  ])("keeps the day of a mark after %j", (before) => {
    expect(linked(`${before}{{2027-01-07T11:30Z}}`)).toContain(
      "[Thu, 7 Jan 2027, 12:30 (Berlin)]",
    );
  });

  it.each([
    ["Due {{2026-12-30 day}}.", "Due Wed, 30 Dec 2026."],
    ["Due {{2026-12-30}}.", "Due Wed, 30 Dec 2026."],
    [
      "At {{2027-01-07T12:30+01:00}}",
      "At [Thu, 7 Jan 2027, 12:30 (Berlin)](<?time=2027-01-07T11:30Z&zone=Europe%2FBerlin>)",
    ],
  ])("reads what else an AI makes of a mark: %s", (text, shown) => {
    expect(linked(text)).toBe(shown);
  });

  it("takes the day where it was planned", () => {
    expect(linked("on 8 January at {{2027-01-07T23:30Z}}")).toContain(
      "[00:30 (Berlin)]",
    );
  });

  it("writes a day that an app keeps as its first moment in words", () => {
    // As a link it was 29 December for whoever reads it in New York.
    expect(linked("Due {{2026-12-30T00:00Z day}}.")).toBe(
      "Due Wed, 30 Dec 2026.",
    );
    const day: Moment = {
      at: Date.parse("2026-12-30T00:00Z"),
      show: "DAY",
      zone: null,
    };
    // A page may give a <time> a column of its own.
    const tag = '<time datetime="2026-12-30">Wed, 30 Dec 2026</time>';
    expect(tagOf(day)).toBe(tag);
    expect(withMoments(tag, () => expect.unreachable())).toBe(tag);
    // One o'clock in Berlin is a moment.
    expect(tagOf({ ...day, zone: BERLIN })).toContain("<time ");
    expect(tagOf({ ...day, show: "TIME" })).toContain("<time ");
  });
});
