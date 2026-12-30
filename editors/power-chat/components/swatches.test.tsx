/** The colors to choose from, wherever they are offered. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { ServerState } from "../lib/server.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
}));
vi.mock("../lib/back.js", () => ({
  useBack: () => undefined,
  useBackInHand: () => undefined,
}));
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
vi.stubGlobal("document", { activeElement: null, documentElement: {} });

const { ProfileDialog } = await import("./Dialogs.js");
const { ServerSettings } = await import("./ServerSettings.js");

/** A click on a label is a click on the first button in it. */
const labels = (html: string) => html.match(/<label.*?<\/label>/gs) ?? [];

it("aren't in a label, so that a click beside them chooses none", () => {
  const profile = renderToStaticMarkup(
    <ProfileDialog
      initialName="Ada"
      initialColor="#ffb547"
      firstRun
      onSave={() => undefined}
    />,
  );
  const server = renderToStaticMarkup(
    <ServerSettings
      state={
        {
          name: "Team",
          members: [],
          channels: [],
          roles: [],
        } as unknown as ServerState
      }
      fallbackName="Team"
      me={{ id: "0x1", name: "Ada" } as never}
      api={{} as never}
      serverId="s1"
      driveId={null}
      checksIdentity
      features={null}
      onManage={() => Promise.resolve()}
      onOpenAccess={() => undefined}
      onAddChannel={() => undefined}
      onOpenMessage={() => undefined}
      back={null}
      onClose={() => undefined}
    />,
  );
  for (const html of [profile, server]) {
    expect(html).toContain('role="radiogroup"');
    expect(labels(html).length).toBeGreaterThan(0);
    expect(labels(html).join("")).not.toContain('role="radio');
  }
});
