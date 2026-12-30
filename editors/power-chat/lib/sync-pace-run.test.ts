import { expect, it } from "vitest";
import { ASKS_ITSELF, sceneOf } from "./sync-pace-run.js";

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
      drive("bills", "billing"),
      drive("plain", ""),
    ],
  }) as never;
const used = (selected: string | undefined, hidden = false) => {
  const scene = sceneOf(store(selected), hidden);
  return ["chat", "cal", "issues", "office", "bills", "plain"].filter(
    scene.inUse,
  );
};

it("counts the open drive as in use, unless its app has a stream of its own", () => {
  expect(used(undefined)).toEqual([]);
  expect(used("issues")).toEqual(["issues"]);
  expect(used("plain")).toEqual(["plain"]);
  expect(used("chat")).toEqual([]);
  expect(used("cal")).toEqual([]);
});

it("counts every drive as in use while an app is open that reads several", () => {
  const all = ["chat", "cal", "issues", "office", "bills", "plain"];
  expect(used("office")).toEqual(all);
  expect(used("bills")).toEqual(all);
});

it("leaves an open drive alone whose app asks for its news itself", () => {
  const page = globalThis as { [ASKS_ITSELF]?: Set<string> };
  page[ASKS_ITSELF] = new Set(["issues"]);
  expect(used("issues")).toEqual([]);
  expect(used("office")).toContain("issues");
  page[ASKS_ITSELF].delete("issues");
  expect(used("issues")).toEqual(["issues"]);
  delete page[ASKS_ITSELF];
});

it("knows nothing before Connect has its store", () => {
  expect(sceneOf(undefined, true).hidden).toBe(true);
  expect(sceneOf(undefined, false).inUse("chat")).toBe(false);
});

it("never counts a drive as in use whose documents stay on the Switchboard", () => {
  const remote = (driveId: string, ...documentId: string[]) => ({
    meta: {
      name: driveId,
      collectionId: { driveId },
      channelConfig: { parameters: { url: `https://sb.example/graphql/r` } },
      filter: { documentId },
    },
  });
  const list = () => [
    remote(`issues`, `issues`),
    remote(`office`, `office`),
    remote(`bills`),
    // Someone else's choice of documents is still copied.
    remote(`plain`, `plain`, `one-more`),
  ];
  const reactorModule = { syncModule: { syncManager: { list } } };
  const served = (selected: string) =>
    [`chat`, `cal`, `issues`, `office`, `bills`, `plain`].filter(
      sceneOf(
        Object.assign(store(selected), {
          reactorClientModule: { reactorModule },
        }),
        false,
      ).inUse,
    );
  expect(served(`issues`)).toEqual([]);
  expect(served(`plain`)).toEqual([`plain`]);
  // Also while an app is open that reads several.
  const copied = [`chat`, `cal`, `bills`, `plain`];
  expect(served(`bills`)).toEqual(copied);
  expect(served(`office`)).toEqual(copied);
});
