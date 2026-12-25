/** Where a card goes that belongs to something on the page. */

type Box = { left: number; right: number; top: number; bottom: number };
type Size = { width: number; height: number };

/** Beside what it belongs to, or above it. */
export type Side = "beside" | "above";

/** Between the card and what it belongs to. */
const GAP = 12;
/** Between the card and the edge of the window. */
const EDGE = 8;

const inside = (at: number, length: number, room: number) =>
  Math.max(EDGE, Math.min(at, room - length - EDGE));

/** Over the middle of its anchor, or under it where there is no room above. */
export function placeTip(
  anchor: Box,
  tip: Size,
  room: Size,
): { left: number; top: number } {
  const above = anchor.top - EDGE - tip.height;
  return {
    left: inside(
      (anchor.left + anchor.right - tip.width) / 2,
      tip.width,
      room.width,
    ),
    top: above < EDGE ? anchor.bottom + EDGE : above,
  };
}

/** On the right of its anchor, or on the left where there is no room for it. */
export function placeCard(
  anchor: Box,
  side: Side,
  card: Size,
  room: Size,
): { left: number; top: number } {
  if (side === "above") {
    return {
      left: inside(anchor.left, card.width, room.width),
      top: inside(anchor.top - GAP - card.height, card.height, room.height),
    };
  }
  const right = anchor.right + GAP;
  const fits = right + card.width + EDGE <= room.width;
  return {
    left: inside(
      fits ? right : anchor.left - GAP - card.width,
      card.width,
      room.width,
    ),
    top: inside(anchor.top, card.height, room.height),
  };
}
