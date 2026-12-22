import { expect, it } from "vitest";
import type { MeetingLine } from "./api.js";
import { asText, clock, turnsOf } from "./recordings.js";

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
