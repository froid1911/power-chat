/** What the dialogs do with a key and a click, without a browser. */
import type { EffectCallback, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { ServerState } from "../lib/server.js";

/** What ends the effects that ran, in that order. */
const ends = vi.hoisted((): Array<() => void> => []);
// Drawn once, as on a server, but with the effects of what is drawn.
vi.mock("react", async (real) => {
  const run = (effect: EffectCallback) => {
    const end = effect();
    if (end) ends.push(end);
  };
  return {
    ...(await real<object>()),
    useEffect: run,
    useLayoutEffect: run,
    useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
  };
});
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => null,
  useRenownUrl: () => undefined,
}));
vi.mock("../lib/back.js", () => ({
  useBack: () => undefined,
  useBackInHand: () => undefined,
}));
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
vi.stubGlobal("document", { activeElement: null, querySelector: () => null });
const page = new EventTarget();
vi.stubGlobal("window", page);

const { Modal } = await import("./ui.js");
const { ProfileDialog, RenownProfileDialog } = await import("./Dialogs.js");
const { ServerSettings } = await import("./ServerSettings.js");

const draw = (what: ReactNode) => renderToStaticMarkup(what);
const press = (key: string) =>
  page.dispatchEvent(Object.assign(new Event("keydown"), { key }));
beforeEach(() => {
  while (ends.length > 0) ends.pop()?.();
});

it("closes only the dialog on top with one Escape", () => {
  const closed: string[] = [];
  draw(
    <Modal title="Settings" onClose={() => closed.push("settings")}>
      Channels
    </Modal>,
  );
  const below = ends.splice(0);
  draw(
    <Modal
      title="Who can see it"
      onClose={() => {
        closed.push("access");
        for (const end of ends.splice(0)) end();
      }}
    >
      Everyone
    </Modal>,
  );
  press("a");
  expect(closed).toEqual([]);
  press("Escape");
  expect(closed).toEqual(["access"]);
  press("Escape");
  expect(closed).toEqual(["access", "settings"]);
  for (const end of below) end();
  press("Escape");
  expect(closed).toHaveLength(2);
});

it("leaves what is below alone while the one on top can't be closed", () => {
  const close = vi.fn();
  draw(
    <Modal title="Settings" onClose={close}>
      Channels
    </Modal>,
  );
  draw(<Modal title="Welcome">Pick a name</Modal>);
  press("Escape");
  expect(close).not.toHaveBeenCalled();
});

/** A click on a label, or in a gap inside it, presses its first button. */
const BUTTON_IN_LABEL = /<label(?:(?!<\/label>).)*<button/s;

it("picks a color only with a click on it", () => {
  const nothing = () => undefined;
  const profile = draw(
    <ProfileDialog
      initialName="Ann"
      initialColor="#ffb547"
      firstRun
      onSave={nothing}
    />,
  );
  const ann = { id: "ann", name: "Ann", roleIds: [] };
  const state = {
    name: "Team",
    ownerId: "ann",
    members: [ann],
    roles: [{ id: "everyone", name: "everyone", permissions: [] }],
    categories: [],
    channels: [],
  } as unknown as ServerState;
  const settings = draw(
    <ServerSettings
      state={state}
      fallbackName="Team"
      me={{ id: "ann" } as never}
      api={{} as never}
      serverId="s1"
      driveId={null}
      checksIdentity
      features={null}
      onManage={() => Promise.resolve()}
      onOpenAccess={nothing}
      onAddChannel={nothing}
      onOpenMessage={nothing}
      back={null}
      onClose={nothing}
    />,
  );
  for (const html of [profile, settings]) {
    expect(html).toContain('role="radiogroup"');
    expect(html).not.toMatch(BUTTON_IN_LABEL);
  }
});

it("explains a piece of the address after a name, and no other brackets", () => {
  const profile = (name: string) =>
    draw(
      <RenownProfileDialog
        {...{ userId: "0xab12", name, color: "#ffb547", names: [] }}
        {...{ chosen: null, editUrl: null }}
        onChoose={() => Promise.resolve()}
        onClose={() => undefined}
      />,
    );
  expect(profile("Ann (ab12)")).toContain("already called “Ann”");
  expect(profile("Ann (0cab12)")).toContain("already called “Ann”");
  // The server adds and takes away only whole pairs of digits.
  expect(profile("Ann (12345)")).not.toContain("already called");
  expect(profile("Ann (added)")).not.toContain("already called");
});
