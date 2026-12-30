// On a phone style.css makes a bar of Connect's apps, which comes with the
// chat's menu. Connect says nowhere how its sidebar is built, so this looks at
// that of the installed version: when it fails after an update, the bar needs
// another look on a phone.
import { ConnectSidebar } from "@powerhousedao/design-system/connect";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToString } from "react-dom/server";
import { expect, it } from "vitest";

const VOID = /^(?:img|input|br|hr)$/;

/** Each element of `html`, with those it is in, from the outside in. */
function elements(html: string): string[][] {
  const open: string[] = [];
  const all: string[][] = [];
  for (const [tag, closes, name] of html.matchAll(/<(\/?)(\w+)[^>]*>/g)) {
    if (closes) open.pop();
    else {
      all.push([...open, tag]);
      if (!VOID.test(name) && !tag.endsWith("/>")) open.push(tag);
    }
  }
  return all;
}

const sidebar = elements(
  renderToString(
    <ConnectSidebar
      address={undefined}
      onClickSettings={undefined}
      onLogin={undefined}
      onDisconnect={undefined}
      // From 6.3.17 on some have it as a row above the page on a phone.
      {...{ phone: "top", phoneTitle: "Team chat" }}
    >
      <a href="/d/calendar">Calendar</a>
    </ConnectSidebar>,
  ),
);

it("has Connect's apps in a <nav>, two below what is marked as its sidebar", () => {
  const path = sidebar.find((one) => one.at(-1)?.startsWith("<nav"))!;
  expect(path).toHaveLength(3);
  expect(path[0]).toContain("data-connect-sidebar");
  const app = sidebar.find((one) => one.at(-1)?.includes("/d/calendar"))!;
  expect(app.slice(0, -1)).toEqual(path);
});

it.runIf(sidebar[0][0].includes("data-phone"))(
  "finds the name of the open app beside them, by what it opens",
  () => {
    const name = sidebar.find(
      (one) => one.length === 3 && /<button.*aria-expanded/.test(one[2]),
    );
    expect(name?.[2]).toContain("Team chat");
  },
);

it("goes by marks that the chat sets", () => {
  const read = (file: string) =>
    readFileSync(join(import.meta.dirname, file), "utf8");
  const marks = read("../../style.css").matchAll(
    /\[(data-power-chat[\w-]*)\]/g,
  );
  const code =
    read("components/ServerScreen.tsx") +
    read("components/Shell.tsx") +
    read("lib/voice-bar.ts");
  for (const mark of new Set([...marks].map(([, name]) => name)))
    expect(code).toContain(`"${mark}"`);
});

it("lets nobody pull the page anew beside Reload or while a call runs", () => {
  const css = readFileSync(join(import.meta.dirname, "../../style.css"), "utf8")
    .replace(/\s+/g, " ")
    .match(/@media \(pointer: coarse\) \{ (.+?) \} \}/)?.[1];
  // Only downwards: a swipe from the side goes on working.
  expect(css).toBe(
    ":is([data-power-chat-reload], [data-power-chat-call]), " +
      ":is([data-power-chat-reload], [data-power-chat-call]) body { " +
      "overscroll-behavior-y: contain;",
  );
});
