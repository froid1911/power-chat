/**
 * Where the picture in the viewer is, and all that moves it: fingers, a mouse,
 * the wheel, a touchpad and keys. The place goes straight into the viewer's
 * style, so nothing is drawn anew while a finger is on it.
 */
import { AGAIN_MS, followFingers } from "./fingers.js";
import {
  closeUp,
  type Place,
  type Point,
  type Scene,
  settled,
  wheelZoom,
  WHOLE,
  zoomAt,
} from "./zoom.js";

/** How long a picture glides to its place, as in style.css. */
const GLIDE_MS = 260;
/** Between two pictures, while one makes room for the other, in pixels. */
export const GAP = 24;
/** By how much a button or a key zooms, and an arrow key moves, in pixels. */
export const STEP = 1.5;
const MOVE = 90;
/** How far from its edge a phone sees a swipe of its own, in pixels. */
const EDGE = 24;

/** The viewer as it was drawn last. */
export type Drawn = {
  scene: Scene;
  video: boolean;
  /** A turned picture is laid out as if it weren't, and scaled by this. */
  scale: number;
  /** To the next picture, 1, or the one before, -1. */
  onGo: (step: 1 | -1) => void;
  onClose: () => void;
  /** A finger tapped the picture. */
  onTap: () => void;
  onZoom: (zoom: number) => void;
};

/**
 * Runs the viewer `view`, whose `surface` holds the pictures. In there,
 * `[data-track]` moves them all, and `[data-shown]` is the one in the middle.
 */
