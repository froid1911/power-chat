/** What the list of pinned messages says to a screen reader. */
import { expect, it, vi } from "vitest";
import type { ChatMessage, Pin } from "../lib/api.js";
import type { PinBook } from "../lib/pins.js";
import { draw, nameOf } from "../lib/test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
vi.mock("../lib/back.js", () => ({ useBack: () => undefined }));
vi.mock("../lib/narrow.js", () => ({ useNarrow: () => false }));
vi.mock("../lib/chat.js", () => ({ useMeetsBots: () => undefined }));
vi.mock("../lib/profiles.js", async (real) => ({
  ...(await real<object>()),
  useBot: () => undefined,
  useNames: () => (_id: string, name: string) => name,
}));
vi.stubGlobal("document", new EventTarget());

const { PinnedMessages } = await import("./Pins.js");

const labelOf = (id: string, authorId: string) => {
  const message = {
    ...{ id, authorId, authorName: "Helper", content: "Hello" },
    ...{ createdAt: "2026-12-29T10:00:00.000Z", attachments: [] },
  } as unknown as ChatMessage;
  const pin: Pin = {
    ...{ messageId: id, pinnedById: "ann", pinnedByName: "Ann", message },
    pinnedAt: "2026-12-29T11:00:00.000Z",
  };
  const view = draw(PinnedMessages, {
    ...{ pins: [pin], failed: false, is24h: true, canPin: false },
    ...{ onUnpin: () => undefined, onJump: () => undefined },
    book: { list: () => undefined } as unknown as PinBook,
    whoFor: () => ({ name: "Ada" }),
  });
  const button = view.find(({ type }) => type === "button")!;
  (button.props.onClick as () => void)();
  const within = (from: typeof view, name: string) => {
    const part = from.find((each) => nameOf(each) === name)!;
    return draw(part.type, part.props, () => ({ focus: () => undefined }));
  };
  const entry = within(within(view, "PinList"), "PinEntry");
  return entry.find(({ props }) => "data-pin" in props)!.props["aria-label"];
};

it("says who a pinned message is from as the badge beside the name does", () => {
  expect(labelOf("m1", "bot:helper")).toMatch(/from Helper \(bot\), /);
  expect(labelOf("wh-bot-1", "bot:helper")).toMatch(
    /from Helper \(incoming\), /,
  );
  expect(labelOf("m2", "0x1")).toMatch(/from Helper, /);
});
