import { describe, expect, it, vi } from "vitest";
import { LastKnown } from "./last-known.js";

vi.spyOn(console, "warn").mockImplementation(() => undefined);

const SQL = 'select "user_id" from "bans" - connection refused';

describe("what was known last", () => {
  const known = () => {
    const load = vi.fn(async () => "first");
    return { load, last: new LastKnown(load, 1000, 60_000) };
  };
  it("is read once for a moment, then again", async () => {
    const { load, last } = known();
    expect(await last.get(0)).toBe("first");
    load.mockResolvedValue("second");
    expect(await last.get(999)).toBe("first");
    expect(load).toHaveBeenCalledTimes(1);
    expect(await last.get(1000)).toBe("second");
  });
  it("counts on for a while when it can't be read, and no longer", async () => {
    const { load, last } = known();
    await last.get(0);
    load.mockRejectedValue(new Error(SQL));
    expect(await last.get(5000)).toBe("first");
    expect(await last.get(59_000)).toBe("first");
    await expect(last.get(61_000)).rejects.toThrow("Try again in a moment");
    load.mockResolvedValue("back");
    expect(await last.get(61_001)).toBe("back");
  });
  it("says nothing of the database to who asked", async () => {
    const { load, last } = known();
    load.mockRejectedValue(new Error(SQL));
    const error = (await last.get(0).catch((e: unknown) => e)) as Error;
    expect(error.message).not.toMatch(/select|bans|refused/);
    expect(error).toMatchObject({ extensions: { code: "UNAVAILABLE" } });
  });
  it("doesn't count once it was changed", async () => {
    const { load, last } = known();
    await last.get(0);
    last.forget();
    load.mockRejectedValueOnce(new Error(SQL));
    await expect(last.get(1)).rejects.toThrow();
  });
  it("nor does what was read before a change and came after it", async () => {
    let answer: (value: string) => void = () => undefined;
    const load = vi.fn<() => Promise<string>>(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const last = new LastKnown(load, 1000, 60_000);
    const early = last.get(0);
    last.forget();
    answer("before the ban");
    await early;
    load.mockRejectedValue(new Error(SQL));
    await expect(last.get(1)).rejects.toThrow();
  });
});
