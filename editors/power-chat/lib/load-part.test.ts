import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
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

it("keeps to the copy from the other address where the first one works again", async () => {
  const load = vi
    .fn<() => Promise<string>>()
    .mockImplementationOnce(failed)
    .mockResolvedValue("a second copy");
  const from = vi.fn(() => Promise.resolve("the part"));
  // Two at the same time, and one later.
  const both = [loadAgain(load, from), loadAgain(load, from)];
  expect(await Promise.all(both)).toEqual(["the part", "the part"]);
  expect(await loadAgain(load, from)).toBe("the part");
  expect(load).toHaveBeenCalledOnce();
});

it("asks elsewhere for what reads files, too", async () => {
  const at = "data:text/javascript,export%20default%20'the%20reader'//";
  const load = () =>
    Promise.reject<{ default: string }>(
      new TypeError(`Failed to fetch dynamically imported module: ${at}`),
    );
  expect((await loadPart(load)).default).toBe("the reader");
});

/** Fails as `failed` does, for a part of its own. */
const gone = (name: string) => () =>
  Promise.reject<unknown>(
    new TypeError(
      `Failed to fetch dynamically imported module: https://chat.example.org/${name}.js`,
    ),
  );

it("gives everybody the same copy of a part that came from elsewhere", async () => {
  const from = vi.fn(() => Promise.resolve<unknown>({ part: {} }));
  const [one, two] = await Promise.all([
    loadAgain(gone("same"), from),
    loadAgain(gone("same"), from),
  ]);
  expect(two).toBe(one);
  expect(await loadAgain(gone("same"), from)).toBe(one);
  expect(from).toHaveBeenCalledOnce();
});

it("finds a part that the build put into an object of its own", async () => {
  const inner = { Dialog: "it", [Symbol.toStringTag]: "Module" };
  const from = () => Promise.resolve<unknown>({ t: inner });
  expect(await loadAgain(gone("inner"), from)).toBe(inner);
});

/** What no person waits for, or what loads in a worker. */
const ALONE = [
  // The whole app: its parts ask for it by its own address.
  "module.ts",
  // background.ts asks again for both.
  "index.ts",
  // file-reader.ts gives it the way back, or takes a new worker.
  "lib/readers/read.ts",
  "lib/smaller/worker.ts",
  "lib/sync-pace-later.ts",
];

it("asks again for every part that a person opens", () => {
  const app = join(import.meta.dirname, "..");
  const files = readdirSync(app, { recursive: true, encoding: "utf8" });
  const once = files.filter((file) => {
    if (!/\.tsx?$/.test(file) || /\.test\.|test-/.test(file)) return false;
    const code = readFileSync(join(app, file), "utf8");
    return [
      ...code.matchAll(
        /(?<!typeof |`)\bimport\("(?:\.|livekit)[^"]*"\)(?!\.[A-Z])/g,
      ),
    ].some(({ index }) => {
      const before = code.slice(0, index);
      if (/load(?:Again|Part)\b[^;]*$/.test(before)) return false;
      // One that is asked for often has a name.
      const name = [...before.matchAll(/^(?:const|function) (\w+)/gm)].at(-1);
      return !new RegExp(`load(?:Again|Part)\\(${name?.[1]}\\)`).test(code);
    });
  });
  expect(once.sort()).toEqual([...ALONE].sort());
});
