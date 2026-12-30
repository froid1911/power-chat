/** Where the keyboard goes on once a bot was stopped, without a browser. */
import { beforeEach, expect, it, vi } from "vitest";
import type { BotWork } from "../lib/api.js";
import { type Drawn, draw, nameOf } from "../lib/test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
vi.mock("../lib/back.js", () => ({ useBackInHand: () => undefined }));

type Spot = { is: string; focus: () => void };
const body = { is: "nowhere", focus: () => undefined };
let page: EventTarget & { activeElement: Spot; body: Spot };
beforeEach(() => {
  page = Object.assign(new EventTarget(), { activeElement: body, body });
  vi.stubGlobal("document", page);
});

const { BotWorkLine } = await import("./BotWorkLine.js");

const work = (runId: string) =>
  ({ runId, botId: runId, state: "THINKING" }) as BotWork;
const spot = (is: string): Spot => {
  const made = { is, focus: () => void (page.activeElement = made) };
  return made;
};
const labelOf = ({ props }: Drawn) =>
  (props["aria-label"] ?? props.role ?? props.children) as string;

/** The line, with the list of bots to stop open and the first one in hand. */
function opened() {
  const stop = spot("Stop Ada");
  const line = draw(
    BotWorkLine,
    {
      ...{ works: [work("Ada"), work("Bob")], nameOf: (id: string) => id },
      ...{ mayStop: () => true, onStop: () => new Promise(() => undefined) },
    },
    (element) => spot(labelOf(element)),
  );
  const press = (label: string, on: Spot, list?: Spot) => {
    on.focus();
    const button = line.find((each) => labelOf(each) === label)!;
    const currentTarget = Object.assign(on, { closest: () => list ?? null });
    (button.props.onClick as (e: object) => void)({ currentTarget });
  };
  press("Stop…", spot("Stop…"));
  const { type, props } = line.find((each) => nameOf(each) === "Several")!;
  const dialog = Object.assign(spot("Stop a bot"), {
    querySelector: () => stop,
    contains: (at: Spot) => at === dialog || at === stop,
  });
  const list = draw(type, props, () => dialog);
  expect(page.activeElement.is).toBe("Stop Ada");
  return { line, list, press, stop, dialog };
}

it("goes back to what opened the list", () => {
  const { line, list } = opened();
  page.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
  expect(line.find((each) => nameOf(each) === "Several")).toBeUndefined();
  list.end();
  line.now();
  expect(page.activeElement.is).toBe("Stop…");
});

it("stays in the list, on no other Stop, and then on the line", () => {
  const { line, list, press, stop, dialog } = opened();
  press("Stop Ada", stop, dialog);
  expect(page.activeElement.is).toBe("Stop a bot");
  list.end();
  line.change({ works: [work("Bob")] });
  expect(page.activeElement.is).toBe("status");
});

it("leaves the keyboard to what was chosen meanwhile", () => {
  const { line, list } = opened();
  spot("Message").focus();
  list.end();
  line.change({ works: [work("Bob")] });
  expect(page.activeElement.is).toBe("Message");
});
