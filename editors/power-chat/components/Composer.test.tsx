/** The box where a message is written. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { drafts } from "../lib/drafts.js";
import { type Drawn, hold } from "../lib/held-hooks.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/held-hooks.js")).heldHooks,
}));
vi.mock("../lib/back.js", () => ({
  useBack: () => undefined,
  useBackInHand: () => undefined,
}));

let isPhone = false;
vi.stubGlobal("window", {
  addEventListener: () => undefined,
  matchMedia: (what: string) => ({
    matches: isPhone && what.includes("max-width"),
  }),
});

const { Composer } = await import("./Composer.js");
const { ComposerMore } = await import("./ComposerMore.js");
const { EmojiPicker } = await import("./EmojiPicker.js");
const { MentionSuggestions } = await import("./MentionSuggestions.js");
const { UploadTray } = await import("./UploadTray.js");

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
  isPhone = false;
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

it("closes the picker with a second tap on the plus it came from", () => {
  isPhone = true;
  const { paste, find, elements } = open({
    uploads: { items: [], enabled: true },
  });
  paste("hi");
  type More = {
    open: boolean;
    onOpen: (open: boolean) => void;
    onEmoji: (at: object) => void;
  };
  const more = () =>
    find(({ type }) => type === ComposerMore).props as unknown as More;
  const isPicking = () => elements().some(({ type }) => type === EmojiPicker);
  more().onOpen(true);
  expect(more().open).toBe(true);
  more().onOpen(false);
  more().onEmoji({ dataset: { more: "" } });
  expect(isPicking()).toBe(true);
  more().onOpen(!more().open);
  expect([isPicking(), more().open]).toEqual([false, false]);
  more().onOpen(!more().open);
  expect(more().open).toBe(true);
});

it("gives way with its files and text only, and cuts off no list", () => {
  isPhone = true;
  const { paste, find, elements } = open({
    replyTo: { id: "m1", authorId: "0x1", authorName: "Ben" },
    members: [{ id: "0x1", name: "Ben", avatarColor: null }],
    uploads: { items: [{ key: "a" }], enabled: true },
  });
  paste("@b");
  const classes = (element: Drawn) =>
    ` ${element.props.className ?? ""} `.split(" ");
  const inside = (outer: Drawn): Drawn[] =>
    [outer.props.children].flat(9).flatMap((child) => {
      if (!child || typeof child !== "object" || !("props" in child)) return [];
      return [child as Drawn, ...inside(child as Drawn)];
    });
  const around = (is: (element: Drawn) => boolean) =>
    elements().filter((element) => inside(element).some(is));
  const isField = ({ type }: Drawn) => type === "textarea";
  const isSend = ({ props }: Drawn) => props["aria-label"] === "Send message";

  const files = around(({ type }) => type === UploadTray).at(-1)!;
  expect(classes(files)).toEqual(
    expect.arrayContaining(["min-h-0", "overflow-y-auto"]),
  );
  for (const part of around(isField)) {
    expect(classes(part)).not.toContain("shrink-0");
    expect(part.props.className).toMatch(/min-(?:h-0|h-\[46px\]|w-0)/);
  }
  // Whatever scrolls would cut off what opens in it, or take Send away.
  const lists = [MentionSuggestions, ComposerMore] as unknown[];
  for (const list of lists) find(({ type }) => type === list);
  for (const part of elements())
    if (classes(part).some((name) => name.startsWith("overflow-")))
      expect(
        inside(part).some((one) => lists.includes(one.type) || isSend(one)),
      ).toBe(false);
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

describe("a message whose files are still on their way up", () => {
  type File = {
    key: string;
    status: string;
    chosen?: string;
    originalTooLarge?: boolean;
  };
  const tray = (...items: File[]) => {
    const take = vi.fn(() => items.map(({ key }) => ({ id: key })));
    const is = (status: string) => items.some((i) => i.status === status);
    return {
      ...{ items, take, enabled: true, asking: is("asks") },
      ...{
        making: is("making"),
        uploading: is("uploading"),
        ready: is("done"),
      },
    };
  };
  const up = { key: "a", status: "uploading" };
  const done = { key: "a", status: "done" };
  const start = (...items: File[]) => {
    const more = { uploads: tray(...items), replyTo: null as object | null };
    // Each time it is drawn, it takes what is in there by then.
    const { field: box, find, layOut, box: area } = open(more);
    const field = () => box().props;
    const write = (text: string) => {
      area.value = text;
      field().onChange({ target: area, nativeEvent: {} });
      layOut();
    };
    return {
      write,
      field,
      sendButton: () =>
        find(({ props }) => props["aria-label"] === "Send message").props,
      says: () => find(({ props }) => props.role === "status").props.children,
      enter() {
        field().onKeyDown({
          ...{ key: "Enter", shiftKey: false, nativeEvent: {} },
          preventDefault: () => undefined,
        });
        layOut();
      },
      now(...items: File[]) {
        more.uploads = tray(...items);
        layOut();
      },
      reply(id: string) {
        more.replyTo = { id, authorId: "x", authorName: "x" };
        layOut();
      },
      layOut,
    };
  };

  it("goes out once they are up, with them and only once", () => {
    const { write, enter, now, layOut, field, says } = start(up);
    write("look");
    const before = says();
    enter();
    enter();
    expect(says()).not.toBe(before);
    expect(says()).toContain("To stop it, change the text or remove a file.");
    expect(onSend).not.toHaveBeenCalled();
    now(done);
    layOut();
    expect(onSend.mock.calls).toEqual([["look", [{ id: "a" }], true]]);
    expect(field().value).toBe("");
  });

  it("goes with the button as well, and without a word", () => {
    const { sendButton, now } = start(up);
    expect(sendButton().disabled).toBe(false);
    sendButton().onClick();
    now(done);
    expect(onSend.mock.calls).toEqual([["", [{ id: "a" }], true]]);
  });

  it("says that it goes out late only if it waited", () => {
    const { sendButton, enter, write } = start(done);
    sendButton().onClick({});
    write("look");
    enter();
    expect(onSend.mock.calls.map(([, , later]) => later as boolean)).toEqual([
      false,
      false,
    ]);
  });

  it("waits for all of them", () => {
    const other = { key: "b", status: "uploading" };
    const { enter, now } = start(up, other);
    enter();
    now(done, other);
    expect(onSend).not.toHaveBeenCalled();
    now(done, { ...other, status: "done" });
    expect(onSend).toHaveBeenCalledOnce();
  });

  it("stays if nobody sent it", () => {
    const { write, now } = start(up);
    write("look");
    now(done);
    expect(onSend).not.toHaveBeenCalled();
  });

  it("stays once someone typed on, even back to the same words", () => {
    const { write, enter, now } = start(up);
    write("look");
    enter();
    write("look!");
    write("look");
    now(done);
    expect(onSend).not.toHaveBeenCalled();
  });

  it("stays once a file was removed, added or failed", () => {
    for (const then of [
      [],
      [up, { key: "b", status: "uploading" }],
      [{ key: "a", status: "error" }],
    ]) {
      const { write, enter, now } = start(up);
      write("look");
      enter();
      now(...then);
      now(...then.map((file) => ({ ...file, status: "done" })));
      expect(onSend).not.toHaveBeenCalled();
    }
  });

  it("stays once it answers another message", () => {
    const { enter, reply, now } = start(up);
    enter();
    reply("m");
    now(done);
    expect(onSend).not.toHaveBeenCalled();
  });

  it("offers the original only for a file that gets smaller, and has one", () => {
    const says = (...files: Partial<File>[]) =>
      start(
        ...files.map((file, i) => ({ key: `${i}`, status: "making", ...file })),
      ).says() as string;
    const small = { chosen: "small" };
    const original = { chosen: "original" };
    const tooLarge = { ...small, originalTooLarge: true };
    expect(says(original)).toBe("You can send once the files are ready.");
    expect(says({})).toContain("smaller, or choose Original.");
    expect(says(small, original)).toContain("smaller, or choose Original.");
    expect(says(tooLarge)).toBe("You can send once the files are smaller.");
    expect(says(tooLarge, original)).toBe(
      "You can send once the files are smaller.",
    );
    expect(says(tooLarge, { ...small, status: "done" })).toBe(
      "You can send once the files are smaller.",
    );
  });

  it("can't go before a file is smaller, or with one that failed", () => {
    for (const status of ["making", "asks", "error"]) {
      const { sendButton, enter, now } = start(up, { key: "b", status });
      expect(sendButton().disabled).toBe(true);
      enter();
      now(done);
      expect(onSend).not.toHaveBeenCalled();
    }
  });
});

it("leaves Enter to a keyboard that puts words together, also in Safari", () => {
  const box = open({
    members: [{ id: "0x2", name: "Tom", avatarColor: "#fff", roleIds: [] }],
  });
  const press = (nativeEvent: object) =>
    box.field().props.onKeyDown({
      ...{ key: "Enter", shiftKey: false, nativeEvent },
      preventDefault: () => undefined,
    });
  box.paste("Hi @To");
  press({ isComposing: false, keyCode: 229 });
  expect(box.field().props.value).toBe("Hi @To");
  press({ isComposing: false, keyCode: 13 });
  expect(box.field().props.value).toContain("@Tom");
  expect(onSend).not.toHaveBeenCalled();
});
