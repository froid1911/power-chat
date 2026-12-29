import { expect, it } from "vitest";
import { sceneOf } from "./sync-pace-run.js";

const drive = (id: string, preferredEditor: string) => ({
  header: { id, meta: { preferredEditor } },
});
const store = (selectedDriveId: string | undefined) =>
  ({
    selectedDriveId,
    drives: [
      drive("chat", "power-chat"),
      drive("cal", "calendar"),
      drive("issues", "workspace-app"),
      drive("office", "atelier-office"),
      drive("bills", ""),
    ],
  }) as never;
const used = (selected: string | undefined, hidden = false) => {
  const scene = sceneOf(store(selected), hidden);
  return ["chat", "cal", "issues", "office", "bills"].filter(scene.inUse);
};

it("counts the open drive as in use, unless its app has a stream of its own", () => {
  expect(used(undefined)).toEqual([]);
  expect(used("issues")).toEqual(["issues"]);
  expect(used("bills")).toEqual(["bills"]);
  expect(used("chat")).toEqual([]);
  expect(used("cal")).toEqual([]);
});

it("counts every drive as in use while Atelier is open: it reads several", () => {
  expect(used("office")).toEqual(["chat", "cal", "issues", "office", "bills"]);
});

it("knows nothing before Connect has its store", () => {
  expect(sceneOf(undefined, true).hidden).toBe(true);
  expect(sceneOf(undefined, false).inUse("chat")).toBe(false);
});
