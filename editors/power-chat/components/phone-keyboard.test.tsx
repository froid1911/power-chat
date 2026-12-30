/** A phone's keyboard comes and goes: what stays in sight, and how to reload. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { draw } from "../lib/test-draw.js";

const call = vi.hoisted(() => ({ phase: "idle" }));
const loads = vi.hoisted(() => vi.fn<() => Promise<boolean>>());
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
vi.mock("../lib/voice.js", () => ({
  voice: { get: () => call, subscribe: () => () => undefined },
}));
vi.mock("../lib/page-loads.js", () => ({ pageLoads: loads }));
vi.mock("../lib/back.js", () => ({
  useBack: () => undefined,
  useBackInHand: () => undefined,
}));
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => null,
  useRenownUrl: () => undefined,
}));

const view = Object.assign(new EventTarget(), {
  ...{ innerWidth: 411, innerHeight: 578 },
});
const reload = vi.fn();
let phone = true;
beforeEach(() => {
  phone = true;
  call.phase = "idle";
  reload.mockClear();
  vi.stubGlobal("window", view);
  vi.stubGlobal("document", new EventTarget());
  vi.stubGlobal("location", { reload });
  vi.stubGlobal("matchMedia", () => ({ matches: phone }));
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  vi.stubGlobal("HTMLElement", class {});
  vi.stubGlobal(
    "DOMRect",
    class {
      left: number;
      top: number;
      right: number;
      bottom: number;
      constructor(x: number, y: number) {
        [this.left, this.right, this.top, this.bottom] = [x, x, y, y];
      }
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

const { MessageMenu } = await import("./MessageMenu.js");
const { placePopover } = await import("./EmojiPicker.js");
const { ProfileDialog, RenownProfileDialog } = await import("./Dialogs.js");
const { unsaved } = await import("../lib/unsaved.js");
const { drafts, replies } = await import("../lib/drafts.js");
const { placeList } = await import("./MentionSuggestions.js");
const nothing = () => undefined;

it("keeps the menu of a message beside it when the keyboard goes", () => {
  Object.assign(view, { innerHeight: 578 });
  let top = 300;
  const message = { getBoundingClientRect: () => ({ top }) };
  const onClose = vi.fn();
  const menu = draw(
    MessageMenu,
    {
      ...{ at: { x: 40, y: 310 }, onReact: nothing, onAddReaction: nothing },
      ...{ onReply: nothing, onCopyHtml: nothing, onCopyLink: nothing },
      onClose,
    },
    () => ({
      getBoundingClientRect: () => ({ width: 216, height: 200 }),
      querySelector: () => null,
      contains: () => false,
      closest: () => message,
    }),
  );
  const at = () =>
    (menu.find(({ props }) => props.role === "menu")!.props.style as object) ??
    {};
  expect(at()).toEqual({ top: 310, left: 40 });
  // The list ends 288 pixels further down again, and its messages with it.
  Object.assign(view, { innerHeight: 866 });
  top += 288;
  view.dispatchEvent(new Event("resize"));
  expect(onClose).not.toHaveBeenCalled();
  expect(at()).toEqual({ top: 598, left: 40 });
  menu.end();
});

it("puts the emoji over the keyboard, also for a message that is under it", () => {
  Object.assign(view, { innerHeight: 578 });
  const { top, height } = placePopover({ x: 40, y: 700 }, "left", 372, 404);
  expect(top + height).toBeLessThanOrEqual(578);
});

const profile = (
  dialog = draw(RenownProfileDialog, {
    ...{ userId: "0xab12", name: "Ann", color: "#ffb547", names: [] },
    ...{ chosen: null, editUrl: null, onChoose: nothing, onClose: nothing },
  }),
) => {
  const field = dialog.find(
    ({ type }) => typeof type === "function" && type.name === "ReloadField",
  )!;
  return draw(field.type, field.props);
};
const texts = (field: ReturnType<typeof profile>) =>
  field.now().map(({ props }) => props.children);
const press = (field: ReturnType<typeof profile>) =>
  (field.find(({ props }) => !!props.onClick)!.props.onClick as () => void)();
const LOST =
  "Files that wait to be sent and changes you haven't saved are lost.";
const REPLY =
  "A reply you began forgets which message it answers. Text you haven't sent is kept.";
const rest = () => new Promise((done) => setTimeout(done, 0));

it("reloads from one's own settings on a phone, where nothing else does", async () => {
  loads.mockResolvedValueOnce(true);
  const field = profile();
  expect(texts(field)).toContain("Reload");
  press(field);
  await rest();
  expect(reload).toHaveBeenCalledOnce();
  phone = false;
  expect(texts(profile())).toEqual([]);
});

it("stays with the page when there is no other one, and says so", async () => {
  loads.mockResolvedValueOnce(false);
  const field = profile();
  press(field);
  await rest();
  expect(reload).not.toHaveBeenCalled();
  expect(texts(field)).toContain(
    "This couldn't be loaded. Look at your connection, and try again.",
  );
  expect(texts(field)).toContain("Reload");
});

it("says that it ends a call, also one that began meanwhile", async () => {
  loads.mockResolvedValue(true);
  const field = profile();
  press(field);
  call.phase = "connected";
  await rest();
  expect(reload).not.toHaveBeenCalled();
  expect(texts(field)).toContain("This takes you out of your call.");
  press(field);
  await rest();
  expect(reload).toHaveBeenCalledOnce();
});

it("keeps the page of somebody who closed the profile meanwhile", async () => {
  loads.mockResolvedValue(true);
  call.phase = "connected";
  const field = profile();
  press(field);
  field.end();
  await rest();
  expect(reload).not.toHaveBeenCalled();
});

it("says that something is lost, also what began meanwhile", async () => {
  loads.mockResolvedValue(true);
  const field = profile();
  press(field);
  const sent = unsaved.hold();
  await rest();
  expect(reload).not.toHaveBeenCalled();
  expect(texts(field)).toContain(LOST);
  loads.mockResolvedValueOnce(false);
  press(field);
  await rest();
  expect(texts(field)).toContain(
    `This couldn't be loaded. Look at your connection, and try again. ${LOST}`,
  );
  press(field);
  await rest();
  expect(reload).toHaveBeenCalledOnce();
  sent();
});

it("says that a guest's profile isn't saved yet, for as long as that is so", () => {
  const dialog = draw(ProfileDialog, {
    ...{ initialName: "Ann", initialColor: "#ffb547", firstRun: false },
    ...{ onSave: nothing, onClose: nothing },
  });
  const field = profile(dialog);
  const told = vi.fn();
  const stop = unsaved.subscribe(told);
  const name = (value: string) =>
    (
      dialog.find(({ props }) => props.placeholder === "Ada Lovelace")!.props
        .onChange as (e: object) => void
    )({ target: { value } });
  const set = (part: string, to: string) =>
    (
      dialog.find(
        ({ type }) => typeof type === "function" && type.name === part,
      )!.props.onChange as (to: string) => void
    )(to);
  const changes = [
    [() => name("Anna"), () => name("Ann")],
    [() => set("Swatches", "#3dd6c4"), () => set("Swatches", "#ffb547")],
    [() => set("ClockField", "24h"), () => set("ClockField", "auto")],
  ];
  for (const [change, back] of changes) {
    told.mockClear();
    change();
    expect(told).toHaveBeenCalledOnce();
    expect(texts(field)).toContain(LOST);
    back();
    expect(told).toHaveBeenCalledTimes(2);
    expect(texts(field)).not.toContain(LOST);
  }
  name("Anna");
  dialog.end();
  expect(unsaved.any()).toBe(false);
  stop();
});

it("says what becomes of a reply that was begun in another channel", async () => {
  loads.mockResolvedValue(true);
  const field = profile();
  expect(texts(field)).not.toContain(REPLY);
  press(field);
  drafts.set("me|other", "Yes");
  replies.set("me|other", { id: "m1" } as never);
  await rest();
  expect(reload).not.toHaveBeenCalled();
  expect(texts(field)).toContain(REPLY);
  press(field);
  await rest();
  expect(reload).toHaveBeenCalledOnce();
  drafts.set("me|other", "");
  expect(texts(profile())).not.toContain(REPLY);
});

it("says also of a reply that began meanwhile, before it has text", async () => {
  loads.mockResolvedValue(true);
  const field = profile();
  press(field);
  const dropped = unsaved.hold("reply");
  await rest();
  expect(reload).not.toHaveBeenCalled();
  expect(texts(field)).toContain(REPLY);
  const sent = unsaved.hold();
  expect(texts(field)).toContain(`${LOST} ${REPLY}`);
  sent();
  dropped();
  expect(texts(field)).not.toContain(REPLY);
});

it("keeps the names for an @ on the page, and off the text", () => {
  // Room enough: right over the composer.
  const roomy = { page: 0, composer: 478, text: 726, height: 425 };
  expect(placeList(roomy)).toEqual({ end: 470, most: 462 });
  // Over the reply and the files, as far as it needs.
  const less = { page: 0, composer: 256, text: 504, height: 318 };
  expect(placeList(less)).toEqual({ end: 326, most: 318 });
  // Then it scrolls.
  const least = { page: 0, composer: 56, text: 256, height: 318 };
  expect(placeList(least)).toEqual({ end: 248, most: 240 });
});
