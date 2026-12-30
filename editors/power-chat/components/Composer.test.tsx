/** The box where a message is written. */
import { beforeEach, expect, it, vi } from "vitest";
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

const onSend = vi.fn();
const open = () => {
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
