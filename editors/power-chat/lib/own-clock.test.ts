import { expect, it } from "vitest";
import { type Moment, tagOf, linkTo } from "./moments.js";
import { onClock, clockNote, pageOnClock, cardOnClock } from "./own-clock.js";

const berlin = "Europe/Berlin";
const lisbon = "Europe/Lisbon";
const york = "America/New_York";
const meeting: Moment = {
  at: Date.parse("2027-01-11T09:00Z"),
  show: "ALL",
  zone: berlin,
};
const now = Date.parse("2027-01-01T12:00Z");

it("shows only the parts asked for, on the reader's day", () => {
  expect(onClock(meeting, true, lisbon, now)).toEqual({
    words: "Mon 11 Jan, 09:00",
    title: "10:00 in Berlin",
  });
  expect(onClock(meeting, false, berlin, now).words).toMatch(
    /^Mon 11 Jan, 10:00\sAM$/,
  );
  const early = { ...meeting, at: Date.parse("2027-01-11T02:00Z") };
  expect(onClock(early, true, york, now).words).toBe("Sun 10 Jan, 21:00");
  expect(
    onClock({ ...early, show: "DAY" }, true, york, now - 86400000).words,
  ).toBe("Sun 10 Jan 2027");
  expect(onClock({ ...meeting, show: "TIME" }, true, lisbon, now).words).toBe(
    "09:00",
  );
  // "Monday 11 January, 03:00" is still Sunday there.
  expect(onClock({ ...early, show: "TIME" }, false, york, now).words).toMatch(
    /^Sun 10 Jan, 9:00\sPM$/,
  );
});
it("compares the two clocks at each instant, including the weeks between their changes", () => {
  expect(clockNote([meeting, meeting], lisbon)).toBe(
    "Times are on your clock. Berlin is 1 hour ahead.",
  );
  expect(clockNote([meeting], berlin)).toBe("");
  expect(clockNote([{ ...meeting, zone: null }], york)).toBe("");
  const spring = { ...meeting, at: Date.parse("2027-03-20T09:00Z") };
  expect(clockNote([spring], york)).toContain("5 hours ahead");
  expect(clockNote([meeting], york)).toContain("6 hours ahead");
  expect(clockNote([meeting, spring], york)).toBe("Times are on your clock.");
  expect(clockNote([meeting, { ...meeting, zone: york }], lisbon)).toContain(
    "New York is 5 hours behind.",
  );
  expect(
    clockNote(
      [meeting, { ...meeting, zone: york }, { ...meeting, zone: "Asia/Tokyo" }],
      lisbon,
    ),
  ).toBe("Times are on your clock.");
});
it("changes only our tags and puts a single note at the end of main", () => {
  const tag = tagOf(meeting);
  const old = `<time>10:00</time><script>let end="</main>", x='${tag}'</script>${linkTo(meeting)}`;
  const html = `<main>${old}${tag}${tag}</main>`;
  const page = pageOnClock(html, true, lisbon);
  expect(page).toContain(old);
  expect(page).toContain('title="10:00 in Berlin"');
  expect(page).toContain('tabindex="0"');
  expect(page).toContain("09:00</time>");
  expect(page.match(/Times are on your clock/g)).toHaveLength(1);
  expect(page).toMatch(/Berlin is 1 hour ahead\.[^]*<\/main>$/);
  expect(pageOnClock(html, false, berlin)).not.toContain("Times are");
  expect(pageOnClock(html, false, lisbon)).toMatch(/9:00\sAM<\/time>/);
  for (const bad of [
    "javascript:alert(1)",
    "&quot;><script>",
    "Unknown/Land",
  ]) {
    const invalid = tag.replace(berlin, bad);
    expect(pageOnClock(invalid, true, lisbon)).toBe(invalid);
  }
});
it("leaves exactly what the app proposes, with another day where needed", () => {
  const text = "Monday 2027-01-11 03:00 (Europe/Berlin)";
  expect(cardOnClock(text, true, berlin, now)).toBe(text);
  expect(cardOnClock(text, true, lisbon, now)).toBe(text + " · 02:00 for you");
  expect(cardOnClock(text, true, york, now)).toBe(
    text + " · Sun 10 Jan, 21:00 for you",
  );
  expect(cardOnClock("2027-01-11T00:00Z", true, york, now)).toBe(
    "2027-01-11T00:00Z",
  );
});

it("compares the clock in an ISO offset with the reader's clock", () => {
  const at = "2027-01-11T10:00:00+01:00";
  expect(cardOnClock(at, true, lisbon, now)).toBe(at + " · 09:00 for you");
  expect(cardOnClock(at, true, berlin, now)).toBe(at);
});

it("doesn't move a day that stands for no moment, in older messages", () => {
  const at = Date.parse("2027-01-30T00:00Z");
  for (const zone of [york, berlin])
    expect(onClock({ at, show: "DAY", zone: null }, true, zone, now)).toEqual({
      words: "Sat 30 Jan",
      title: "The same day everywhere",
    });
});
