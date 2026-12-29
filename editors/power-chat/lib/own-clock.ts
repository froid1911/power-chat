/** One instant, as it looks here and where it was planned. */
import {
  dateIn,
  placeOf,
} from "../../../subgraphs/power-chat-api/bots/when.js";
import { zoneHere } from "./bot-jobs.js";
import { formatTime } from "./clock.js";
import {
  aheadIn,
  HTML_PART,
  HTML_TAG,
  inWords,
  isPlainDay,
  type Moment,
  withMomentTags,
  withTimes,
} from "./moments.js";

function dayOf(at: number, here: string, now: number) {
  const year = dateIn(at, here).slice(0, 4);
  const day = inWords({ at, zone: here, show: "DAY" }).replace(",", "");
  return dateIn(now, here).startsWith(year) ? day.slice(0, -5) : day;
}

export function onClock(
  { at, zone, show }: Moment,
  is24h: boolean,
  here = zoneHere(),
  now = Date.now(),
) {
  // Messages from before still have such a day as a link.
  if (isPlainDay({ at, zone, show }))
    return { words: dayOf(at, "UTC", now), title: "The same day everywhere" };
  const time = (timeZone: string) =>
    formatTime(new Date(at), is24h, { timeZone });
  const there = zone ?? "UTC";
  const otherDay = dateIn(at, there) !== dateIn(at, here);
  // The day that is written beside an hour is the one where it was planned.
  const words =
    show === "DAY"
      ? dayOf(at, here, now)
      : show === "TIME" && !otherDay
        ? time(here)
        : `${dayOf(at, here, now)}, ${time(here)}`;
  const planned = zone
    ? `${time(there)} in ${placeOf(zone)}`
    : `${time(there)} UTC`;
  const title = otherDay ? `${dayOf(at, there, now)}, ${planned}` : planned;
  return { words, title };
}

const YOUR_CLOCK = "Times are on your clock.";
export function clockNote(moments: readonly Moment[], here = zoneHere()) {
  const places = new Map<string, number>();
  for (const { zone, at } of moments) {
    if (!zone) continue;
    const minutes = (aheadIn(zone, at) - aheadIn(here, at)) / 60_000;
    // Between changes of clocks there may be no single answer for a place.
    if (places.has(zone) && places.get(zone) !== minutes) return YOUR_CLOCK;
    places.set(zone, minutes);
  }
  const different = [...places].filter(([, n]) => n !== 0);
  if (!different.length) return "";
  if (different.length > 2) return YOUR_CLOCK;
  return [
    YOUR_CLOCK,
    ...different.map(([zone, n]) => {
      const hours = Math.floor(Math.abs(n) / 60);
      const minutes = Math.abs(n) % 60;
      const how = [
        hours && `${hours} hour${hours === 1 ? "" : "s"}`,
        minutes && `${minutes} minutes`,
      ]
        .filter(Boolean)
        .join(" ");
      return `${placeOf(zone)} is ${how} ${n > 0 ? "ahead" : "behind"}.`;
    }),
  ].join(" ");
}

const escaped = (text: string) =>
  text.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`);
const FOCUS = `<style>time[data-zone]:focus-visible::after{content:" (" attr(title) ")"}</style>`;

// A closing tag in a script or an attribute isn't the end of the page.
const PART = new RegExp(`${HTML_PART}|${HTML_TAG}`, "gi");
function endOf(page: string) {
  let body = page.length;
  for (const { 0: tag, index } of page.matchAll(PART)) {
    if (/^<\/main\s*>$/i.test(tag)) return index;
    if (/^<\/body\s*>$/i.test(tag)) body = index;
  }
  return body;
}

/** For either kind of frame. Keep the rest of the page byte for byte. */
export function pageOnClock(html: string, is24h: boolean, here?: string) {
  if (!html.includes('<time datetime="')) return html;
  const zone = here ?? zoneHere();
  const moments: Moment[] = [];
  const page = withMomentTags(html, (moment, tag) => {
    moments.push(moment);
    const { words, title } = onClock(moment, is24h, zone);
    const start = tag.slice(0, tag.indexOf(">"));
    return `${start} tabindex="0" title="${escaped(title)}" aria-label="${escaped(words + ", " + title)}">${escaped(words)}</time>`;
  });
  if (!moments.length) return html;
  const note = clockNote(moments, zone);
  const end = FOCUS + (note ? `<p><small>${escaped(note)}</small></p>` : "");
  const before = endOf(page);
  return page.slice(0, before) + end + page.slice(before);
}

/** A card keeps the words that somebody is asked to agree to. */
export function cardOnClock(
  text: string,
  is24h: boolean,
  reader?: string,
  now = Date.now(),
) {
  if (!text.includes(":")) return text;
  const here = reader ?? zoneHere();
  return withTimes(text, new Map(), ({ moments, isMark }, words) => {
    if (isMark) return null;
    const offset = /T[\d:.]+([+-])(\d\d):(\d\d)$/.exec(words);
    const ahead = offset
      ? (offset[1] === "-" ? -1 : 1) *
        (Number(offset[2]) * 60 + Number(offset[3])) *
        60000
      : null;
    if (
      moments.every(
        ({ at, zone }) => (ahead ?? aheadIn(zone, at)) === aheadIn(here, at),
      )
    )
      return null;
    const times = moments.map(({ at, zone }, i) => {
      const day = i
        ? dateIn(moments[0].at, here)
        : offset
          ? words.slice(0, 10)
          : dateIn(at, zone ?? "UTC");
      const time = formatTime(new Date(at), is24h, { timeZone: here });
      return dateIn(at, here) === day
        ? time
        : `${dayOf(at, here, now)}, ${time}`;
    });
    return `${words} · ${times.join("–")} for you`;
  });
}
