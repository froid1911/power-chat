/** A message in the chat: changing it, holding it, and what it answers. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Attachment, ChatMessage } from "../lib/api.js";
import { type Drawn, draw, nameOf } from "../lib/test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => null,
  useRenownUrl: () => undefined,
}));
vi.mock("./LinkPreviews.js", () => ({ LinkPreviews: () => null }));
vi.mock("./MessageFiles.js", () => ({
  MessageFiles: () => null,
  GifEmbed: () => null,
}));
vi.stubGlobal(
  "window",
  Object.assign(new EventTarget(), { matchMedia: () => ({ matches: false }) }),
);
vi.stubGlobal("Element", class {});
const { MessageItem } = await import("./MessageItem.js");
const { MessageEditor } = await import("./MessageEditor.js");
const { quoted } =
  await import("../../../subgraphs/power-chat-api/messages/quoting.js");

type Call = (event?: object) => void;
const rest = () => new Promise((done) => setTimeout(done, 0));

/** The field of a message, with a browser's keys. */
function edit(props: object) {
  const field = {
    value: "",
    focus: () => undefined,
    setSelectionRange: () => undefined,
  };
  const view = draw(MessageEditor, props, () => field);
  const area = () => view.find(({ type }) => type === "textarea")!.props;
  field.value = area().value as string;
  return {
    text: () => area().value,
    type: (value: string) => {
      field.value = value;
      (area().onChange as Call)({
        target: { value, selectionStart: value.length },
        nativeEvent: {},
      });
    },
    press: async (key: string, isComposing = false, keyCode = 0) => {
      (area().onKeyDown as Call)({
        ...{ key, nativeEvent: { isComposing, keyCode } },
        preventDefault: () => undefined,
      });
      await rest();
    },
  };
}

