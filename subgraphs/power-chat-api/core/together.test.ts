import { describe, expect, it } from "vitest";
import { together } from "./together.js";

describe("together", () => {
  it("asks once for all who ask at the same moment, with everyone's name", async () => {
    const asked: Array<[string, string[]]> = [];
    const ask = together(
      (channel: string) => channel,
      (channel, who: string[]) => {
        asked.push([channel, who]);
        return Promise.resolve(who.length);
      },
    );
    const answers = await Promise.all([
      ask("a", "ada"),
      ask("a", "bea"),
      ask("b", "cy"),
      Promise.resolve().then(() => ask("a", "ada")),
    ]);
    expect(answers).toEqual([2, 2, 1, 2]);
    expect(asked).toEqual([
      ["a", ["ada", "bea"]],
      ["b", ["cy"]],
    ]);
  });

  it("never answers with what was read before the question", async () => {
    let now = "member";
    const slow: Array<() => void> = [];
    const ask = together(
      () => "",
      async () => {
        const read = now;
        await new Promise<void>((resolve) => {
          slow.push(resolve);
        });
        return read;
      },
    );
    const reading = async (times: number) => {
      while (slow.length < times) {
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
    };
    const before = ask(undefined, undefined);
    await reading(1);
    now = "banned";
    // Asked while the earlier answer is still on its way.
    const after = ask(undefined, undefined);
    await reading(2);
    for (const answer of slow) answer();
    expect(await before).toBe("member");
    expect(await after).toBe("banned");
  });

  it("tells everyone of a failure, and asks anew after it", async () => {
    let times = 0;
    const ask = together(
      () => "",
      () => {
        times++;
        return times === 1
          ? Promise.reject(new Error("no database"))
          : Promise.resolve("there");
      },
    );
    const both = await Promise.allSettled([ask(1, 1), ask(1, 2)]);
    expect(both.map((it) => it.status)).toEqual(["rejected", "rejected"]);
    expect(await ask(1, 1)).toBe("there");
  });
});
