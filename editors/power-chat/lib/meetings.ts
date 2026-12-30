/**
 * What the Calendar says about the meeting behind a guest link, for its
 * preview. The reader's browser asks, as only that has the whole link, and it
 * asks each time the chat opens: a meeting may have been moved since.
 */
import type { LinkPreview } from "./api.js";
import { formatTime } from "./clock.js";

/** As the Calendar answers `call/look`. */
export type Meeting = {
  state: "OPEN" | "EARLY" | "OVER" | "LOCKED" | "GONE";
  title?: string;
  startsAt?: string | null;
  endsAt?: string | null;
  /** Then the two are days, as midnight UTC, and no moments. */
  allDay?: boolean;
  repeats?: { every: string };
};

const REPEATS: Record<string, string> = {
  DAILY: "every day",
  WEEKDAYS: "every weekday",
  WEEKLY: "every week",
  BIWEEKLY: "every two weeks",
  MONTHLY: "every month",
  YEARLY: "every year",
};

const dayOf = (date: Date, now: Date, timeZone?: "UTC") => {
  const year = timeZone ? date.getUTCFullYear() : date.getFullYear();
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(year === now.getFullYear() ? {} : { year: "numeric" }),
    timeZone,
  }).format(date);
};

/** When it is, in the reader's own time; null for a meeting without one. */
export function whenOf(
  { startsAt, endsAt, allDay }: Meeting,
  is24h: boolean,
  now = new Date(),
): string | null {
  if (!startsAt) return null;
  const start = new Date(startsAt);
  const end = endsAt ? new Date(endsAt) : null;
  if (allDay) {
    // Its end is the midnight after the last day.
    const last = end ? new Date(end.getTime() - 86_400_000) : start;
    const days = [start, last].map((date) => dayOf(date, now, "UTC"));
    return last > start ? days.join(" – ") : days[0];
  }
  const from = `${dayOf(start, now)}, ${formatTime(start, is24h)}`;
  if (!end) return from;
  const sameDay = start.toDateString() === end.toDateString();
  return `${from} – ${sameDay ? "" : `${dayOf(end, now)}, `}${formatTime(end, is24h)}`;
}

/** The preview with what the meeting is called and when it is. */
export function withMeeting(
  preview: LinkPreview,
  meeting: Meeting,
  is24h: boolean,
  now = new Date(),
): LinkPreview {
  const base = { ...preview, site: "Calendar", picture: null };
  if (meeting.state === "GONE")
    return { ...base, title: "Join the call", text: "This link has ended." };
  const when = whenOf(meeting, is24h, now);
  const repeats = REPEATS[meeting.repeats?.every ?? ""];
  const over = meeting.state === "OVER" && !meeting.repeats;
  const text = [
    when && repeats ? `${when}, ${repeats}` : when,
    over ? "This meeting is over." : "Guests need no account.",
  ];
  return {
    ...base,
    title: meeting.title || "Join the call",
    text: text.filter(Boolean).join("\n"),
  };
}
