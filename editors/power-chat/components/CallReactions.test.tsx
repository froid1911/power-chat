import type * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { ReactionBar } from "./CallReactions.js";

/** As after a click on the plus: its button is what the picker opens at. */
vi.mock("react", async (real) => {
  const react = await real<typeof React>();
  return {
    ...react,
    useState: (first: unknown) => react.useState(first === null ? {} : first),
  };
});
vi.mock("../lib/back.js", () => ({ useBackInHand: () => undefined }));
vi.mock("../lib/chat.js", () => ({ useChatEvents: () => undefined }));
vi.mock("./EmojiPicker.js", () => ({ EmojiPicker: () => <i>picker</i> }));

it("draws all emoji beside the bar: inside, its shift would move them too", () => {
  const html = renderToStaticMarkup(
    <ReactionBar
      button={{ current: null }}
      onReact={() => undefined}
      onClose={() => undefined}
    />,
  );
  expect(html).toMatch(/^<div role="toolbar".*<\/div><i>picker<\/i>$/);
});
