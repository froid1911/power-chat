/**
 * What fingers do to a picture in the viewer. Two of them zoom it. One moves
 * it while it is zoomed in, and otherwise pulls it aside, for the next one,
 * or up or down, to close the viewer. The picture follows them, and comes to
 * rest once they let go. A mouse only moves it.
 */
import {
  deepest,
  type Place,
  type Point,
  type Scene,
  settled,
  WHOLE,
  zoomAt,
} from "./zoom.js";

/** Movement up to here is a finger's tremble, in pixels. */
const SLOP = 8;
/** Held longer, it is no tap: phones open a menu of their own then. */
const TAP_MS = 500;
/** A tap this soon after another, and this near, makes it a double tap. */
export const AGAIN_MS = 280;
const AGAIN_PX = 40;
/** Pulled past its end, a picture follows only a part of the way. */
const LOOSE = 0.35;
/** The speed a finger lets go with is that of its last moments. */
const LATELY_MS = 100;
/** Let go faster than this, a short pull is enough: pixels in a millisecond. */
const FLICK = 0.4;
/** And no longer than this, it was a tap that slipped. */
const SLIP_PX = 16;
/** How far down, or up, one pulls a picture to close the viewer. */
const CLOSE_PX = 110;
/** How long a picture runs on that was let go in motion. */
const RUN_MS = 180;

/** What the viewer hears of it. */
type Told = {
  /** Where the picture is now. With `glide`, it moves there by itself. */
  show(place: Place, glide: boolean): void;
  /** It was let go for the next picture, 1, or the one before, -1. */
  go(step: 1 | -1): void;
  close(): void;
  /** `again` right after another tap at the same place. */
  tap(at: Point, again: boolean): void;
};

type Spot = Point & { at: number };

/** Whether something pulled this far is let go for good, or springs back. */
function letGo(pulled: number, speed: number, far: number): boolean {
  if (Math.abs(speed) < FLICK) return Math.abs(pulled) > far;
  return Math.sign(speed) === Math.sign(pulled) && Math.abs(pulled) > SLIP_PX;
}

