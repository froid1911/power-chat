/** The small bar of a call, on a page that is as small as a test needs it. */
import { afterAll, beforeEach, expect, it, vi } from "vitest";

const call = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const store = {
    state: {} as Record<string, unknown>,
    set(change: Record<string, unknown>) {
      store.state = { ...store.state, ...change };
      for (const listener of listeners) listener();
    },
    voice: {
      get: () => store.state,
      subscribe: (listener: () => void) => void listeners.add(listener),
      setRoute: vi.fn(),
      setCamera: vi.fn(),
      setScreen: vi.fn(),
      retry: vi.fn(),
      leave: vi.fn(),
    },
  };
  return store;
});
vi.mock("./voice.js", () => ({ voice: call.voice }));
vi.mock("./calls.js", () => ({ calls: { want: vi.fn() }, isIn: () => false }));
vi.mock("./use-sound.js", () => ({ playRoomSound: vi.fn() }));
vi.mock("./call-watch.js", () => ({ callWarnings: () => [] }));

class FakeElement {
  static focused: FakeElement | null = null;
  /** Whether they are using the keyboard. */
  static keyboard = true;
  constructor(readonly tag = "div") {}
  children: FakeElement[] = [];
  parent: FakeElement | null = null;
  textContent = "";
  style = {};
  dataset: Record<string, string> = {};
  click = () => undefined as void;
  setAttribute = () => undefined;
  addEventListener = (_type: string, click: () => void) => {
    this.click = click;
  };
  append = (...all: FakeElement[]) => {
    for (const each of all) each.parent = this;
    this.children.push(...all);
  };
  remove = () => {
    if (this.all().includes(FakeElement.focused!)) FakeElement.focused = null;
    this.parent?.children.splice(this.parent.children.indexOf(this), 1);
  };
  focus = () => (FakeElement.focused = this);
  all = (): FakeElement[] => [
    this,
    ...this.children.flatMap((child) => child.all()),
  ];
  querySelector = (selector: string) => {
    const [, name] = /^\[data-button="(.+)"\]$/.exec(selector) ?? [];
    return this.all().find((each) =>
      selector === ":focus-visible"
        ? FakeElement.keyboard && each === FakeElement.focused
        : each.dataset.button === name,
    );
  };
}
const body = new FakeElement();
const marks = new Set<string>();
vi.stubGlobal("document", {
  body,
  documentElement: {
    toggleAttribute: (name: string, on: boolean) =>
      on ? marks.add(name) : marks.delete(name),
  },
  createElement: (tag: string) => new FakeElement(tag),
});
await import("./voice-bar.js");
afterAll(() => vi.unstubAllGlobals());

const buttons = () => body.all().filter((each) => each.tag === "button");
const names = () => buttons().map((each) => each.textContent);
const press = (name: string) => {
  const button = buttons().find((each) => each.textContent === name)!;
  button.focus();
  button.click();
};
const route = (id: string) => ({ id, name: id, kind: "headset" });
const inCall = {
  phase: "connected",
  target: { serverId: "s", channelId: "c", channelName: "c", serverName: "S" },
  canTalk: true,
  camera: false,
  screen: false,
  routes: ["Speaker", "Ear", "Headset"].map(route),
  route: route("Speaker"),
};

beforeEach(() => {
  FakeElement.keyboard = true;
  FakeElement.focused = null;
  call.set({ phase: "idle" });
  call.set(inCall);
});

it("shows the places to play a call only until it is over", () => {
  press("Speaker");
  expect(names()).toContain("Headset");
  call.set({ phase: "idle" });
  expect(names()).toEqual([]);
  call.set(inCall);
  expect(names()).toContain("Speaker");
  expect(names()).not.toContain("Headset");
});

it("keeps the keyboard on the button that was pressed", () => {
  const mute = names()[1];
  press(mute);
  expect(names()[1]).not.toBe(mute);
  expect(buttons()).toContain(FakeElement.focused);
  expect(FakeElement.focused?.textContent).toBe(names()[1]);
  // One that is gone hands it to no other: the next key could end the call.
  call.set({ camera: true });
  press("Stop video");
  call.set({ camera: false });
  expect(FakeElement.focused).toBeNull();
});

it("leaves the keyboard alone after a click, so that Space talks", () => {
  FakeElement.keyboard = false;
  press(names()[1]);
  expect(FakeElement.focused).toBeNull();
});

it("says for as long as a call runs that the page may not be pulled anew", () => {
  expect([...marks]).toEqual(["data-power-chat-call"]);
  call.set({ phase: "reconnecting" });
  expect(marks.size).toBe(1);
  call.set({ phase: "idle" });
  expect(marks.size).toBe(0);
  call.set({ phase: "connecting" });
  expect(marks.size).toBe(1);
  call.set({ phase: "failed" });
  expect(marks.size).toBe(0);
});
