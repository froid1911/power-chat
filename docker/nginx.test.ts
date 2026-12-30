/** Which settings of the web server an address gets, for each base path. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (name: string) =>
  readFileSync(new URL(name, import.meta.url), "utf8");

const NAMES = ["PORT", "PH_CONNECT_BASE_PATH", "PH_CONNECT_BASE_PREFIX"];

/** The settings with the values that the start script gives them. */
function locations(base: string) {
  const start = read("connect-entrypoint.sh").split("envsubst")[0];
  const show = NAMES.map((name) => `echo "$${name}"`).join("\n");
  const values = execFileSync("sh", ["-c", `${start}\n${show}`], {
    env: { PORT: "3001", PH_CONNECT_BASE_PATH: base },
    encoding: "utf8",
  }).split("\n");
  const conf = NAMES.reduce(
    (text, name, at) => text.replaceAll(`\${${name}}`, values[at]),
    read("nginx.conf"),
  );
  return [...conf.matchAll(/location (?:([=~]) )?(\S+) \{/g)].map(
    ([, how = "", path]) => ({ how, path }),
  );
}

/** As nginx chooses: the same, a pattern, then the longest beginning. */
function chosen(base: string, address: string) {
  const all = locations(base);
  const found =
    all.find(({ how, path }) => how === "=" && path === address) ??
    all.find(
      ({ how, path }) => how === "~" && new RegExp(path).test(address),
    ) ??
    all
      .filter(({ how, path }) => how === "" && address.startsWith(path))
      .sort((a, b) => b.path.length - a.path.length)[0];
  return found && `${found.how}${found.path}`;
}

it.each([
  { base: "/", under: "" },
  { base: "/chat", under: "/chat" },
  { base: "/chat/", under: "/chat" },
])("knows assets, fonts and the worker under $base", ({ base, under }) => {
  const at = (path: string) => chosen(base, under + path);
  expect(at("/assets/index-BcAoPhTi.js")).toBe(`${under}/assets/`);
  expect(at("/fonts/inter.woff2")).toBe(`${under}/fonts/`);
  expect(at("/service-worker.js")).toBe(`=${under}/service-worker.js`);
  expect(at("/manifest.webmanifest")).toMatch(/^~/);
  // Pages of the app, and files deeper down, go on as before.
  for (const path of ["/", "/index.html", "/d/our-team", "/__vendor__/a.js"]) {
    expect(at(path)).toBe(base);
  }
  expect(chosen(base, "/health")).toBe("/health");
});
