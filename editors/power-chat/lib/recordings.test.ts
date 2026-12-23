import { expect, it } from "vitest";
import type { MeetingLine } from "./api.js";
import type { Recording } from "./api.js";
import {
  asText,
  clock,
  turnsOf,
  vaultNote,
  vaultNotice,
} from "./recordings.js";

const line = (id: string, who: string, startMs: number): MeetingLine => ({
  id,
  speakerId: who.toLowerCase(),
  speakerName: who,
  startMs,
  endMs: startMs + 1000,
  text: `${id}.`,
});

it("shows times as people read them", () => {
  expect([0, 9999, 65_000, 3_725_000].map(clock)).toEqual([
    "0:00",
    "0:09",
    "1:05",
    "1:02:05",
  ]);
});

it("puts what one person says in a row under one name", () => {
  const lines = [
    line("a", "Ann", 0),
    line("b", "Ann", 5000),
    line("c", "Bob", 61_000),
    line("d", "Ann", 70_000),
  ];
  expect(turnsOf(lines).map((t) => t.lines.length)).toEqual([2, 1, 1]);
  expect(asText(lines)).toBe(
    "[0:00] Ann: a. b.\n\n[1:01] Bob: c.\n\n[1:10] Ann: d.",
  );
});

const meeting = (
  vault: NonNullable<Recording["vault"]>["state"] | null,
  more: Partial<Recording> = {},
) => ({
  state: "READY" as const,
  mine: true,
  ...more,
  vault: vault && {
    state: vault,
    driveId: "v",
    driveName: "Team",
    sourceId: null,
  },
});

it("says of a meeting where it is, or why not", () => {
  const note = (...args: Parameters<typeof meeting>) =>
    vaultNote(meeting(...args), false);
  expect(note(null)).toBeNull();
  expect(note("SENT")).toBe("In the vault Team.");
  expect(note("HAND", { state: "INCOMPLETE" })).toContain("part of the text");
  expect(note("HAND", { mine: false })).toContain("who started it");
  expect(note("HAND", { state: "RECORDING" })).toContain("only if someone");
  expect(vaultNote(meeting("HAND"), true)).toContain("this room is private");
  expect(note("NOT_TOLD")).toContain("weren't told");
});

it("tells people before they agree where their words may go", () => {
  expect(vaultNotice(meeting(null), null)).toBeNull();
  expect(vaultNotice(meeting("OFF"), null)).toBeNull();
  expect(vaultNotice(meeting("TOLD"), "a model")).toMatch(
    /summary by a model also goes to the knowledge vault Team.*stays there/,
  );
  expect(vaultNotice(meeting("HAND"), null)).toContain("may also be sent");
});
