import { expect, it, vi } from "vitest";
import { loadAgain, loadPart } from "./load-part.js";

const AT = "https://chat.example.org/browser/FileBox-1.js";
/** As an older Chromium says it, also when the server would answer by now. */
const failed = () =>
  Promise.reject(
    new TypeError(`Failed to fetch dynamically imported module: ${AT}`),
  );

it("asks at another address each time for a part that didn't load", async () => {
  const from = vi
    .fn<(url: string) => Promise<string>>()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue("the part");
  const clock = vi.spyOn(Date, "now").mockReturnValueOnce(1);
  await expect(loadAgain(failed, from)).rejects.toThrow("offline");
  clock.mockReturnValueOnce(2);
  expect(await loadAgain(failed, from)).toBe("the part");
  // Another copy of it would know nothing of what this one holds.
  expect(await loadAgain(failed, from)).toBe("the part");
  expect(from.mock.calls).toEqual([[`${AT}?again=1`], [`${AT}?again=2`]]);
  clock.mockRestore();
});

it("asks once where the part loads, or no address is known", async () => {
  const from = vi.fn<(url: string) => Promise<string>>();
  expect(await loadAgain(() => Promise.resolve("a"), from)).toBe("a");
  const broken = () => Promise.reject(new Error("Importing a module failed."));
  await expect(loadAgain(broken, from)).rejects.toThrow("Importing");
  expect(from).not.toHaveBeenCalled();
});

it("asks elsewhere for what reads files, too", async () => {
  const at = "data:text/javascript,export%20default%20'the%20reader'//";
  const load = () =>
    Promise.reject<{ default: string }>(
      new TypeError(`Failed to fetch dynamically imported module: ${at}`),
    );
  expect((await loadPart(load)).default).toBe("the reader");
});
