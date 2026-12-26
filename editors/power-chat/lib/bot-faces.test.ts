import { expect, it } from "vitest";
import type { BotFace } from "./api.js";
import { BotFaces, peopleAmong } from "./bot-faces.js";

const face = (more: Partial<BotFace> = {}) =>
  ({ id: "bot:1", name: "Ada", picture: null, ...more }) as BotFace;

it("tells the pictures, and only those that load nothing from elsewhere", async () => {
  let said = [face({ picture: "https://elsewhere.example/x.png" })];
  const faces = new BotFaces(() => Promise.resolve(said));
  expect(faces.pictureOf("bot:1")).toBeUndefined();
  await faces.look("s");
  expect(faces.pictureOf("bot:1")).toBeNull();
  said = [face({ picture: "data:image/png;base64,AAAA" })];
  await faces.look("s");
  expect(faces.pictureOf("bot:1")).toBe("data:image/png;base64,AAAA");
});

it("stays the same until something about them changes, or without an answer", async () => {
  let answer: () => Promise<BotFace[]> = () => Promise.resolve([face()]);
  const faces = new BotFaces(() => answer());
  let drawn = 0;
  faces.subscribe(() => drawn++);
  await faces.look("s");
  const before = faces.known();
  await faces.look("s");
  answer = () => Promise.reject(new Error("away"));
  await faces.look("s");
  expect(faces.known()).toBe(before);
  expect(drawn).toBe(1);
  answer = () => Promise.resolve([]);
  await faces.look("s");
  expect(faces.known().size).toBe(0);
});

it("isn't undone by a slower answer", async () => {
  const waiting: Array<(faces: BotFace[]) => void> = [];
  const faces = new BotFaces(
    () => new Promise((resolve) => void waiting.push(resolve)),
  );
  const first = faces.look("s");
  const second = faces.look("s");
  waiting[1]([face({ name: "New" })]);
  waiting[0]([face({ name: "Old" })]);
  await Promise.all([first, second]);
  expect(faces.known().get("bot:1")?.name).toBe("New");
});

it("leaves people", () => {
  expect(peopleAmong([{ id: "0x1" }, { id: "bot:1" }])).toEqual([
    { id: "0x1" },
  ]);
});