export function followFingers(scene: () => Scene, told: Told) {
  let fingers: Array<Point & { id: number }> = [];
  let doing: "touch" | "move" | "slide" | "drop" | "pinch" | null = null;
  /** Where the picture was when this began, and where it is now. */
  let from = WHOLE;
  let now = WHOLE;
  /** Where the finger was then, or the middle of two, and their distance. */
  let start: Point = WHOLE;
  let apart = 1;
  /** Whether it may be pulled aside, up or down. */
  let pulls = true;
  let trail: Spot[] = [];
  /** When the finger came down, while it may still be a tap. */
  let touched: number | null = null;
  let tapped: Spot = { x: 0, y: 0, at: -Infinity };

  const middle = (): Point => {
    const [a, b = a] = fingers;
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  const distance = () => {
    const [a, b] = fingers;
    return Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
  };
  const begin = (place: Place) => {
    from = place;
    now = place;
    start = middle();
  };
  const show = (place: Place, glide = false) => {
    now = place;
    told.show(place, glide);
  };
  const speed = (at: number): Point => {
    const last = trail.at(-1);
    const lately = trail.filter((spot) => at - spot.at <= LATELY_MS);
    if (!last || lately.length === 0) return { x: 0, y: 0 };
    // A busy phone tells of few moves: then it is that of the last one.
    const first = lately.length > 1 ? lately[0] : (trail.at(-2) ?? last);
    // A finger that rests before it lets go gets slower.
    const ms = Math.max(1, last.at - first.at, at - last.at);
    return { x: (last.x - first.x) / ms, y: (last.y - first.y) / ms };
  };

  /** Two fingers: they hold the picture, and it grows as they part. */
  const pinch = () => {
    const most = deepest(scene());
    const asked = (from.zoom * distance()) / apart;
    const end = Math.min(most, Math.max(1, asked));
    const zoomed = zoomAt(from, end + (asked - end) * LOOSE, start);
    const { x, y } = middle();
    show({
      ...zoomed,
      x: zoomed.x + x - start.x,
      y: zoomed.y + y - start.y,
    });
  };

  return {
    /**
     * A finger comes down, `at` this time, while the picture is at `place`.
     * `alone` when it is the first one; a mouse has none that `pulls`.
     */
    down(
      id: number,
      { x, y, at }: Spot,
      place: Place,
      alone: boolean,
      canPull = true,
    ) {
      // Any other is gone, even if the browser didn't say so.
      if (alone) fingers = [];
      if (fingers.length === 2) return;
      fingers.push({ id, x, y });
      if (fingers.length === 2) {
        doing = "pinch";
        touched = null;
        apart = distance();
        // What one finger has pulled away, two now hold.
        const { slide, drop } = place;
        const held = { x: place.x + slide, y: place.y + drop };
        begin({ ...place, ...held, slide: 0, drop: 0 });
        return;
      }
      begin(place);
      trail = [{ x, y, at }];
      touched = at;
      pulls = canPull;
      // On its way somewhere, it is caught.
      doing = place.slide ? "slide" : place.drop ? "drop" : "touch";
    },

    move(id: number, { x, y, at }: Spot) {
      const finger = fingers.find((f) => f.id === id);
      if (!finger || !doing) return;
      finger.x = x;
      finger.y = y;
      if (doing === "pinch") return pinch();
      trail = [...trail.slice(-20), { x, y, at }];
      const across = x - start.x;
      const along = y - start.y;
      if (doing === "touch") {
        if (Math.hypot(across, along) <= SLOP) return;
        touched = null;
        if (from.zoom > 1) doing = "move";
        else if (!pulls) doing = null;
        else doing = Math.abs(across) > Math.abs(along) ? "slide" : "drop";
        // It moves from here on, so that it doesn't jump.
        start = { x, y };
        return;
      }
      if (doing === "move") {
        const place = { ...from, x: from.x + across, y: from.y + along };
        const rest = settled(place, scene());
        show({
          ...place,
          x: rest.x + (place.x - rest.x) * LOOSE,
          y: rest.y + (place.y - rest.y) * LOOSE,
        });
      } else if (doing === "slide") {
        const slide = from.slide + across;
        const { before, after } = scene();
        const free = slide > 0 ? before : after;
        show({ ...from, slide: free ? slide : slide * LOOSE });
      } else show({ ...from, drop: from.drop + along });
    },

    up(id: number, at: number) {
      if (!fingers.some((f) => f.id === id)) return;
      const spot = middle();
      const { before, after, screen } = scene();
      const rest = settled(now, scene(), spot);
      const was = doing;
      fingers = fingers.filter((f) => f.id !== id);
      doing = null;
      if (was === "pinch") {
        show(rest, true);
        // The other finger may stay, and move what was zoomed.
        begin(rest);
        doing = "touch";
        pulls = false;
        trail = [];
        return;
      }
      const { x, y } = speed(at);
      if (was === "move") {
        const run = { ...now, x: now.x + x * RUN_MS, y: now.y + y * RUN_MS };
        show(settled(run, scene()), true);
      } else if (was === "slide" && letGo(now.slide, x, screen.width / 3)) {
        const step = now.slide < 0 ? 1 : -1;
        if (step === 1 ? after : before) told.go(step);
        else show(rest, true);
      } else if (was === "drop" && letGo(now.drop, y, CLOSE_PX)) {
        told.close();
      } else {
        show(rest, true);
        if (was !== "touch" || touched === null || at - touched > TAP_MS)
          return;
        const again =
          at - tapped.at <= AGAIN_MS &&
          Math.hypot(spot.x - tapped.x, spot.y - tapped.y) <= AGAIN_PX;
        tapped = { ...spot, at: again ? -Infinity : at };
        told.tap(spot, again);
      }
    },

    /** The browser took the fingers for something of its own. */
    cancel() {
      if (fingers.length === 0) return;
      fingers = [];
      doing = null;
      show(settled(now, scene()), true);
    },
  };
}
