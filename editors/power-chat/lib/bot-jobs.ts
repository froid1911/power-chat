/**
 * What bots do by themselves in the chat that is open: what stands, and what
 * they propose. Asked for once, and again whenever the server says that
 * something about it changed. How it is written is in here, too.
 */
import {
  type Day,
  DAYS,
  inWords,
  type JobWhen,
  placeOf,
  sameClock,
} from "../../../subgraphs/power-chat-api/bots/when.js";
import type { BotJob, ChatEvent } from "./api.js";
import { formatTime } from "./clock.js";

export type JobsNow = {
  /** The oldest first. Null until the server has said, or without any there. */
  jobs: readonly BotJob[] | null;
  /** Those that a card asked for and that stand no more; null for a gone one. */
  others: ReadonlyMap<string, BotJob | null>;
};

type Ask = {
  all: () => Promise<BotJob[]>;
  one: (id: string) => Promise<BotJob | null>;
};
/** Within how long everyone who sees a channel asks what stands now. */
const SPREAD_MS = 400;
const SERVER_SPREAD_MS = 1500;
const RETRY_MS = 15_000;

export class JobBook {
  private state: JobsNow = { jobs: null, others: new Map() };
  private readonly listeners = new Set<() => void>();
  private readonly asked = new Set<string>();
  private flying: Promise<void> | null = null;
  private again = false;
  private isClosed = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** After a question that failed. News may ask sooner. */
  private retry: ReturnType<typeof setTimeout> | undefined;
  /** For cards that couldn't be asked about. */
  private readonly retries = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly ask: Ask) {}

  readonly now = (): JobsNow => this.state;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  private set(next: Partial<JobsNow>): void {
    this.state = { ...this.state, ...next };
    for (const listener of [...this.listeners]) listener();
  }

  /** The job of a card; undefined until it is known. */
  find(id: string): BotJob | null | undefined {
    const { jobs, others } = this.state;
    return jobs?.find((job) => job.id === id) ?? others.get(id);
  }

  /** Asks what stands now. One at a time, and once more for what came since. */
  refresh(): Promise<void> {
    this.isClosed = false;
    clearTimeout(this.timer);
    clearTimeout(this.retry);
    if (this.flying) {
      this.again = true;
      return this.flying;
    }
    this.flying = this.load().finally(() => (this.flying = null));
    return this.flying;
  }

  private async load(): Promise<void> {
    try {
      let jobs: BotJob[];
      do {
        this.again = false;
        jobs = await this.ask.all();
      } while (this.again);
      this.take(jobs);
    } catch {
      // What is known stays.
      if (this.isClosed) return;
      if (this.again) return this.load();
      this.refreshLater();
    }
  }

  private refreshLater(): void {
    clearTimeout(this.retry);
    this.retry = setTimeout(() => {
      if (globalThis.document?.hidden) this.refreshLater();
      else void this.refresh();
    }, RETRY_MS);
  }

  private take(jobs: readonly BotJob[]): void {
    const now = this.state;
    if (JSON.stringify(jobs) === JSON.stringify(now.jobs)) return;
    const others = new Map(now.others);
    const ids = new Set(jobs.map(({ id }) => id));
    // A card of one that went asks what became of it.
    for (const { id } of now.jobs ?? []) if (!ids.has(id)) others.delete(id);
    for (const id of this.asked) if (!others.has(id)) this.asked.delete(id);
    this.set({ jobs, others });
  }

  /** For a card: finds out about one that doesn't stand here. */
  async look(id: string): Promise<void> {
    if (this.asked.has(id) || this.find(id) !== undefined) return;
    this.asked.add(id);
    try {
      const job = await this.ask.one(id);
      this.set({ others: new Map(this.state.others).set(id, job) });
    } catch {
      this.asked.delete(id);
      if (this.isClosed) return;
      clearTimeout(this.retries.get(id));
      this.retries.set(
        id,
        setTimeout(() => void this.look(id), RETRY_MS),
      );
    }
  }

  /** What the server answered to a change of it. */
  put(job: BotJob): void {
    const { jobs, others } = this.state;
    if (this.flying) this.again = true;
    if (job.state === "DONE") {
      this.set({
        jobs: jobs && jobs.filter(({ id }) => id !== job.id),
        others: new Map(others).set(job.id, job),
      });
    } else if (jobs?.some(({ id }) => id === job.id)) {
      this.set({ jobs: jobs.map((one) => (one.id === job.id ? job : one)) });
    } else this.set({ jobs: [...(jobs ?? []), job] });
  }

  drop(id: string): void {
    const { jobs, others } = this.state;
    if (this.flying) this.again = true;
    this.set({
      jobs: jobs && jobs.filter((job) => job.id !== id),
      others: new Map(others).set(id, null),
    });
  }

  hear({ kind }: Pick<ChatEvent, "kind">): void {
    const spread =
      kind === "BOT_JOB"
        ? SPREAD_MS
        : kind === "SERVER_UPDATED"
          ? SERVER_SPREAD_MS
          : null;
    if (spread === null) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.refresh(), Math.random() * spread);
  }

  close(): void {
    this.isClosed = true;
    clearTimeout(this.timer);
    clearTimeout(this.retry);
    for (const retry of this.retries.values()) clearTimeout(retry);
  }
}