describe("the field in which a message is changed", () => {
  it("closes once the text is saved", async () => {
    const onSave = vi.fn(() => Promise.resolve(true));
    const onClose = vi.fn();
    const field = edit({ content: "Hello", onSave, onClose });
    field.type("Hello all ");
    await field.press("Enter");
    expect(onSave).toHaveBeenCalledWith("Hello all");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("stays with what was typed while it was saved", async () => {
    let taken: (is: boolean) => void = () => undefined;
    const onSave = vi.fn(
      (_text: string) => new Promise<boolean>((done) => (taken = done)),
    );
    const onClose = vi.fn();
    const field = edit({ content: "Hello", onSave, onClose });
    field.type("Hello all");
    await field.press("Enter");
    field.type("Hello all of you");
    taken(true);
    await rest();
    expect(onClose).not.toHaveBeenCalled();
    expect(field.text()).toBe("Hello all of you");
    await field.press("Enter");
    expect(onSave).toHaveBeenLastCalledWith("Hello all of you");
    taken(true);
    await rest();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("closes on Escape, but not while a keyboard puts words together", async () => {
    const onClose = vi.fn();
    const field = edit({ content: "Hello", onSave: vi.fn(), onClose });
    await field.press("Escape", true);
    // As Safari on a Mac says it.
    await field.press("Escape", false, 229);
    expect(onClose).not.toHaveBeenCalled();
    await field.press("Escape");
    expect(onClose).toHaveBeenCalledOnce();
  });
});

const message = (more: Partial<ChatMessage> = {}): ChatMessage => ({
  ...{ id: "m1", serverId: "s1", channelId: "general", bucketId: "b1" },
  ...{ authorId: "0x1", authorName: "Ada", authorColor: null },
  ...{ content: "Hello", createdAt: "2026-12-26T10:00:00.000Z" },
  ...{ editedAt: null, deleted: false, replyToId: null, reply: null },
  ...{ reactions: [], attachments: [], ...more },
});

/** A message in the list, with a finger on it. */
function show(shown: ChatMessage, actions: object = {}) {
  const props = {
    ...{ message: shown, grouped: true, meId: "0x1", who: { name: "Ada" } },
    ...{ canModerate: false, highlighted: false, is24h: true, wide: true },
    actions,
  };
  const { type } = MessageItem as unknown as { type: unknown };
  const row = { closest: () => null, querySelector: () => null };
  const view = draw(type, props, () => row);
  const touch = (name: string, target: object = row) => {
    const event = {
      ...{ target, currentTarget: row, nativeEvent: {}, timeStamp: 0 },
      ...{ touches: [{ clientX: 5, clientY: 5 }], cancelable: true },
      preventDefault: vi.fn(),
    };
    (view.now()[0].props[name] as Call)(event);
    return event;
  };
  const part = (name: string): Drawn | undefined =>
    view.find((each) => nameOf(each) === name);
  return { view, touch, part };
}

describe("a message held with a finger", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const inMenu = {
    closest: (what: string) => (what.includes("role=menu") ? {} : null),
  };

  it("keeps the lift of that finger from its menu", () => {
    const { touch, part } = show(message());
    touch("onTouchStart");
    vi.advanceTimersByTime(1000);
    expect(part("MessageMenu")).toBeDefined();
    expect(touch("onTouchEnd").preventDefault).toHaveBeenCalled();
  });

  it("takes the first tap in its menu, also when the browser took the finger", () => {
    const { touch, part } = show(message());
    touch("onTouchStart");
    vi.advanceTimersByTime(1000);
    touch("onTouchCancel");
    expect(part("MessageMenu")).toBeDefined();
    touch("onTouchStart", inMenu);
    const lift = touch("onTouchEnd", inMenu);
    expect(lift.preventDefault).not.toHaveBeenCalled();
  });
});

describe("a message whose text is cleared", () => {
  async function clear(shown: ChatMessage) {
    const onEdit = vi.fn(() => Promise.resolve(true));
    const { view, touch, part } = show(shown, { onEdit });
    vi.useFakeTimers();
    touch("onTouchStart");
    vi.advanceTimersByTime(1000);
    vi.useRealTimers();
    (part("MessageMenu")!.props.onEdit as Call)();
    const field = edit(part("MessageEditor")!.props);
    field.type(" ");
    await field.press("Enter");
    expect(part("MessageEditor")).toBeUndefined();
    view.end();
    return onEdit;
  }

  it("keeps only its files", async () => {
    const shown = message({ attachments: [{ id: "f1" } as Attachment] });
    expect(await clear(shown)).toHaveBeenCalledWith(shown, "");
  });
  it("says nothing of a change where no text is left", () => {
    const said = (more: Partial<ChatMessage>) =>
      show(message({ editedAt: "2026-12-26T10:05:00.000Z", ...more }))
        .view.now()
        .some(({ props }) => props.children === "(edited)");
    const attachments = [{ id: "f1" } as Attachment];
    expect(said({ attachments })).toBe(true);
    expect(said({ attachments, content: "" })).toBe(false);
    // Else there would be nothing at all.
    expect(said({ content: "" })).toBe(true);
  });
  it("stays as it was without files", async () => {
    expect(await clear(message())).not.toHaveBeenCalled();
  });
});

it.each([
  ["Write `**bold**` or `__init__`", "Write **bold** or __init__"],
  ["```\n# Setup\n```", "# Setup"],
  ["Some **bold** words", "Some bold words"],
  ["https://media.giphy.com/media/abc123/giphy.gif", "GIF"],
])("quotes %j as people read it", (content, words) => {
  const reply = {
    ...{ id: "m0", authorId: "0x2", authorName: "Bob", authorColor: null },
    ...{ content: quoted(content), deleted: false, attachmentCount: 0 },
  };
  const { view } = show(message({ replyToId: "m0", reply }));
  const line = view.find(
    ({ type, props }) =>
      type === "button" && String(props.children).startsWith("Replying to"),
  );
  expect((line!.props.children as string[]).join("")).toBe(
    `Replying to Bob: ${words}`,
  );
});
