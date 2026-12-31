/** What a new channel is called, and what is said when it can't be made. */
import { expect, it, vi } from "vitest";
import type { ServerState } from "../lib/server.js";
import { draw, nameOf } from "../lib/test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
vi.stubGlobal("window", new EventTarget());
const { CreateChannelDialog } = await import("./Dialogs.js");

const open = (onCreate: (input: { name: string }) => Promise<void>) => {
  const dialog = draw(CreateChannelDialog, {
    state: { categories: [], members: [] } as unknown as ServerState,
    ...{ meId: "ann", categoryId: null, hasVoice: false },
    ...{ onCreate, onClose: () => undefined },
  });
  const button = () =>
    dialog.find((each) => nameOf(each) === "PrimaryButton")!.props;
  return {
    button,
    says: (words: string) =>
      !!dialog.find(({ props }) => props.children === words),
    name: (value: string) =>
      (
        dialog.find(({ props }) => props.maxLength === 100)!.props.onChange as (
          e: object,
        ) => void
      )({ target: { value } }),
    async submit() {
      const { onSubmit } = dialog.find(({ type }) => type === "form")!.props;
      (onSubmit as (e: object) => void)({ preventDefault: () => undefined });
      await new Promise((done) => setTimeout(done, 0));
    },
  };
};

it.each([
  ["हिन्दी चैनल", "हिन्दी-चैनल"],
  ["ข่าวทีมนี้", "ข่าวทีมนี้"],
  ["தமிழ் குழு", "தமிழ்-குழு"],
  ["Cafe\u0301 & Co!", "caf\u00e9--co"],
  ["İstanbul", "istanbul"],
  ["Love \u2764\ufe0f 2_go", "love--2_go"],
])("calls a channel %s in its own script", async (typed, saved) => {
  const onCreate = vi.fn(() => Promise.resolve());
  const dialog = open(onCreate);
  dialog.name(typed);
  await dialog.submit();
  expect(onCreate).toHaveBeenCalledWith(
    expect.objectContaining({ name: saved }),
  );
});

it("takes no name of which nothing can be seen", () => {
  const dialog = open(() => Promise.resolve());
  dialog.name("\u2764\ufe0f");
  expect(dialog.button().disabled).toBe(true);
});

it("takes back what went wrong while it tries again", async () => {
  const onCreate = vi
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(new Error("You are offline."))
    .mockReturnValue(new Promise(() => undefined));
  const dialog = open(onCreate);
  dialog.name("news");
  await dialog.submit();
  expect(dialog.says("You are offline.")).toBe(true);
  await dialog.submit();
  expect(dialog.button().children).toBe("Creating…");
  expect(dialog.says("You are offline.")).toBe(false);
});
