import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type CallTile,
  cornerAfter,
  cornerAt,
  CORNERS,
  coveredBy,
  EVERYONE,
  FIRST_PAIR_VIEW,
  follow,
  type Layout,
  layoutAfter,
  LAYOUTS,
  pickAfter,
  NO_SPEAKERS,
  pageOf,
  pairOf,
  type PairView,
  placesOf,
  placesOfPair,
  planOf,
  showsWhole,
  type Size,
  smallPicture,
  tileCounts,
  tileGrid,
  watchSpeakers,
} from "./call-layout.js";

const WIDE: Size = { width: 1200, height: 700 };
const TALL: Size = { width: 336, height: 520 };
const COUNTS = [1, 2, 3, 5, 9, 12, 30];

/** p1 is oneself. */
const person = (at: number, more: Partial<CallTile> = {}): CallTile => ({
  id: `p${at}`,
  userId: `p${at}`,
  screen: false,
  video: true,
  mine: at === 1,
  ...more,
});
const people = (count: number, more?: Partial<CallTile>) =>
  Array.from({ length: count }, (_, at) => person(at + 1, more));
const screenOf = (at: number): CallTile =>
  person(at, { id: `p${at}/screen`, screen: true });

type Given = {
  layout?: Layout;
  tiles?: number;
  pick?: string | null;
  speaker?: string | null;
  size?: Size;
  page?: number;
};
/** The stage as an app draws it. */
const stage = (all: CallTile[], given: Given = {}) => {
  const { layout = "auto", tiles = 9 } = given;
  const { pick = null, speaker = null, size = WIDE, page = 0 } = given;
  const plan = planOf(all, { layout, tiles }, pick, speaker, size);
  const { places, ...pages } = placesOf(plan, all, page, size);
  return {
    ...pages,
    form: plan.form,
    places,
    large: places.find((p) => p.large)?.tile.id,
    ids: places.map((p) => p.tile.id),
  };
};
const areaOf = ({ width, height }: Size) => width * height;

describe("every layout, with any number of people", () => {
  const cases = LAYOUTS.flatMap(({ id }) =>
    COUNTS.flatMap((count) =>
      [WIDE, TALL].flatMap((size) =>
        [0, 1, 2].map((screens) => ({ layout: id, count, size, screens })),
      ),
    ),
  );
  it.each(cases)(
    "$layout: $count people, $screens screens, $size.width wide",
    ({ layout, count, size, screens }) => {
      const all = [
        ...Array.from({ length: screens }, (_, at) => screenOf(at + 2)),
        ...people(count),
      ];
      const { places, pages } = stage(all, { layout, size });
      expect(places.length).toBeGreaterThan(0);
      for (const { left, top, width, height } of places) {
        expect(width).toBeGreaterThan(0);
        expect(height).toBeGreaterThan(0);
        expect(left).toBeGreaterThanOrEqual(0);
        expect(top).toBeGreaterThanOrEqual(0);
        expect(left + width).toBeLessThanOrEqual(size.width);
        expect(top + height).toBeLessThanOrEqual(size.height);
      }
      // None covers another one.
      for (const [at, a] of places.entries())
        for (const b of places.slice(at + 1))
          expect(
            a.left + a.width <= b.left ||
              b.left + b.width <= a.left ||
              a.top + a.height <= b.top ||
              b.top + b.height <= a.top,
          ).toBe(true);
      // All pages together have everyone once, but for Spotlight.
      const seen = Array.from({ length: pages }, (_, page) =>
        stage(all, { layout, size, page }).places.filter((p) => !p.large),
      ).flat();
      const large = places.filter((p) => p.large);
      expect(large.length).toBeLessThanOrEqual(1);
      if (layout === "spotlight" && all.length > 1)
        expect([large.length, seen.length]).toEqual([1, 0]);
      else expect(large.length + seen.length).toBe(all.length);
      if (layout === "tiled" || (layout === "auto" && screens === 0))
        expect(new Set(places.map(areaOf)).size).toBe(1);
    },
  );
});