export function runStage(
  view: HTMLElement,
  surface: HTMLElement,
  drawn: () => Drawn,
) {
  let place = WHOLE;
  /** Until when it is on its way there. */
  let glides = 0;
  /** How far beside the screen the next picture is when it takes over. */
  let beside = 0;
  let leaving = false;
  /** After a tap or a pull: what happens unless something else does before. */
  let later: ReturnType<typeof setTimeout> | undefined;

  const show = (next: Place, glide = false) => {
    place = next;
    glides = glide ? performance.now() + GLIDE_MS : 0;
    view.toggleAttribute("data-glide", glide);
    const { scene, onZoom } = drawn();
    const { zoom, x, y, slide, drop } = next;
    const fade = 1 - Math.abs(drop) / (scene.screen.height / 2);
    const values = {
      zoom: `${zoom}`,
      x: `${x}px`,
      y: `${y}px`,
      slide: `${slide}px`,
      drop: `${drop}px`,
      fade: `${Math.max(0, fade)}`,
    };
    for (const [name, value] of Object.entries(values))
      view.style.setProperty(`--pc-${name}`, value);
    onZoom(zoom);
  };
  /** Where it is at this moment, also on its way somewhere. */
  const seen = (): Place => {
    if (performance.now() > glides) return place;
    const [track, picture] = ["[data-track]", "[data-shown]"].map((part) => {
      const element = surface.querySelector(part);
      return (
        element && new DOMMatrixReadOnly(getComputedStyle(element).transform)
      );
    });
    if (!track || !picture) return place;
    const zoom = Math.hypot(picture.a, picture.b) / drawn().scale;
    return {
      zoom: Math.round(zoom * 1000) / 1000,
      x: picture.e,
      y: picture.f,
      slide: Math.round(track.e),
      drop: Math.round(track.f),
    };
  };
  const spotOf = ({
    clientX,
    clientY,
  }: Record<"clientX" | "clientY", number>) => {
    const { left, top, width, height } = view.getBoundingClientRect();
    // It may be drawn smaller than it is, see coverScreen.
    const by = view.clientWidth / width;
    return {
      x: (clientX - left - width / 2) * by,
      y: (clientY - top - height / 2) * by,
    };
  };

  const zoomTo = (
    zoom: number,
    at: Point = WHOLE,
    from = place,
    glide = true,
  ) => {
    if (!drawn().video)
      show(settled(zoomAt(from, zoom, at), drawn().scene, at), glide);
  };
  const zoomBy = (by: number) => zoomTo(place.zoom * by);
  const closer = (at: Point) =>
    zoomTo(place.zoom > 1 ? 1 : closeUp(drawn().scene), at);
  const move = (x: number, y: number) =>
    show(
      settled({ ...place, x: place.x + x, y: place.y + y }, drawn().scene),
      true,
    );
  const go = (step: 1 | -1) => {
    const { scene, onGo } = drawn();
    if (!(step === 1 ? scene.after : scene.before)) return;
    beside = seen().slide + step * (scene.screen.width + GAP);
    onGo(step);
  };

  /** Whether it is a mouse, and whether it came down on the picture. */
  let mouse = false;
  let onPicture = false;
  let clicked: (() => void) | undefined;
  const fingers = followFingers(() => drawn().scene, {
    // A video can be pulled aside or down, but two fingers don't zoom it.
    show: ({ slide, drop, ...at }, glide) =>
      show({ ...(drawn().video ? WHOLE : at), slide, drop }, glide),
    go,
    close() {
      // It leaves the way it was pulled, and the chat shows again.
      const { scene, onClose } = drawn();
      leaving = true;
      show(
        { ...place, drop: Math.sign(place.drop) * scene.screen.height },
        true,
      );
      later = setTimeout(onClose, GLIDE_MS * 0.6);
    },
    tap(at, again) {
      if (mouse) {
        // The click that follows would else hit what is under the viewer. And
        // the second one of a double click would undo the first.
        if (!onPicture) clicked = drawn().onClose;
        else if (!again) clicked = () => closer(at);
        return;
      }
      clearTimeout(later);
      if (again) closer(at);
      else later = setTimeout(drawn().onTap, AGAIN_MS);
    },
  });

  const gone = new AbortController();
  const { signal } = gone;
  // Only a listener that isn't passive can keep the browser out of it.
  const ours = { signal, passive: false };
  // Else it takes a flick for a page that still glides, and a tap on a button
  // right after it only for a halt. And a finger that rests brings up its menu.
  // At the edges, an iPhone's own swipe goes back.
  surface.addEventListener(
    "touchstart",
    (e) => {
      if (e.target instanceof HTMLVideoElement) return;
      const { x } = spotOf(e.touches[0]);
      const edge = drawn().scene.screen.width / 2 - EDGE;
      if (e.touches.length > 1 || Math.abs(x) < edge) e.preventDefault();
    },
    ours,
  );
  const timed = (e: PointerEvent) => ({ ...spotOf(e), at: e.timeStamp });
  surface.addEventListener(
    "pointerdown",
    (e) => {
      if (e.target instanceof HTMLVideoElement || e.button !== 0 || leaving)
        return;
      mouse = e.pointerType === "mouse";
      onPicture = !!(e.target as Element).closest("[data-shown]");
      clicked = undefined;
      surface.setPointerCapture(e.pointerId);
      // A finger halts it where it is. A mouse lets it get there, or the second
      // press of a double click would stop what the first one began.
      if (!mouse) show(seen());
      fingers.down(e.pointerId, timed(e), place, e.isPrimary, !mouse);
    },
    { signal },
  );
  surface.addEventListener(
    "pointermove",
    (e) => fingers.move(e.pointerId, timed(e)),
    { signal },
  );
  surface.addEventListener(
    "pointerup",
    (e) => fingers.up(e.pointerId, e.timeStamp),
    { signal },
  );
  surface.addEventListener("pointercancel", () => fingers.cancel(), { signal });
  surface.addEventListener(
    "click",
    (e) => {
      if (!(e.target instanceof HTMLVideoElement)) clicked?.();
    },
    { signal },
  );

  view.addEventListener(
    "wheel",
    (e) => {
      const { target, ctrlKey } = e;
      const over = (target as Element).closest(".pc-scroll, [role=dialog]");
      // A long text under a picture scrolls, and so does a question over it.
      if (!ctrlKey && over !== view) return;
      e.preventDefault();
      // A question waits for its answer: nothing moves behind it.
      if (leaving || view.querySelector("[role=dialog]")) return;
      const now = seen();
      zoomTo(now.zoom * wheelZoom(e), spotOf(e), now, false);
    },
    ours,
  );
  // Safari's own events. They come for fingers on a screen too, which are
  // followed already, and are all that a touchpad's pinch tells there.
  let started = 1;
  const pinch = (e: Event) => {
    e.preventDefault();
    if (matchMedia("(pointer: coarse)").matches) return;
    const { scale, clientX, clientY } = e as Event &
      Record<"scale" | "clientX" | "clientY", number>;
    if (e.type === "gesturestart") started = place.zoom;
    if (leaving || view.querySelector("[role=dialog]")) return;
    zoomTo(started * scale, spotOf({ clientX, clientY }), place, false);
  };
  view.addEventListener("gesturestart", pinch, ours);
  view.addEventListener("gesturechange", pinch, ours);

  const keys: Partial<Record<string, () => void>> = {
    Escape: () => drawn().onClose(),
    ArrowLeft: () => (place.zoom > 1 ? move(MOVE, 0) : go(-1)),
    ArrowRight: () => (place.zoom > 1 ? move(-MOVE, 0) : go(1)),
    ArrowUp: () => move(0, MOVE),
    ArrowDown: () => move(0, -MOVE),
    "+": () => zoomBy(STEP),
    "=": () => zoomBy(STEP),
    "-": () => zoomBy(1 / STEP),
    "0": () => zoomTo(1),
  };
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // A question over the picture has its own keys.
      const question = view.querySelector<HTMLElement>("[role=dialog]");
      if (e.key === "Tab") return stayIn(question ?? view, e);
      if (e.target instanceof HTMLVideoElement && e.key !== "Escape") return;
      const act = keys[e.key];
      if (question || !act) return;
      e.preventDefault();
      e.stopPropagation();
      act();
    },
    { signal, capture: true },
  );

  return {
    go,
    zoomBy,
    zoomTo: (zoom: number) => zoomTo(zoom),
    /** Another picture is drawn: it glides in from where it was. */
    arrive() {
      show({ ...WHOLE, slide: beside });
      if (!beside) return;
      beside = 0;
      // The browser has to see it there first.
      void view.offsetWidth;
      show(WHOLE, true);
    },
    /**
     * The screen changed, or the picture turned out to be larger. One that is
     * on its way goes on.
     */
    settle: () =>
      show(settled(place, drawn().scene), performance.now() < glides),
    end() {
      clearTimeout(later);
      gone.abort();
    },
  };
}

