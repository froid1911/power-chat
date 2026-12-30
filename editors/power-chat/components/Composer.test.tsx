/** The box where a message is written. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { drafts } from "../lib/drafts.js";
import { hold } from "../lib/held-hooks.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/held-hooks.js")).heldHooks,
}));
vi.mock("../lib/back.js", () => ({
  useBack: () => undefined,
  useBackInHand: () => undefined,
}));

const { Composer } = await import("./Composer.js");
const { EmojiPicker } = await import("./EmojiPicker.js");

const onSend = vi.fn();
const open = (more: object = {}) => {
  const composer = hold(() =>
    Composer({
      channelName: "#general",
      disabledReason: null,
      replyTo: null,
      onCancelReply: () => undefined,
      onSend,
      onTyping: () => undefined,
      typingNames: [],
      chat: "me|general",
      ...more,
    }),
  );
  const field = () => composer.find(({ type }) => type === "textarea");
  const box = {
    value: field().props.value as string,
    selectionStart: 0,
    selectionEnd: 0,
    style: {},
    focus: () => undefined,
    setSelectionRange(start: number, end: number) {
      box.selectionStart = start;
      box.selectionEnd = end;
    },
  };
  field().props.ref.current = box;
  return {
    ...composer,
    box,
    field,
    /** As a browser does it, which cuts at the field's own limit. */
    paste(text: string) {
      const { maxLength, onChange, onFocus } = field().props;
      onFocus();
      box.value = text.slice(0, maxLength as number | undefined);
      box.setSelectionRange(box.value.length, box.value.length);
      onChange({ target: box, nativeEvent: {} });
    },
    pickEmoji(emoji: string) {
      field().props.onBlur();
      composer
        .find(({ props }) => props["aria-label"] === "Insert emoji")
        .props.onClick({ currentTarget: {} });
      composer.find(({ type }) => type === EmojiPicker).props.onPick(emoji);
      composer.layOut();
      return field().props.value as string;
    },
  };
};
beforeEach(() => {
  drafts.set("me|general", "");
  onSend.mockClear();
});

it("keeps all of a long paste, and says how much is too much", () => {
  const { paste, field, find, elements } = open();
  paste("a".repeat(9000));
  expect(field().props.value).toHaveLength(9000);
  expect(elements().some(({ props }) => props.children === -5000)).toBe(true);
  const send = find(({ props }) => props["aria-label"] === "Send message");
  expect(send.props.disabled).toBe(true);
  send.props.onClick();
  expect(onSend).not.toHaveBeenCalled();
});

describe("an emoji from the picker", () => {
  it("goes where the caret is, which then stands behind it", () => {
    const { paste, box, pickEmoji } = open();
    paste("hi there");
    box.setSelectionRange(2, 2);
    expect(pickEmoji("🚀")).toBe("hi🚀 there");
    expect([box.selectionStart, box.selectionEnd]).toEqual([4, 4]);
  });

  it("takes the place of what is selected", () => {
    const { paste, box, pickEmoji } = open();
    paste("hi there");
    box.setSelectionRange(3, 8);
    expect(pickEmoji("🚀")).toBe("hi 🚀");
  });

  it("comes last in a draft that nobody has put the caret in yet", () => {
    drafts.set("me|general", "hi there");
    expect(open().pickEmoji("🚀")).toBe("hi there🚀");
  });
});

it("moves its dots only while a bot works, though the line is always there", () => {
  const works = "the line";
  const dots = (working: boolean) =>
    open({ works, working })
      .elements()
      .filter(({ props }) => props.className === "pc-typing-dot").length;
  expect(dots(false)).toBe(0);
  expect(dots(true)).toBe(3);
});
