import { expect, it } from "vitest";
import { cache } from "../core/cache.js";
import { PASS_MS, passFor, viewingOf } from "./passes.js";

const viewing = {
  messageId: "m",
  fileId: "f",
  address: "0xme",
  claimed: "0xme",
};

it("says who may watch what, for a few hours", () => {
  const pass = passFor(viewing, 1000);
  expect(viewingOf(pass, 1000 + PASS_MS - 1)).toEqual(viewing);
  expect(viewingOf(pass, 1000 + PASS_MS)).toBeNull();
  const guest = { ...viewing, address: undefined };
  expect(viewingOf(passFor(guest))).toEqual(guest);
});

it("takes no pass that someone made or changed", () => {
  const [text, seal] = passFor(viewing).split(".");
  const other = passFor({ ...viewing, fileId: "g" }).split(".")[0];
  for (const pass of ["", ".", text, `${text}.`, `${other}.${seal}`, "a.b.c"])
    expect(viewingOf(pass)).toBeNull();
});

it("takes no pass from before a restart", () => {
  const pass = passFor(viewing);
  cache().passKey = undefined;
  expect(viewingOf(pass)).toBeNull();
});