/** Those that stand in a channel, not what is only proposed. */
export const standingIn = (
  jobs: readonly BotJob[] | null,
  channelId: string,
): BotJob[] =>
  (jobs ?? []).filter(
    (job) =>
      job.channelId === channelId &&
      (job.state === "ON" || job.state === "PAUSED"),
  );

// ── in words ──────────────────────────────────────────────────────────────

let zoneNow: string | null = null;

/**
 * Where this device is, as "Europe/Berlin". Asking takes a moment, and each
 * time in each message asks: the answer counts until what runs now is done.
 */
export function zoneHere(): string {
  if (zoneNow === null) {
    zoneNow = new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    queueMicrotask(() => {
      zoneNow = null;
    });
  }
  return zoneNow;
}

/** "16:00" as it is written here: 4:00 PM. */
const timeWritten = (time: string, is24h: boolean): string => {
  const [hour, minute] = time.split(":").map(Number);
  return formatTime(new Date(2026, 0, 1, hour, minute), is24h);
};

/** "Every Friday at 16:00", with the place for whoever is somewhere else. */
export function whenWritten(
  when: JobWhen,
  is24h: boolean,
  here = zoneHere(),
  now = Date.now(),
): string {
  const words = inWords(when, now, (time) => timeWritten(time, is24h));
  return sameClock(when.zone, here, now)
    ? words
    : `${words} in ${placeOf(when.zone)}`;
}

const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "long" });
const dayAndMonth = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
});
const startOf = (at: number) => new Date(at).setHours(0, 0, 0, 0);

/** "tomorrow at 16:00", on this device's clock. */
export function momentWritten(
  iso: string,
  is24h: boolean,
  now = Date.now(),
): string {
  const at = new Date(iso);
  const time = `at ${formatTime(at, is24h)}`;
  // The days may be 23 or 25 hours long.
  const days = Math.round((startOf(at.getTime()) - startOf(now)) / 86_400_000);
  if (days === 0) return `today ${time}`;
  if (days === 1) return `tomorrow ${time}`;
  if (days === -1) return `yesterday ${time}`;
  if (days > 1 && days < 7) return `${weekday.format(at)} ${time}`;
  const year =
    at.getFullYear() === new Date(now).getFullYear()
      ? ""
      : ` ${at.getFullYear()}`;
  return `${dayAndMonth.format(at)}${year} ${time}`;
}

export const jobsCount = (count: number) =>
  count === 1 ? "1 job" : `${count} jobs`;

/** How it went last time, where that is worth a word. */
export function lastWritten(
  {
    lastAt,
    lastResult,
    lastWhy,
  }: Pick<BotJob, "lastAt" | "lastResult" | "lastWhy">,
  is24h: boolean,
): string | null {
  if (!lastAt || !lastResult) return null;
  const at = momentWritten(lastAt, is24h);
  switch (lastResult) {
    case "ANSWERED":
      return `Wrote ${at}`;
    case "SILENT":
    case "REACTED":
      return `Looked ${at}, and there was nothing to tell`;
    case "STOPPED":
      return `Was stopped ${at}`;
    default:
      return `Didn't work ${at}. ${lastWhy ?? ""}`.trim();
  }
}

// ── the form ──────────────────────────────────────────────────────────────

export const SHORT_DAYS: Record<Day, string> = {
  MON: "Mon",
  TUE: "Tue",
  WED: "Wed",
  THU: "Thu",
  FRI: "Fri",
  SAT: "Sat",
  SUN: "Sun",
};

/** The day it is on this device, as a date field has it. */
export const dateHere = (at = new Date()): string =>
  [
    at.getFullYear(),
    String(at.getMonth() + 1).padStart(2, "0"),
    String(at.getDate()).padStart(2, "0"),
  ].join("-");

/** By the calendar: a day has 23 or 25 hours when the clocks change. */
const tomorrowHere = (): string => {
  const day = new Date();
  day.setDate(day.getDate() + 1);
  return dateHere(day);
};

/** What a form begins with. */
export const newWhen = (zone = zoneHere()): JobWhen => ({
  kind: "WEEKLY",
  date: null,
  days: ["MON"],
  dayOfMonth: null,
  time: "09:00",
  zone,
});

/** One day more or less, in the order of the week. */
export const withDay = (days: readonly Day[] | null, day: Day): Day[] =>
  DAYS.filter((one) => (one === day) !== (days ?? []).includes(one));

/** The same time in another way, with something chosen already. */
export function asKind(when: JobWhen, kind: JobWhen["kind"]): JobWhen {
  return {
    ...when,
    kind,
    days: kind === "WEEKLY" ? (when.days ?? ["MON"]) : null,
    dayOfMonth: kind === "MONTHLY" ? (when.dayOfMonth ?? 1) : null,
    date: kind === "ONCE" ? (when.date ?? tomorrowHere()) : null,
  };
}