describe("the grid", () => {
  it("gives the largest tiles that fit", () => {
    expect(tileGrid(2, 1200, 500).columns).toBe(2);
    expect(tileGrid(4, 1200, 700).columns).toBe(2);
    expect(tileGrid(9, 1200, 700).columns).toBe(3);
    expect(tileGrid(3, 1200, 200).columns).toBe(3);
  });

  it("puts two people above each other on a tall phone", () => {
    const [a, b] = stage(people(2), { size: TALL }).places;
    expect(a.left).toBe(b.left);
    expect(b.top).toBeGreaterThan(a.top + a.height);
    expect(a.width).toBe(TALL.width);
  });

  it("stands in the middle, its last row too", () => {
    const size = { width: 1200, height: 500 };
    const { places } = stage(people(5), { size });
    const [, , , fourth, fifth] = places;
    expect(fourth.left).toBe(WIDE.width - fifth.left - fifth.width);
  });

  it("makes someone who is alone no wider than is pleasant", () => {
    const size = { width: 2400, height: 1300 };
    for (const { id: layout } of LAYOUTS) {
      const [{ width, left }] = stage(people(1), { layout, size }).places;
      expect([width, left]).toEqual([960, 720]);
    }
  });

  it("holds no more than was chosen, and has pages for the rest", () => {
    for (const tiles of tileCounts(false)) {
      const { places, pages } = stage(people(30), { tiles });
      expect(places).toHaveLength(tiles);
      expect(pages).toBe(Math.ceil(30 / tiles));
    }
    expect(stage(people(30), { page: 3 }).ids).toEqual(["p28", "p29", "p30"]);
  });
});

describe("the pages of a call", () => {
  const ids = (count: number) => people(count).map((p) => p.id);

  it("hold so many each, and the last one the rest", () => {
    expect(pageOf(ids(20), 0, 9)).toEqual({
      items: ids(9),
      page: 0,
      pages: 3,
    });
    expect(pageOf(ids(20), 2, 9).items).toEqual(["p19", "p20"]);
  });

  it("go back to the last one there is when people leave", () => {
    expect(pageOf(ids(9), 2, 9)).toEqual({ items: ids(9), page: 0, pages: 1 });
    expect(pageOf([], 1, 9)).toEqual({ items: [], page: 0, pages: 1 });
  });
});

describe("who is large", () => {
  it("is nobody in Auto and Tiled, until a screen is shared or one is picked", () => {
    expect(stage(people(5), { speaker: "p3" }).large).toBeUndefined();
    const all = [screenOf(2), ...people(5)];
    expect(stage(all).large).toBe("p2/screen");
    expect(stage(all).form).toBe("side");
    expect(stage(all, { layout: "tiled" }).large).toBeUndefined();
    expect(stage(all, { layout: "tiled", pick: "p4" }).large).toBe("p4");
  });

  it("is a shared screen, else who speaks, else someone with video", () => {
    const all = people(5).map((p) => ({ ...p, video: p.id === "p4" }));
    for (const layout of ["spotlight", "sidebar"] as const) {
      expect(stage(all, { layout }).large).toBe("p4");
      expect(stage(all, { layout, speaker: "p3" }).large).toBe("p3");
      expect(
        stage([screenOf(2), ...all], { layout, speaker: "p3" }).large,
      ).toBe("p2/screen");
    }
  });

  it("is the first of two screens, with the other one among the small", () => {
    const all = [screenOf(2), screenOf(3), ...people(3)];
    const { large, ids } = stage(all, { layout: "sidebar" });
    expect(large).toBe("p2/screen");
    expect(ids).toContain("p3/screen");
  });

  it("is never oneself while somebody else is there, nor one's own screen", () => {
    const mine = [screenOf(1), ...people(2, { video: false })];
    for (const layout of ["spotlight", "sidebar"] as const) {
      expect(stage(mine, { layout, speaker: "p1" }).large).toBe("p2");
      const called = [person(1), person(2, { video: false, waiting: true })];
      expect(stage(called, { layout }).large).toBe("p2");
    }
    expect(stage(mine).large).toBeUndefined();
  });

  it("is the pick before all else, until it is let go or leaves", () => {
    const all = [screenOf(2), ...people(5)];
    for (const { id: layout } of LAYOUTS) {
      expect(stage(all, { layout, pick: "p5" }).large).toBe("p5");
      const { large, places } = stage(all, { layout, pick: EVERYONE });
      expect([large, places.length]).toEqual([undefined, 6]);
      expect(stage(all, { layout, pick: "gone" }).ids).toEqual(
        stage(all, { layout }).ids,
      );
    }
    // Spotlight shows nobody beside it.
    expect(stage(all, { layout: "spotlight", pick: "p5" }).ids).toEqual(["p5"]);
  });
});

describe("the strip beside the large one", () => {
  it("stands at the side, and below on a tall or narrow window", () => {
    const all = people(3);
    const layout = "sidebar";
    expect(stage(all, { layout }).form).toBe("side");
    expect(stage(all, { layout, size: TALL }).form).toBe("below");
    const narrow = { width: 600, height: 400 };
    expect(stage(all, { layout, size: narrow }).form).toBe("below");
  });

  it("holds as many as there is room for", () => {
    const { places, pages } = stage(people(12), { layout: "sidebar" });
    expect(places).toHaveLength(6);
    expect(pages).toBe(3);
    // Three beside each other on a phone of 360.
    const phone = stage(people(12), { layout: "sidebar", size: TALL });
    expect(phone.places).toHaveLength(4);
  });

  it("isn't there without anybody in it", () => {
    const [only] = stage([screenOf(2)], { layout: "sidebar" }).places;
    expect(only).toMatchObject({ ...WIDE, large: true });
  });

  it("counts for the tiles at most in Auto", () => {
    const all = [screenOf(2), ...people(12)];
    expect(stage(all, { tiles: 4 }).places).toHaveLength(4);
  });
});