/** Tab goes round within a dialog, rather than on into the chat behind it. */
function stayIn(dialog: HTMLElement, e: KeyboardEvent): void {
  const stops = [
    ...dialog.querySelectorAll<HTMLElement>(
      "button:not(:disabled), a[href], video[controls]",
    ),
  ];
  const at = stops.indexOf(document.activeElement as HTMLElement);
  const last = e.shiftKey ? 0 : stops.length - 1;
  if (at !== -1 && at !== last) return;
  e.preventDefault();
  stops.at(e.shiftKey ? -1 : 0)?.focus();
}

/**
 * Whoever had zoomed into the page before sees only a part of it, and can't
 * zoom out in the viewer. So it covers just what they see, and is drawn as
 * much smaller as the page is larger.
 */
export function coverScreen(view: HTMLElement): () => void {
  const { visualViewport: seen } = window;
  if (!seen) return () => {};
  const cover = () => {
    const { scale, offsetTop, offsetLeft, width, height } = seen;
    const part = scale > 1.01;
    view.style.inset = part ? `${offsetTop}px auto auto ${offsetLeft}px` : "";
    view.style.width = part ? `${width * scale}px` : "";
    view.style.height = part ? `${height * scale}px` : "";
    view.style.transform = part ? `scale(${1 / scale})` : "";
  };
  cover();
  seen.addEventListener("resize", cover);
  seen.addEventListener("scroll", cover);
  return () => {
    seen.removeEventListener("resize", cover);
    seen.removeEventListener("scroll", cover);
  };
}
