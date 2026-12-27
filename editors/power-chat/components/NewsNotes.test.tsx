/** The notes on what is new elsewhere, drawn without a browser. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { News } from "../lib/news.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
}));
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });

const { NewsNotes } = await import("./NewsNotes.js");

const news: News = {
  place: "channel",
  serverId: "s1",
  channelId: "c1",
  messageId: "m1",
  name: "general",
  author: { id: "0xann", name: "Ann", color: null },
  text: "lunch?",
  mention: false,
  count: 1,
};
const draw = (more: { hidden?: boolean; isInCall?: boolean } = {}) =>
  renderToStaticMarkup(
    <NewsNotes
      notes={[news]}
      hideText={() => !!more.hidden}
      isUsed
      isInCall={!!more.isInCall}
      onOpen={() => undefined}
      onDismiss={() => undefined}
    />,
  );

it("says who, where and what, for screen readers too", () => {
  const html = draw();
  expect(html).toContain('role="log"');
  expect(html).toContain('aria-live="polite"');
  expect(html).toMatch(/Ann in #general.*lunch\?/);
});

it("tells neither who nor what where that is hidden", () => {
  const html = draw({ hidden: true });
  expect(html).toContain("New message in #general");
  expect(html).not.toMatch(/Ann|lunch/);
});

it("leaves a call's buttons free", () => {
  expect(draw()).toContain("top-[60px]");
  expect(draw({ isInCall: true })).toContain("top-[124px]");
});
