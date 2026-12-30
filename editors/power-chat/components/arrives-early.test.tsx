/** Parts that have loaded when whoever shows them only starts to wait. */
import { expect, it, vi } from "vitest";
import { draw, nameOf } from "../lib/test-draw.js";

/** Effects that wait, as in a browser they do until the page was painted. */
const late = vi.hoisted(() => ({
  waits: false,
  effects: [] as Array<() => unknown>,
}));
vi.mock("react", async (real) => {
  const { hooks } = await import("../lib/test-draw.js");
  return {
    ...(await real<object>()),
    ...hooks,
    useEffect: (work: () => void, deps: unknown[]) =>
      hooks.useEffect(
        () => (late.waits ? void late.effects.push(work) : work()),
        deps,
      ),
  };
});
vi.mock("../lib/chat.js", () => ({
  useChat: () => ({ api: {}, features: {} }),
}));
vi.mock("./FileBox.js", () => ({ FileBox: () => null }));

const { later } = await import("./later.js");
const { useBoxes } = await import("./MessageFiles.js");

/** One starts to load it; it is there between another's drawing and effects. */
async function second(one: unknown) {
  late.waits = false;
  const first = draw(one, {});
  late.waits = true;
  const other = draw(one, {});
  const before = other.shown().map(nameOf);
  await vi.waitFor(() => expect(first.shown().map(nameOf)).not.toEqual(before));
  for (const effect of late.effects.splice(0)) effect();
  await new Promise((done) => setTimeout(done, 0));
  // Without drawing it again: nothing else may do so for long.
  return { before, after: other.shown().map(nameOf) };
}

it("shows a part of the app that came before its place was kept", async () => {
  const Hello = () => <b>Hello</b>;
  const Later = later(
    () => Promise.resolve(Hello),
    () => <i />,
  );
  const { before, after } = await second(Later);
  expect(before).toEqual(["i"]);
  expect(after).toEqual(["Hello"]);
});

it("shows a file whose box came before its place was kept", async () => {
  const File = () => (useBoxes(true).FileBox ? <b /> : <i />);
  const { before, after } = await second(File);
  expect(before).toEqual(["i"]);
  expect(after).toEqual(["b"]);
});
