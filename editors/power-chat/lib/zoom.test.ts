import { describe, expect, it } from "vitest";
import {
  closeUp,
  deepest,
  fitWhole,
  type Scene,
  settled,
  type Size,
  turned,
  wheelZoom,
  WHOLE,
  zoomAt,
} from "./zoom.js";

const PHONE = { width: 390, height: 844 };
const sceneOf = (picture: Size, screen = PHONE, enlarged = 2): Scene => ({
  picture,
  shown: fitWhole(picture, screen, enlarged),
  screen,
  room: screen,
  before: false,
  after: false,
});
const photo = sceneOf({ width: 4000, height: 3000 });

describe("the picture viewer's arithmetic", () => {
  it("shows all of a picture, and enlarges a small one only a little", () => {
    expect(photo.shown).toEqual({ width: 390, height: 292.5 });
    const icon = { width: 16, height: 16 };
    expect(fitWhole(icon, PHONE, 2)).toEqual({ width: 32, height: 32 });
    expect(fitWhole(icon, PHONE, 1)).toEqual(icon);
    expect(turned({ width: 40, height: 30 }, 270)).toEqual({
      width: 30,
      height: 40,
    });
    expect(turned({ width: 40, height: 30 }, 540)).toEqual({
      width: 40,
      height: 30,
    });
  });

  it("zooms until a picture's own pixels are large", () => {
    expect(deepest(photo) * photo.shown.width).toBe(3 * 4000);
    expect(deepest(sceneOf({ width: 100, height: 100 }))).toBe(4);
  });

  it("fills the screen with a long or a wide picture on a double tap", () => {
    expect(closeUp(photo)).toBeCloseTo(844 / 292.5);
    expect(closeUp(sceneOf({ width: 390, height: 844 }))).toBe(2.5);
    const chat = sceneOf({ width: 1000, height: 12_000 });
    expect(closeUp(chat) * chat.shown.width).toBeCloseTo(390);
    const panorama = sceneOf({ width: 12_000, height: 1000 });
    expect(closeUp(panorama) * panorama.shown.height).toBeCloseTo(844);
    // Its own pixels don't fill the screen.
    const line = sceneOf({ width: 3000, height: 4 });
    expect(closeUp(line) * line.shown.width).toBeCloseTo(3000);
  });

  it("keeps the point it zooms around where it is", () => {
    const place = { ...WHOLE, zoom: 2, x: 30, y: -40 };
    const at = { x: 100, y: 50 };
    const next = zoomAt(place, 5, at);
    // The same spot of the picture, as a share of it from its middle.
    expect((at.x - next.x) / next.zoom).toBeCloseTo((at.x - place.x) / 2);
    expect((at.y - next.y) / next.zoom).toBeCloseTo((at.y - place.y) / 2);
    const back = zoomAt(next, 2, at);
    expect(back.x).toBeCloseTo(place.x);
    expect(back.y).toBeCloseTo(place.y);
  });

  it("rests without a gap beside the picture", () => {
    const away = { ...WHOLE, zoom: 2, x: 999, y: -999, slide: 50, drop: 60 };
    // 780 pixels wide on 390, and 585 high on 844, where it fits.
    const { x, y, ...rest } = settled(away, photo);
    expect([x, Math.abs(y)]).toEqual([195, 0]);
    expect(rest).toEqual({ zoom: 2, slide: 0, drop: 0 });
    const closer = settled({ ...away, zoom: 4 }, photo);
    expect(closer.x).toBe((4 * 390 - 390) / 2);
    expect(closer.y).toBe(-(4 * 292.5 - 844) / 2);
  });

  it("lets one move an edge out from under the buttons", () => {
    const room = { width: 1152, height: 672 };
    const scene = {
      ...sceneOf({ width: 4000, height: 3000 }, room),
      screen: { width: 1280, height: 800 },
    };
    const { x, y } = settled({ ...WHOLE, zoom: 2, x: 999, y: -999 }, scene);
    // Its left edge and its lower one, from the middle of the screen.
    expect(x - scene.shown.width).toBe(-room.width / 2);
    expect(y + scene.shown.height).toBe(room.height / 2);
  });

  it("goes back to all of it when zoomed out, and to the deepest zoom", () => {
    expect(settled({ ...WHOLE, zoom: 0.6, x: 40 }, photo)).toEqual(WHOLE);
    const at = { x: 100, y: 100 };
    const deep = settled(zoomAt(WHOLE, 99, at), photo, at);
    const wanted = zoomAt(WHOLE, deepest(photo), at);
    expect(deep.zoom).toBe(deepest(photo));
    expect(deep.x).toBeCloseTo(wanted.x);
    expect(deep.y).toBeCloseTo(wanted.y);
  });

  it("zooms alike with a wheel and a touchpad, whatever they count in", () => {
    const turn = (deltaY: number, deltaMode = 0, ctrlKey = false) =>
      wheelZoom({ deltaY, deltaMode, ctrlKey });
    expect(turn(-100)).toBeGreaterThan(1.2);
    expect(turn(-100) * turn(100)).toBeCloseTo(1);
    expect(turn(-3, 1)).toBeCloseTo(turn(-99));
    expect(turn(-5, 0, true)).toBeCloseTo(Math.exp(0.05));
    // One event never jumps, however fast the wheel turns.
    expect(turn(-9000)).toBeCloseTo(Math.exp(0.25));
    expect(turn(9000, 0, true)).toBeCloseTo(Math.exp(-0.25));
  });
});
