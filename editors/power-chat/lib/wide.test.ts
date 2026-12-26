import { expect, it, vi } from "vitest";
import { createWide } from "./wide.js";

const store = (kept?: string) => {
  const map = new Map(kept ? [["power-chat:messages", kept]] : []);
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
};
const [phone, computer] = [true, false];

it("gives messages the whole width on a phone, and a column beside them elsewhere", () => {
  for (const kept of [undefined, "auto", "nonsense"]) {
    const messages = createWide(store(kept));
    expect(messages.isWide(phone)).toBe(true);
    expect(messages.isWide(computer)).toBe(false);
  }
});

it("remembers what someone chose, on any width of the window", () => {
  const storage = store();
  createWide(storage).set(true, computer);
  expect(createWide(storage).isWide(computer)).toBe(true);
  expect(createWide(storage).isWide(phone)).toBe(true);
  createWide(storage).set(false, phone);
  expect(createWide(storage).isWide(computer)).toBe(false);
  expect(createWide(storage).isWide(phone)).toBe(false);
});

it("follows the screen again once the choice is what suits it", () => {
  const messages = createWide(store("wide"));
  messages.set(false, computer);
  expect(messages.isWide(phone)).toBe(true);
  expect(messages.isWide(computer)).toBe(false);
});

it("tells who listens, also where nothing can be kept", () => {
  const refuse = () => {
    throw new Error("No storage");
  };
  const messages = createWide({ getItem: refuse, setItem: refuse });
  const heard = vi.fn();
  const stop = messages.subscribe(heard);
  messages.set(true, computer);
  expect(messages.isWide(computer)).toBe(true);
  stop();
  messages.set(false, computer);
  expect(heard).toHaveBeenCalledTimes(1);
});
