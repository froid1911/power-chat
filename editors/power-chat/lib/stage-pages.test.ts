import { describe, expect, it } from "vitest";
import {
  NO_SEATS,
  pageOf,
  PAGE_SIZE,
  seat,
  type Seats,
} from "./stage-pages.js";

const people = (count: number) =>
  Array.from({ length: count }, (_, at) => `p${at + 1}`);
const first = (seats: Seats) => seats.order.slice(0, PAGE_SIZE);
const talks = (...ids: string[]) => new Set(ids);

describe("who is on the first page of a call", () => {
  it("is whoever came first, while nobody else speaks", () => {
    const seats = seat(NO_SEATS, people(12), talks(), "p1", PAGE_SIZE);
    expect(first(seats)).toEqual(people(9));
  });

  it("takes in who speaks, for the one silent longest, and moves nobody else", () => {
    let seats = seat(NO_SEATS, people(12), talks(), "p1", PAGE_SIZE);
    // All but p4 say something, one after the other.
    for (const id of people(9).filter((p) => p !== "p4")) {
      seats = seat(seats, people(12), talks(id), "p1", PAGE_SIZE);
    }
    seats = seat(seats, people(12), talks("p11"), "p1", PAGE_SIZE);
    expect(first(seats)).toEqual(
      people(9).map((p) => (p === "p4" ? "p11" : p)),
    );
    // Then p2 is the one silent longest; oneself, p1, stays.
    seats = seat(seats, people(12), talks("p12"), "p1", PAGE_SIZE);
    expect(first(seats)).toEqual([
      "p1",
      "p12",
      "p3",
      "p11",
      "p5",
      "p6",
      "p7",
      "p8",
      "p9",
    ]);
    // Silence changes nothing.
    expect(first(seat(seats, people(12), talks(), "p1", PAGE_SIZE))).toEqual(
      first(seats),
    );
  });

  it("keeps everyone who speaks, however many do", () => {
    const all = seat(NO_SEATS, people(12), talks(...people(9)), "x", PAGE_SIZE);
    const more = seat(all, people(12), talks(...people(12)), "x", PAGE_SIZE);
    expect(first(more)).toEqual(people(9));
  });

  it("has fewer places beside shared screens", () => {
    const seats = seat(NO_SEATS, people(12), talks("p9"), "p1", 8);
    expect(seats.order.slice(0, 8)).toContain("p9");
  });

  it("closes the gap of who leaves, and puts who comes last", () => {
    let seats = seat(NO_SEATS, people(3), talks("p2"), "p1", PAGE_SIZE);
    seats = seat(seats, ["p4", "p1", "p3"], talks(), "p1", PAGE_SIZE);
    expect(seats).toEqual({ order: ["p1", "p3", "p4"], heard: [] });
  });

  it("is the same object while nothing changes, so nothing is drawn anew", () => {
    const seats = seat(NO_SEATS, people(12), talks("p11"), "p1", PAGE_SIZE);
    expect(seat(seats, people(12), talks("p11"), "p1", PAGE_SIZE)).toBe(seats);
    expect(seat(seats, people(12), talks(), "p1", PAGE_SIZE)).toBe(seats);
  });
});

describe("the pages of a call", () => {
  it("hold nine each, and the last one the rest", () => {
    expect(pageOf(people(20), 0)).toEqual({
      items: people(9),
      page: 0,
      pages: 3,
    });
    expect(pageOf(people(20), 2).items).toEqual(["p19", "p20"]);
  });

  it("go back to the last one there is when people leave", () => {
    expect(pageOf(people(9), 2)).toEqual({
      items: people(9),
      page: 0,
      pages: 1,
    });
    expect(pageOf([], 1)).toEqual({ items: [], page: 0, pages: 1 });
  });
});
