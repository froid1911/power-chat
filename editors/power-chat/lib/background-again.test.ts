/** What a call needs besides its library, where it didn't load the first time. */
import { expect, it, vi } from "vitest";
import { listPictures } from "./background.js";
import { loadAgain } from "./load-part.js";
import { loadMicStages } from "./mic-pipeline.js";

const pictures = vi.hoisted(() => vi.fn());
vi.mock("../index.js", () => ({ pictures, video: vi.fn() }));
vi.mock("./load-part.js", async (real) => {
  const { loadAgain } = await real<typeof import("./load-part.js")>();
  return { loadAgain: vi.fn(loadAgain) };
});

it("asks elsewhere for the backgrounds, and keeps what came", async () => {
  const at =
    "data:text/javascript,export%20const%20listPictures=()=>['a%20beach']//";
  // An older Chromium says so each time; a newer one would load a second copy.
  pictures.mockRejectedValueOnce(
    new TypeError(`Failed to fetch dynamically imported module: ${at}`),
  );
  expect(await listPictures()).toEqual(["a beach"]);
  expect(await listPictures()).toEqual(["a beach"]);
  expect(pictures).toHaveBeenCalledOnce();
});

it("loads the parts for the microphone so that they can be asked for again", async () => {
  vi.mocked(loadAgain).mockClear();
  await loadMicStages(true);
  await loadMicStages(true);
  const asked = vi.mocked(loadAgain).mock.calls.map(([load]) => load);
  expect(asked).toHaveLength(4);
  // The same ones: no second copy of either.
  expect(new Set(asked).size).toBe(2);
});
