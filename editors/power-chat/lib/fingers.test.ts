import { describe, expect, it } from "vitest";
import { followFingers } from "./fingers.js";
import { deepest, fitWhole, type Place, type Scene, WHOLE } from "./zoom.js";

const screen = { width: 390, height: 844 };
const picture = { width: 4000, height: 3000 };
const scene: Scene = {
  picture,
  shown: fitWhole(picture, screen, 2),
  screen,
  room: screen,
  before: true,
  after: true,
};

/** A picture and a hand on it, with a clock that the hand moves on. */
function hand(changes: Partial<Scene> = {}, first: Partial<Place> = {}) {
  const heard: string[] = [];
  let place: Place = { ...WHOLE, ...first };
  let glides = false;
  let at = 0;
  const seen: Scene = { ...scene, ...changes };
  const fingers = followFingers(() => seen, {
    show: (next, glide) => {
      place = next;
      glides = glide;
    },
    go: (step) => heard.push(step === 1 ? "next" : "previous"),
    close: () => heard.push("close"),
    tap: (_, again) => heard.push(again ? "again" : "tap"),
  });
  const down = (id: number, x: number, y: number, pulls = true) => {
    fingers.down(id, { x, y, at }, place, id === 1, pulls);
    return self;
  };
  const move = (id: number, x: number, y: number, ms = 16) => {
    at += ms;
    fingers.move(id, { x, y, at });
    return self;
  };
  const up = (id: number, ms = 1) => {
    at += ms;
    fingers.up(id, at);
    return self;
  };
  /** One finger, in eight steps of as many milliseconds each. */
  const drag = (across: number, along: number, ms = 16, pulls = true) => {
    const [x, y] = [Math.sign(across) * 9, along ? 9 : 0];
    down(1, 0, 0, pulls).move(1, x, y);
    for (let i = 1; i <= 8; i++)
      move(1, x + (across * i) / 8, y + (along * i) / 8, ms);
    return self;
  };
  const self = {
    ...{ heard, down, move, up, drag },
    place: () => place,
    glides: () => glides,
    wait: (ms: number) => void (at += ms),
    cancel: () => fingers.cancel(),
  };
  return self;
}

