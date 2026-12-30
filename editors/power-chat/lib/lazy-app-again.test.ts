/** What stands where the app didn't load, with hooks that work. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type Drawn, draw, nameOf } from "./test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./test-draw.js")).hooks,
}));
const { insteadOf } = await import("./lazy-app.js");

const Chat = () => null;
const offline = () => Promise.reject(new Error("offline"));
const load = vi.fn<() => Promise<{ default: typeof Chat }>>();
const reload = vi.fn<() => Promise<boolean>>();
const drive = (id: string) => ({ document: { header: { id } } });
const settled = () => new Promise((done) => setTimeout(done));

beforeEach(() => {
  load.mockReset().mockImplementation(offline);
  reload.mockReset().mockResolvedValue(true);
});
afterEach(() => vi.unstubAllGlobals());

function shown() {
  const view = draw(insteadOf(load, reload), drive("a"));
  const button = () => view.find(({ type }) => type === "button") as Drawn;
  const press = () => (button().props.onClick as () => void)();
  return { view, button, press, names: () => view.now().map(nameOf) };
}

it("shows the app in its place where it loads now", async () => {
  const { press, button, names, view } = shown();
  // Nobody asked for it yet.
  expect(load).not.toHaveBeenCalled();
  load.mockResolvedValue({ default: Chat });
  press();
  expect(button().props.disabled).toBe(true);
  await settled();
  expect(names()).toEqual(["Chat"]);
  expect(view.now()[0].props).toEqual(drive("a"));
  expect(reload).not.toHaveBeenCalled();
});

it("loads the page anew only where the app fails again", async () => {
  const { press, button } = shown();
  press();
  await settled();
  expect(load).toHaveBeenCalledOnce();
  expect(reload).toHaveBeenCalledOnce();
  // The page is about to go.
  expect(button().props.disabled).toBe(true);
});

it("stays, and can be tried again, where the page wouldn't load either", async () => {
  reload.mockResolvedValue(false);
  const { press, button } = shown();
  press();
  await settled();
  expect(button().props.disabled).toBe(false);
  expect(button().props.children).toBe("Try again");
});

it("asks the page's server before it leaves the page", async () => {
  const leave = vi.fn();
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("location", { href: "https://x.example/", reload: leave });
  const answer = vi.fn(() => Promise.resolve({ ok: false }));
  vi.stubGlobal("fetch", answer);
  const view = draw(insteadOf(load), drive("a"));
  const press = async () => {
    const button = view.find(({ type }) => type === "button") as Drawn;
    (button.props.onClick as () => void)();
    await settled();
  };
  await press();
  expect(answer).toHaveBeenCalledOnce();
  expect(leave).not.toHaveBeenCalled();
  answer.mockResolvedValue({ ok: true });
  await press();
  expect(leave).toHaveBeenCalledOnce();
});

it("tries again by itself for another chat, once, and never loads the page anew for it", async () => {
  const { view, names, button } = shown();
  view.change(drive("a"));
  expect(load).not.toHaveBeenCalled();
  view.change(drive("b"));
  await settled();
  view.change(drive("b"));
  expect(load).toHaveBeenCalledOnce();
  expect(button().props.disabled).toBe(false);
  load.mockResolvedValue({ default: Chat });
  view.change(drive("c"));
  await settled();
  expect(names()).toEqual(["Chat"]);
  expect(reload).not.toHaveBeenCalled();
});
