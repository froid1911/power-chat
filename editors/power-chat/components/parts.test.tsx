/** What stands in for a part that didn't load, drawn without a browser. */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("./later.js", () => ({
  later:
    (_load: unknown, instead: (props: object, failed: boolean) => ReactNode) =>
    (props: object) =>
      instead(props, true),
}));
const goesBack = vi.hoisted(() => vi.fn());
vi.mock("../lib/back.js", () => ({
  useBack: goesBack,
  useBackInHand: () => undefined,
}));
vi.stubGlobal("document", { activeElement: null });

const { BotTaskRoom } = await import("./parts.js");

it("can be closed where the room of a task should be", () => {
  const onClose = vi.fn();
  const html = renderToStaticMarkup(
    <BotTaskRoom
      taskId="r1"
      who={{ name: "Tom", former: [], others: [] }}
      colorOf={() => null}
      onClose={onClose}
      onJump={() => undefined}
    />,
  );
  expect(html).toContain("This couldn&#x27;t be loaded.");
  expect(html).toContain('aria-label="Close"');
  const [open, close] = goesBack.mock.lastCall as [boolean, () => void];
  expect(open).toBe(true);
  close();
  expect(onClose).toHaveBeenCalledOnce();
});