describe("fingers on a picture", () => {
  it("zoom it around the point between them", () => {
    const { down, move, up, place, glides } = hand();
    down(1, -20, 100).down(2, 20, 100);
    move(1, -60, 100).move(2, 60, 100);
    expect(place()).toMatchObject({ zoom: 3, x: 0 });
    // What was 100 below the middle still is.
    expect((100 - place().y) / place().zoom).toBeCloseTo(100);
    // Moved together, they take it along.
    move(1, -30, 60).move(2, 90, 60);
    expect(place()).toMatchObject({ zoom: 3, x: 30 });
    up(1).up(2);
    expect(glides()).toBe(true);
    expect(place()).toMatchObject({ zoom: 3, x: 30, slide: 0, drop: 0 });
  });

  it("zoom out no further than all of it, and in no deeper than useful", () => {
    const out = hand();
    out.down(1, -100, 0).down(2, 100, 0).move(1, -40, 0).move(2, 40, 0);
    expect(out.place().zoom).toBeGreaterThan(0.4);
    expect(out.place().zoom).toBeLessThan(1);
    out.up(1).up(2);
    expect(out.place()).toEqual(WHOLE);
    const deep = hand();
    deep.down(1, 99, 50).down(2, 101, 50).move(1, -100, 50).move(2, 300, 50);
    const most = deepest(scene);
    expect(deep.place().zoom).toBeGreaterThan(most);
    deep.up(2);
    expect(deep.place().zoom).toBe(most);
    expect(deep.heard).toEqual([]);
  });

  it("move it on with the one that stays after a pinch", () => {
    const { down, move, up, place, heard } = hand();
    down(1, -20, 0).down(2, 20, 0).move(1, -60, 0).move(2, 60, 0).up(1);
    const { x } = place();
    move(2, 70, 0).move(2, 100, 0);
    expect(place()).toMatchObject({ zoom: 3, x: x + 30 });
    up(2);
    expect(heard).toEqual([]);
    // Not when all of it shows: that would pull it away, or close it.
    const whole = hand();
    whole.down(1, -60, 0).down(2, 60, 0).move(1, -50, 0).up(1);
    whole.move(2, 60, 90).move(2, 60, 200).up(2);
    expect(whole.place()).toEqual(WHOLE);
    expect(whole.heard).toEqual([]);
  });

  it("move it when it is zoomed in, up to its edges", () => {
    const zoomed = { zoom: 4 };
    const slow = hand({}, zoomed).drag(-100, 0, 60);
    expect(slow.place()).toMatchObject({ x: -100, y: 0, slide: 0 });
    slow.wait(200);
    expect(slow.up(1).place().x).toBe(-100);
    // Its right edge is 585 away. Past it, it follows slowly, and goes back.
    const far = hand({}, zoomed).drag(-900, 0, 60);
    expect(far.place().x).toBeLessThan(-585);
    expect(far.place().x).toBeGreaterThan(-900);
    expect(far.up(1).place().x).toBe(-585);
    expect(far.heard).toEqual([]);
  });

  it("let it run on when they let go in motion", () => {
    const { drag, up, place, glides } = hand({}, { zoom: 4 });
    drag(-200, 0);
    expect(place().x).toBe(-200);
    up(1);
    expect(glides()).toBe(true);
    expect(place().x).toBeLessThan(-300);
    expect(place().x).toBeGreaterThanOrEqual(-585);
  });

  it("pull it aside for the next one, or the one before", () => {
    const next = hand().drag(-200, 0, 60);
    expect(next.place()).toMatchObject({ slide: -200, zoom: 1 });
    expect(next.up(1).heard).toEqual(["next"]);
    // Quickly, a little is enough.
    expect(hand().drag(60, 0, 8).up(1).heard).toEqual(["previous"]);
    const little = hand().drag(-60, 0, 60).up(1);
    expect(little.heard).toEqual([]);
    expect(little.place()).toEqual(WHOLE);
    // Also on a phone so busy that it tells of a move every 80 ms.
    const busy = hand().down(1, 0, 0).move(1, -9, 0, 80).move(1, -60, 0, 80);
    expect(busy.up(1, 60).heard).toEqual(["next"]);
    const rests = hand().drag(-60, 0, 8);
    expect(rests.up(1, 98).heard).toEqual([]);
    // Taken back at the last moment.
    const back = hand().drag(-200, 0).move(1, -100, 0).up(1);
    expect(back.heard).toEqual([]);
  });

  it("feel the end where there is no other picture", () => {
    const last = hand({ after: false }).drag(-200, 0);
    expect(last.place().slide).toBeCloseTo(-70);
    expect(last.up(1).heard).toEqual([]);
    expect(last.place()).toEqual(WHOLE);
    expect(hand({ after: false }).drag(200, 0).up(1).heard).toEqual([
      "previous",
    ]);
  });

  it("pull it up or down to close", () => {
    expect(hand().drag(0, 160, 60).up(1).heard).toEqual(["close"]);
    expect(hand().drag(0, -160, 60).up(1).heard).toEqual(["close"]);
    expect(hand().drag(0, 60, 8).up(1).heard).toEqual(["close"]);
    const little = hand().drag(0, 60, 60);
    expect(little.place()).toMatchObject({ drop: 60, slide: 0 });
    expect(little.up(1).heard).toEqual([]);
    expect(little.place()).toEqual(WHOLE);
  });

  it("do nothing when a tap slips", () => {
    const { down, heard, place } = hand();
    down(1, 0, 0).move(1, 2, 9).move(1, 4, 22).up(1);
    down(1, 0, 0).move(1, 9, 2).move(1, 22, 4).up(1);
    expect(heard).toEqual([]);
    expect(place()).toEqual(WHOLE);
  });

  it("tap once or twice, however they tremble", () => {
    const { down, wait, heard } = hand();
    down(1, 50, 50).move(1, 53, 52).up(1, 60);
    wait(150);
    down(1, 55, 48).up(1, 60);
    expect(heard).toEqual(["tap", "again"]);
    // A third one starts anew, and so does one elsewhere, or later.
    down(1, 55, 48).up(1, 60).down(1, -90, 0).up(1, 60);
    wait(400);
    down(1, -90, 0).up(1, 60);
    expect(heard.slice(2)).toEqual(["tap", "tap", "tap"]);
    // Held, it is none.
    down(1, 0, 0).up(1, 700);
    expect(heard).toHaveLength(5);
  });

  it("don't pull it with a mouse, which moves it when it is zoomed", () => {
    const whole = hand().drag(-200, 0, 16, false).up(1);
    expect(whole.heard).toEqual([]);
    expect(whole.place()).toEqual(WHOLE);
    expect(
      hand({}, { zoom: 4 }).drag(-100, 0, 60, false).place(),
    ).toMatchObject({ x: -100 });
    expect(hand().down(1, 0, 0, false).up(1).heard).toEqual(["tap"]);
  });

  it("let go of it when the browser takes over", () => {
    const { drag, cancel, place, heard, up } = hand();
    drag(0, 300);
    cancel();
    expect(place()).toEqual(WHOLE);
    up(1);
    expect(heard).toEqual([]);
  });

  it("catch it on its way to the next one", () => {
    const { down, up, heard, place } = hand({}, { slide: 150 });
    down(1, 0, 0).move(1, 10, 0);
    expect(place().slide).toBe(160);
    up(1, 200);
    expect(heard).toEqual(["previous"]);
  });
});
