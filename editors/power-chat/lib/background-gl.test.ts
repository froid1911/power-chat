import { expect, it } from "vitest";
import { cover, kernel, sizes } from "./background-gl.js";

it("blurs as wide on a small picture as on a large one, seen at the same size", () => {
  const spread = (height: number, blur: "light" | "strong") => {
    const plan = sizes((height * 16) / 9, height, blur);
    return (plan.sigma * height) / plan.blurred[1] / height;
  };
  for (const blur of ["light", "strong"] as const) {
    expect(spread(1080, blur)).toBeCloseTo(spread(720, blur), 3);
    expect(spread(360, "strong")).toBeCloseTo(spread(720, "strong"), 3);
  }
  // A light blur of a small picture is a little wider, or it would show points.
  for (const height of [480, 360]) {
    expect(spread(height, "light")).toBeGreaterThan(spread(720, "light"));
    expect(spread(height, "light")).toBeLessThan(1.6 * spread(720, "light"));
  }
  expect(spread(720, "strong") / spread(720, "light")).toBeGreaterThan(3.5);
});

it("makes a wide blur on a smaller working picture and keeps every size whole", () => {
  expect(sizes(1280, 720, "light")).toMatchObject({
    small: [320, 180],
    alpha: [640, 360],
    blurred: [320, 180],
  });
  expect(sizes(1280, 720, "strong").blurred).toEqual([160, 90]);
  // Half size on a slow device, an upright phone, and odd sizes.
  expect(sizes(1920, 1080, "strong").blurred).toEqual([120, 68]);
  expect(sizes(320, 180, "strong").blurred).toEqual([80, 45]);
  expect(sizes(360, 640, "light").small).toEqual([90, 160]);
  expect(sizes(1, 1, "strong")).toMatchObject({ small: [1, 1], alpha: [1, 1] });
  expect(sizes(853, 479).small).toEqual([214, 120]);
});

it("spreads a blur as a bell that loses no light and reaches three sigma", () => {
  for (const sigma of [1.5, 2, 4, 4.5]) {
    const { weights, offsets } = kernel(sigma);
    const total = weights.reduce(
      (sum, weight, tap) => sum + (tap ? 2 * weight : weight),
      0,
    );
    expect(total).toBeCloseTo(1, 5);
    // The shader takes a fixed count of samples: the unused ones weigh nothing.
    expect(weights).toHaveLength(7);
    const used = [...weights].filter((weight) => weight > 0).length;
    expect(Math.max(...offsets)).toBeGreaterThan(Math.min(12, 3 * sigma) - 1.5);
    expect(Math.max(...offsets)).toBeLessThanOrEqual(12);
    expect(used).toBe(1 + Math.ceil(Math.min(12, Math.ceil(3 * sigma)) / 2));
    // Its spread is the sigma asked for, not a box cut off at one sigma.
    const spread = Math.sqrt(
      weights.reduce(
        (sum, weight, tap) => sum + 2 * weight * offsets[tap] ** 2,
        0,
      ),
    );
    expect(spread / sigma).toBeGreaterThan(0.9);
    expect(spread / sigma).toBeLessThan(1.05);
  }
});

it("fills the canvas with a picture of another shape without stretching it", () => {
  expect(cover([1280, 720], [1920, 1080])).toEqual([1, 1]);
  // A square picture in a wide canvas: all of its width, the middle of its height.
  expect(cover([1280, 720], [1000, 1000])).toEqual([1, 0.5625]);
  // A wide picture on an upright phone: all of its height, the middle of its width.
  const [x, y] = cover([360, 640], [1920, 1080]);
  expect(y).toBe(1);
  expect(x).toBeCloseTo((360 / 640) * (1080 / 1920), 6);
});
