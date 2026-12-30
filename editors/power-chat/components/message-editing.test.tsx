/** A message in the chat: changing it, holding it, and what it answers. */
import { describe, expect, it, vi } from "vitest";
import { draw } from "../lib/test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
vi.stubGlobal(
  "window",
  Object.assign(new EventTarget(), { matchMedia: () => ({ matches: false }) }),
);
const { MessageEditor } = await import("./MessageEditor.js");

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
    press: async (key: string, isComposing = false) => {
      (area().onKeyDown as Call)({
        ...{ key, nativeEvent: { isComposing } },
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
    expect(onClose).not.toHaveBeenCalled();
    await field.press("Escape");
    expect(onClose).toHaveBeenCalledOnce();
  });
});
