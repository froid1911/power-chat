/**
 * The picture viewer's arithmetic: how large a picture is shown, how far one
 * can zoom into it, and where it comes to rest. Points are in pixels, from
 * the middle of the screen.
 */
export type Size = { width: number; height: number };
export type Point = { x: number; y: number };

/** Where a picture is: how far its middle is from the screen's, and more. */
export type Place = Point & {
  /** 1 shows all of it. */
  zoom: number;
  /** How far a finger pulls it aside, for the next one, or down, to close. */
  slide: number;
  drop: number;
};

export const WHOLE: Place = { zoom: 1, x: 0, y: 0, slide: 0, drop: 0 };

/** What there is to see. */
export type Scene = {
  /** The picture's own size, turned the way it is shown. */
  picture: Size;
  /** Its size on the screen when all of it shows. */
  shown: Size;
  screen: Size;
  /** The part of the screen that no buttons cover. */
  room: Size;
  /** Whether there is a picture before this one, and one after it. */
  before: boolean;
  after: boolean;
};

const between = (value: number, least: number, most: number) =>
  Math.min(most, Math.max(least, value));

/** The size at which all of a picture shows, a small one enlarged a little. */
export function fitWhole(picture: Size, room: Size, enlarged: number): Size {
  const { width, height } = picture;
  const scale = Math.min(enlarged, room.width / width, room.height / height);
  return { width: width * scale, height: height * scale };
}

export const turned = ({ width, height }: Size, degrees: number): Size =>
  degrees % 180 === 0 ? { width, height } : { width: height, height: width };

/** As close as one gets: until a pixel of the picture is three on the screen. */
export const deepest = ({ picture, shown }: Scene): number =>
  Math.max(4, (3 * picture.width) / shown.width);

/**
 * What a double tap zooms to. A long or wide picture then fills the room, if
 * its own size is enough for that.
 */
export function closeUp({ picture, shown, room }: Scene): number {
  const fills = Math.max(room.width / shown.width, room.height / shown.height);
  return Math.max(2.5, Math.min(fills, picture.width / shown.width));
}

/** Zooms around a point of the screen, where the picture stays as it is. */
export function zoomAt(place: Place, zoom: number, at: Point): Place {
  const by = zoom / place.zoom;
  return {
    ...place,
    zoom,
    x: at.x + (place.x - at.x) * by,
    y: at.y + (place.y - at.y) * by,
  };
}

/**
 * Where a picture comes to rest: whole or zoomed in, though not past the
 * deepest, and without a gap beside it where it is larger than the room.
 */
export function settled(place: Place, scene: Scene, around: Point = WHOLE) {
  const { shown, room } = scene;
  const deep = between(place.zoom, 1, deepest(scene));
  const { zoom, x, y } = zoomAt(place, deep, around);
  const across = Math.max(0, (shown.width * zoom - room.width) / 2);
  const along = Math.max(0, (shown.height * zoom - room.height) / 2);
  return {
    ...WHOLE,
    zoom,
    x: between(x, -across, across),
    y: between(y, -along, along),
  };
}

/** How much closer a turn of the wheel gets, or two fingers on a touchpad. */
export function wheelZoom({
  deltaY,
  deltaMode,
  ctrlKey,
}: Pick<WheelEvent, "deltaY" | "deltaMode" | "ctrlKey">): number {
  // Some browsers count lines or pages.
  const pixels = deltaY * ([1, 33, 400][deltaMode] ?? 1);
  // A pinch on a touchpad arrives as a slow wheel with Ctrl held down.
  return Math.exp(between(-pixels / (ctrlKey ? 100 : 450), -0.25, 0.25));
}
