import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { patiently } from "./patience.js";

const failure = (code: string) => Object.assign(new Error(code), { code });
const waits: number[] = [];
const pause = (ms: number) => Promise.resolve(void waits.push(ms));

beforeEach(() => {
  waits.length = 0;
  vi.spyOn(console, "warn").mockReturnValue(undefined);
});
afterEach(() => vi.restoreAllMocks());

it("waits for a database that is away", async () => {
  const task = vi
    .fn<() => Promise<string>>()
    .mockRejectedValueOnce(failure("ECONNREFUSED"))
    .mockRejectedValueOnce(failure("57P03"))
    .mockResolvedValue("done");
  expect(await patiently(task, pause)).toBe("done");
  expect(waits).toEqual([250, 500]);
  expect(console.warn).toHaveBeenCalledOnce();
});

it("doesn't try again what can't be stored", async () => {
  const task = vi.fn(() => Promise.reject(failure("22001")));
  await expect(patiently(task, pause)).rejects.toThrow("22001");
  expect(task).toHaveBeenCalledOnce();
});

it("gives up in the end", async () => {
  const task = () => Promise.reject(failure("42P01"));
  await expect(patiently(task, pause)).rejects.toThrow("42P01");
  expect(waits.reduce((sum, ms) => sum + ms, 0)).toBeGreaterThan(9 * 60_000);
});
