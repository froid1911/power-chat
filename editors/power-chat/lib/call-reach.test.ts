import { describe, expect, it } from "vitest";
import {
  type CallReach,
  createReachMemory,
  reachAfter,
  reachLines,
  ringsAt,
} from "./call-reach.js";

const names: Record<string, string> = { bob: "Bob", cleo: "Cleo", dan: "Dan" };
const nameOf = (id: string) => names[id] ?? null;
const reach = (
  userId: string,
  state: CallReach["state"],
  unheard = false,
): CallReach => ({ userId, state, unheard });

describe("whether a call rings for someone", () => {
  it("is so while a window of theirs shows it", () => {
    const ringing = ["bob", "cleo", "dan", "eve"];
    const call = {
      ringing,
      reach: [
        reach("bob", "RINGING"),
        reach("cleo", "NOTIFIED"),
        reach("dan", "NOWHERE"),
        reach("eve", "FINDING"),
      ],
    };
    expect(ringing.filter((id) => ringsAt(call, id))).toEqual(["bob"]);
    // Answered, declined, or never called.
    expect(ringsAt({ ...call, ringing: [] }, "bob")).toBe(false);
    // A server from before 1.17 says only for whom it rings.
    expect(ringsAt({ ringing }, "dan")).toBe(true);
  });
});

describe("whom a call reached, for whoever called", () => {
  it("is nothing to say while it rings there, or isn't known yet", () => {
    expect(reachLines(undefined, nameOf)).toEqual([]);
    expect(
      reachLines([reach("bob", "FINDING"), reach("cleo", "RINGING")], nameOf),
    ).toEqual([]);
  });

  it("says that only their devices were told", () => {
    expect(reachLines([reach("bob", "NOTIFIED")], nameOf)).toEqual([
      "Bob isn't in Power Chat right now. Their devices were notified.",
    ]);
  });

  it("says that it reaches nobody", () => {
    const [line] = reachLines([reach("bob", "NOWHERE")], nameOf);
    expect(line).toMatch(/^This call doesn't reach Bob: /);
    expect(line).toMatch(/none gets notifications/);
  });

  it("says that their app is out of date, and what helps", () => {
    const [told] = reachLines([reach("bob", "NOTIFIED", true)], nameOf);
    expect(told).toMatch(/^Bob has Power Chat open, but it is out of date/);
    expect(told).toMatch(/Their devices were notified/);
    const [untold] = reachLines([reach("bob", "NOWHERE", true)], nameOf);
    expect(untold).toMatch(/Write to them: reloading the app/);
  });

  it("names several at once, and nobody who left the conversation", () => {
    expect(
      reachLines(
        [
          reach("bob", "NOTIFIED"),
          reach("cleo", "NOTIFIED"),
          reach("dan", "NOTIFIED"),
          reach("gone", "NOTIFIED"),
          reach("eve", "NOWHERE"),
        ],
        nameOf,
      ),
    ).toEqual([
      "Bob, Cleo and Dan aren't in Power Chat right now. Their devices were notified.",
    ]);
  });

  it("is said in a few words once nobody took it", () => {
    expect(reachAfter(undefined)).toBeNull();
    expect(reachAfter(reach("bob", "FINDING"))).toBeNull();
    expect(reachAfter(reach("bob", "RINGING"))).toBe(
      "It rang on their device.",
    );
    expect(reachAfter(reach("bob", "NOTIFIED"))).toMatch(/were notified/);
    expect(reachAfter(reach("bob", "NOWHERE"))).toMatch(
      /^It didn't reach them/,
    );
    expect(reachAfter(reach("bob", "NOWHERE", true))).toMatch(/out of date/);
    expect(reachAfter(reach("bob", "NOTIFIED", true))).toMatch(/out of date/);
  });
});

describe("what this window remembers of its calls", () => {
  const storage = () => {
    const kept = new Map<string, string>();
    return {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    };
  };

  it("is the last that was known, also after a reload", () => {
    const keep = storage();
    const memory = createReachMemory(keep);
    let told = 0;
    memory.subscribe(() => told++);
    memory.note("call-1", [reach("bob", "FINDING")]);
    expect(memory.of("call-1")).toBeUndefined();
    memory.note("call-1", [reach("bob", "NOTIFIED")]);
    memory.note("call-1", [reach("bob", "NOTIFIED")]);
    memory.note("call-1", [reach("bob", "RINGING")]);
    expect(told).toBe(2);
    expect(createReachMemory(keep).of("call-1")).toEqual([
      reach("bob", "RINGING"),
    ]);
  });

  it("holds a few calls, and works without storage", () => {
    const memory = createReachMemory({
      getItem: () => "not json",
      setItem: () => {
        throw new Error("Full.");
      },
    });
    for (let i = 0; i < 40; i++) {
      memory.note(`call-${i}`, [reach("bob", "NOWHERE")]);
    }
    expect(memory.of("call-0")).toBeUndefined();
    expect(memory.of("call-39")).toEqual([reach("bob", "NOWHERE")]);
  });
});
