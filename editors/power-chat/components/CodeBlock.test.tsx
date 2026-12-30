/** The colours of code that stays on the screen, without a browser. */
import { expect, it, vi } from "vitest";
import { draw, nameOf } from "../lib/test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
vi.mock("../lib/chat.js", () => ({
  useChat: () => ({ api: {}, features: {} }),
}));
const { CodeBlock } = await import("./CodeBlock.js");

const { type: Block } = CodeBlock as unknown as { type: unknown };
/** A block near the screen, and whether it is in colours. */
function open(name: string) {
  const code = `const ${name} = 1;`;
  const props = { code, language: "ts", message: {} };
  const block = draw(Block, props, () => null).find(
    (element) => nameOf(element) === "Coloured",
  )!;
  const view = draw(block.type, { ...block.props, seen: true });
  return () =>
    Array.isArray(view.find(({ type }) => type === "code")!.props.children);
}

it("gets its colours again after many others came", async () => {
  const first = open("first");
  expect(first()).toBe(false);
  await vi.waitFor(() => expect(first()).toBe(true));
  const others = Array.from({ length: 100 }, (_, i) => open(`other${i}`));
  await vi.waitFor(() => expect(others.every((is) => is())).toBe(true), 5_000);
  // Its colours were let go of by now, and it is drawn once more.
  expect(first()).toBe(false);
  await vi.waitFor(() => expect(first()).toBe(true));
});