describe("people without video", () => {
  const all = people(4).map((p) => ({ ...p, video: p.id === "p3" }));

  it("have a tile like everybody else", () => {
    for (const layout of ["auto", "tiled", "sidebar"] as const)
      expect(stage(all, { layout }).ids).toHaveLength(4);
  });

  it("get the large place by speaking", () => {
    const given = { layout: "spotlight", speaker: "p2" } as const;
    expect(stage(all, given).large).toBe("p2");
  });
});

describe("the large place, by speaking", () => {
  const here = ["a", "b", "c"];
  const none: string[] = [];
  /** Who has it after each step: seconds, who speaks then, who is there. */
  const after = (...steps: Array<[number, string[], string[]?]>) => {
    let speakers = NO_SPEAKERS;
    return steps.map(([seconds, speaking, there = here]) => {
      const now = 100_000 + seconds * 1000;
      speakers = follow(speakers, new Set(speaking), there, now);
      return speakers.had.at(-1);
    });
  };

  it("takes a moment of speech", () => {
    expect(after([0, ["a"]], [1, ["a"]], [1.5, ["a"]])).toEqual([
      undefined,
      undefined,
      "a",
    ]);
    // A cough isn't enough, however often.
    expect(
      after([0, ["a"]], [1, none], [1.2, ["a"]], [2, ["a"]]).at(-1),
    ).toBeUndefined();
  });

  it("is kept for a few seconds, and by whoever spoke last", () => {
    const start: Array<[number, string[]]> = [
      [0, ["a"]],
      [2, ["a"]],
    ];
    expect(after(...start, [60, none]).at(-1)).toBe("a");
    expect(after(...start, [3, ["b"]], [5, ["b"]]).at(-1)).toBe("a");
    expect(after(...start, [3, ["b"]], [6, ["b"]]).at(-1)).toBe("b");
  });

  it("doesn't go back and forth between two who speak at once", () => {
    const both = ["a", "b"];
    expect(
      after(
        [0, ["a"]],
        [2, ["a"]],
        [3, both],
        [7, both],
        [12, both],
        [20, both],
      ),
    ).toEqual([undefined, "a", "a", "b", "b", "b"]);
  });

  it("falls to whoever had it before when its owner leaves", () => {
    const steps: Array<[number, string[], string[]?]> = [
      [0, ["a"]],
      [2, ["a"]],
      [3, ["b"]],
      [9, ["b"]],
    ];
    expect(after(...steps, [10, none, ["a", "c"]]).at(-1)).toBe("a");
    expect(after(...steps, [10, none, ["c"]]).at(-1)).toBeUndefined();
  });

  describe("as time goes by", () => {
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());

    it("is told without any more news from the call", () => {
      const told: Array<string | null> = [];
      const { look, stop } = watchSpeakers((id) => told.push(id));
      look(new Set(["a"]), here);
      vi.advanceTimersByTime(1600);
      expect(told.at(-1)).toBe("a");
      look(new Set(["b"]), here);
      vi.advanceTimersByTime(2000);
      expect(told.at(-1)).toBe("a");
      vi.advanceTimersByTime(2500);
      expect(told.at(-1)).toBe("b");
      expect(vi.getTimerCount()).toBe(0);
      look(new Set(["c"]), here);
      stop();
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});

it("goes around with the arrow keys", () => {
  expect(layoutAfter("auto", "ArrowRight")).toBe("tiled");
  expect(layoutAfter("sidebar", "ArrowDown")).toBe("auto");
  expect(layoutAfter("auto", "ArrowLeft")).toBe("sidebar");
  expect(layoutAfter("tiled", "ArrowUp")).toBe("auto");
  expect(layoutAfter("auto", "Tab")).toBeUndefined();
});

it("picks the tile that is pressed, and lets go of it first", () => {
  expect(pickAfter(null, { id: "p2", large: false })).toBe("p2");
  expect(pickAfter("p2", { id: "p2", large: true })).toBeNull();
  // Large by the layout, not by a pick.
  expect(pickAfter(null, { id: "p2", large: true })).toBe(EVERYONE);
  expect(pickAfter(EVERYONE, { id: "p2", large: false })).toBe("p2");
});

describe("two people who see each other", () => {
  it("are only two people with their cameras on, in Auto", () => {
    const pair = pairOf(people(2), "auto");
    expect(pair?.mine.id).toBe("p1");
    expect(pair?.theirs.id).toBe("p2");
    for (const layout of ["tiled", "spotlight", "sidebar"] as const)
      expect(pairOf(people(2), layout)).toBeNull();
    const [me, other] = people(2);
    for (const others of [
      [me],
      [...people(3)],
      [me, { ...other, video: false }],
      [{ ...me, video: false }, other],
      [me, { ...other, waiting: true }],
      [screenOf(2), me, other],
      // The same person twice, or a call one only looks at.
      [other, person(3)],
    ])
      expect(pairOf(others, "auto")).toBeNull();
  });

  const places = (
    view: Partial<PairView>,
    size = WIDE,
    covered?: { top: number; bottom: number },
  ) => placesOfPair(people(2), { ...FIRST_PAIR_VIEW, ...view }, size, covered);

  it("show the other one on all of the stage, and oneself small over them", () => {
    for (const size of [WIDE, TALL]) {
      const [mine, theirs] = places({}, size);
      expect(theirs).toMatchObject({ large: true, left: 0, top: 0, ...size });
      expect(mine.large).toBe(false);
      expect(mine.width * mine.height).toBeLessThan(
        (size.width * size.height) / 8,
      );
      expect(mine.left + mine.width).toBe(size.width - 12);
      expect(mine.top + mine.height).toBe(size.height - 12);
    }
  });

  it("have an upright small picture on a phone, and a wide one on a computer", () => {
    const phone = smallPicture(TALL);
    expect(phone.height).toBeGreaterThan(phone.width);
    const computer = smallPicture(WIDE);
    expect(computer.width).toBeGreaterThan(computer.height);
  });

  it("change places, and stay in their order so that no picture goes black", () => {
    const [mine, theirs] = places({ swapped: true });
    expect([mine.tile.id, theirs.tile.id]).toEqual(["p1", "p2"]);
    expect(mine).toMatchObject({ large: true, ...WIDE });
    expect(theirs.large).toBe(false);
  });

  it("stand side by side, or one above the other on a phone, the other first", () => {
    const [mine, theirs] = places({ halves: true });
    expect(theirs).toMatchObject({ left: 0, width: 598, height: 700 });
    expect(mine).toMatchObject({ left: 602, width: 598, height: 700 });
    const [below, above] = places({ halves: true }, TALL);
    expect(above).toMatchObject({ top: 0, width: 336, height: 258 });
    expect(below).toMatchObject({ top: 262, width: 336, height: 258 });
    expect(places({ halves: true, swapped: true })[0].left).toBe(0);
  });

  it("keep the small picture off what lies over the stage", () => {
    const covered = { top: 48, bottom: 100 };
    const topOf = (corner: PairView["corner"]) =>
      places({ corner }, WIDE, covered)[0].top;
    expect(topOf("top-left")).toBe(60);
    expect(topOf("bottom-left")).toBe(700 - 175 - 100 - 12);
    const shows = { names: true, buttons: true };
    // In a wide window it stands beside the buttons, on a phone above them.
    const buttons = { width: 500, height: 100 };
    expect(coveredBy(buttons, shows, WIDE)).toEqual({ top: 48, bottom: 0 });
    expect(coveredBy({ ...buttons, width: 320 }, shows, TALL)).toEqual(covered);
    expect(coveredBy(buttons, { names: false, buttons: false }, TALL)).toEqual({
      top: 0,
      bottom: 0,
    });
  });

  it("let the small picture go to the corner it is nearest to", () => {
    for (const corner of CORNERS) {
      const [{ left, top, width, height }] = places({ corner });
      const middle = { x: left + width / 2, y: top + height / 2 };
      expect(cornerAt(middle, WIDE)).toBe(corner);
    }
    expect(cornerAfter("bottom-right", "ArrowUp")).toBe("top-right");
    expect(cornerAfter("top-right", "ArrowLeft")).toBe("top-left");
    expect(cornerAfter("top-left", "ArrowDown")).toBe("bottom-left");
    expect(cornerAfter("bottom-left", "ArrowRight")).toBe("bottom-right");
    expect(cornerAfter("bottom-left", "Enter")).toBeUndefined();
  });

  it("show all of an upright picture on a computer, and fill a phone", () => {
    const upright: Size = { width: 720, height: 1280 };
    const wide: Size = { width: 1280, height: 720 };
    expect(showsWhole(upright, WIDE, null)).toBe(true);
    expect(showsWhole(wide, WIDE, null)).toBe(false);
    expect(showsWhole({ width: 640, height: 480 }, WIDE, null)).toBe(false);
    expect(showsWhole(wide, TALL, null)).toBe(false);
    expect(showsWhole(upright, TALL, null)).toBe(false);
    // Before the first picture is in.
    expect(showsWhole(null, WIDE, null)).toBe(false);
    // What one chose counts.
    expect(showsWhole(upright, WIDE, false)).toBe(false);
    expect(showsWhole(wide, WIDE, true)).toBe(true);
  });
});
