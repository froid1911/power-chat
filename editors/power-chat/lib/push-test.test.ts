import { describe, expect, it, vi } from "vitest";
import { explain, testHere, type TestResult } from "./push-test.js";

/** `shownAfter`: how long it takes to arrive; never without it. */
const run = (results: TestResult[], shownAfter = Infinity) => {
  let time = 0;
  const deps = {
    clear: vi.fn(() => Promise.resolve()),
    renew: vi.fn(() => Promise.resolve()),
    send: vi.fn(() =>
      Promise.resolve({
        result: results.shift() ?? ("SENT" as const),
        service: "Google",
      }),
    ),
    sent: vi.fn(),
    isShown: () => Promise.resolve(time >= shownAfter),
    wait: (ms: number) => {
      time += ms;
      return Promise.resolve();
    },
  };
  return { deps, outcome: testHere(deps).then((r) => r.outcome) };
};

describe("a test notification", () => {
  it("has arrived once the browser shows it", async () => {
    const { deps, outcome } = run(["SENT"], 3000);
    expect(await outcome).toBe("arrived");
    expect(deps.clear).toHaveBeenCalledBefore(deps.send);
    expect(deps.sent).toHaveBeenCalledExactlyOnceWith("Google");
    expect(deps.renew).toHaveBeenCalledTimes(1);
  });
  it("is still on its way when it isn't there in time", async () => {
    const { deps, outcome } = run(["SENT"]);
    expect(await outcome).toBe("on-its-way");
    // Google may lose the first ones for a brand-new address.
    expect(deps.send).toHaveBeenCalledTimes(3);
  });
  it("cures an address that ended, or that the server lost", async () => {
    for (const result of ["ENDED", "UNKNOWN"] as const) {
      const { deps, outcome } = run([result, "SENT"], 0);
      expect(await outcome).toBe("arrived");
      expect(deps.renew).toHaveBeenCalledTimes(2);
    }
    // But not without end.
    const { deps, outcome } = run(["ENDED", "ENDED"]);
    expect(await outcome).toBe("refused");
    expect(deps.send).toHaveBeenCalledTimes(2);
    expect(deps.sent).not.toHaveBeenCalled();
  });
  it("cures an address that ends while it waits", async () => {
    const { deps, outcome } = run(["SENT", "ENDED", "SENT"], 20_000);
    expect(await outcome).toBe("arrived");
    expect(deps.renew).toHaveBeenCalledTimes(2);
    // At once to the new one, not only with the next repeat.
    expect(deps.send).toHaveBeenCalledTimes(3);
  });
  it("says so when an ended address can't be replaced", async () => {
    const { deps, outcome } = run(["SENT", "ENDED"]);
    deps.renew
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("no new address"));
    await expect(outcome).rejects.toThrow("no new address");
  });
  it("goes on waiting when a repeat fails", async () => {
    const { deps, outcome } = run(["SENT"], 20_000);
    deps.send
      .mockResolvedValueOnce({ result: "SENT", service: "Google" })
      .mockRejectedValueOnce(new Error("offline"));
    expect(await outcome).toBe("arrived");
  });
  it("tells a refusal from a push service that is busy", async () => {
    expect(await run(["REFUSED"]).outcome).toBe("refused");
    expect(await run(["BUSY"]).outcome).toBe("busy");
  });
});

it("is explained in words, with whose push service it was", () => {
  expect(explain("arrived", "Google")).toMatch(/^It arrived\./);
  expect(explain("on-its-way", "Mozilla")).toMatch(/^Mozilla's push service/);
  expect(explain("refused", "")).toMatch(/^The push service/);
});
