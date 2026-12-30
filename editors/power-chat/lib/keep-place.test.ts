import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cardAnchor,
  inSight,
  restoreRow,
  followsEnd,
  showsEnd,
  watchSizes,
} from "./keep-place.js";

afterEach(() => vi.unstubAllGlobals());

it("hears of a list that grows, and of less room for it", () => {
  const observed = new Map<unknown, () => void>();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly heard: () => void) {}
      observe(element: unknown) {
        observed.set(element, this.heard);
      }
      disconnect() {
        observed.clear();
      }
    },
  );
  const [box, list] = [{}, {}] as Element[];
  const changed = vi.fn();
  const stop = watchSizes({ box, list }, changed);
  observed.get(list)?.();
  expect(changed).toHaveBeenCalledTimes(1);
  // Such as when a question comes above it: the newest message stays in sight.
  observed.get(box)?.();
  expect(changed).toHaveBeenCalledTimes(2);
  stop();
  expect(observed.size).toBe(0);
});

describe("following the newest message", () => {
  const before = { followed: true, top: 1000 };

  it("goes on when a preview grows below, before the browser tells", () => {
    expect(followsEnd({ fromEnd: 370, top: 1000 }, before)).toBe(true);
    expect(followsEnd({ fromEnd: 370, top: 1100 }, before)).toBe(true);
  });

  it("ends when someone scrolls up, and not by a little", () => {
    expect(followsEnd({ fromEnd: 40, top: 960 }, before)).toBe(true);
    expect(followsEnd({ fromEnd: 120, top: 880 }, before)).toBe(false);
  });

  it("begins at the end, and not on the way there", () => {
    const away = { followed: false, top: 1000 };
    expect(followsEnd({ fromEnd: 370, top: 1200 }, away)).toBe(false);
    expect(followsEnd({ fromEnd: 0, top: 1570 }, away)).toBe(true);
  });
});

it("sees the end of a list that fits, which nobody can scroll", () => {
  const box = { clientHeight: 600, scrollTop: 0 };
  expect(showsEnd({ ...box, scrollHeight: 600 })).toBe(true);
  // The next message is partly below, until someone goes there.
  expect(showsEnd({ ...box, scrollHeight: 640 })).toBe(false);
  expect(showsEnd({ ...box, scrollHeight: 640, scrollTop: 39.5 })).toBe(true);
});

it("anchors the row under the chevron while history grows above it", () => {
  const list = {
    scrollTop: 1000,
    getBoundingClientRect: () => ({ top: 70 }),
  } as unknown as HTMLElement;
  let above = 500;
  const row = {
    id: "msg-m",
    getBoundingClientRect: () => ({ top: above }),
  } as unknown as HTMLElement;
  const target = {
    closest: () => ({ closest: () => row, getAttribute: () => "false" }),
  } as unknown as Element;
  const place = cardAnchor(list, target)!;
  expect(place).toEqual({ id: "msg-m", offset: 430, card: true });
  restoreRow(list, row, place.offset);
  expect(list.scrollTop).toBe(1000);
  above += 200;
  restoreRow(list, row, place.offset);
  expect(list.scrollTop).toBe(1200);
  expect(
    cardAnchor(list, { closest: () => null } as unknown as Element),
  ).toBeNull();
});

it("brings a card that opens at the end into sight, line first", () => {
  const list = { clientHeight: 600 } as HTMLElement;
  const at = (height: number, offset: number) =>
    inSight(
      list,
      { getBoundingClientRect: () => ({ height }) } as unknown as HTMLElement,
      offset,
    );
  expect(at(300, 100)).toBe(100);
  expect(at(300, 550)).toBe(292);
  expect(at(900, 550)).toBe(8);
  expect(at(900, -40)).toBe(-40);
});

it("brings the start of a long message back when folding it", () => {
  const list = { getBoundingClientRect: () => ({ top: 70 }) } as HTMLElement;
  const row = { id: "msg-long", getBoundingClientRect: () => ({ top: -900 }) };
  const target = {
    closest: () => ({ closest: () => row, getAttribute: () => "true" }),
  } as unknown as Element;
  expect(cardAnchor(list, target)?.offset).toBe(0);
});
