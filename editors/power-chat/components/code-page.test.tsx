/** A web page in a message whose box can't be loaded, without a browser. */
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import type { ChatMessage } from "../lib/api.js";
import { type Drawn, hold } from "../lib/held-hooks.js";

const now = vi.hoisted(() => ({
  effects: [] as Array<() => unknown>,
  offline: true,
}));
vi.mock("react", async (real) => {
  const { heldHooks } = await import("../lib/held-hooks.js");
  return {
    ...(await real<object>()),
    ...heldHooks,
    useMemo: (make: () => unknown) => {
      const kept = heldHooks.useRef(null) as { current: unknown };
      return (kept.current ??= make());
    },
    useEffect: (effect: () => unknown, deps: unknown[]) => {
      const kept = heldHooks.useRef(null) as { current: unknown[] | null };
      const before = kept.current;
      kept.current = deps;
      if (!before || deps.some((dep, i) => dep !== before[i]))
        now.effects.push(effect);
    },
  };
});
vi.mock("../lib/chat.js", () => ({
  useChat: () => ({ api: {}, features: {} }),
}));
vi.mock("./FileBox.js", () => {
  if (now.offline) throw new Error("offline");
  return { FileBox: () => null };
});
vi.stubGlobal("Element", class {});
vi.stubGlobal(
  "IntersectionObserver",
  class {
    constructor(private readonly tell: (seen: object[]) => void) {}
    observe(target: unknown) {
      this.tell([{ target, isIntersecting: true }]);
    }
    unobserve() {}
    disconnect() {}
  },
);

const { CodeBlock } = await import("./CodeBlock.js");
const { OpenFile } = await import("../lib/file-bytes.js");
const { pageAt } = await import("../lib/page-actions.js");

it("offers the page again where it didn't load, and not the code that shows", async () => {
  Object.assign(OpenFile, { _currentValue: () => undefined });
  const { type: Block } = CodeBlock as unknown as {
    type: (props: object) => Drawn;
  };
  const code = "<!doctype html><style>p{color:red}</style><p>Hi</p>";
  const message = { id: "m1", attachments: [] } as unknown as ChatMessage;
  const page = hold(() => Block({ code, language: "html", message })).find(
    ({ props }) => "code" in props,
  );
  const block = hold(() =>
    (page.type as (props: object) => ReactNode)(page.props),
  );
  const box = { closest: () => null };
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      block.find(({ props }) => "data-page" in props).props.ref.current = box;
      for (const effect of now.effects.splice(0)) effect();
      await new Promise((done) => setTimeout(done, 20));
    }
  };
  const showsCode = () =>
    block.elements().some(({ props }) => props.language === "html");
  const menu = () =>
    pageAt(null, { querySelector: () => box } as unknown as Element)!.others;
  const labels = () => menu().map(({ label }) => label);

  await settle();
  expect(showsCode()).toBe(true);
  expect(labels()).toEqual(["Show the page", "Open large"]);
  now.offline = false;
  menu()[0].onSelect();
  await settle();
  expect(showsCode()).toBe(false);
  expect(labels()).toEqual(["Show the code", "Open large"]);
});
