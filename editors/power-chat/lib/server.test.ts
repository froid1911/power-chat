import { expect, it } from "vitest";
import {
  type ServerState,
  visibleCategories,
  visibleChannels,
} from "./server.js";

const channel = (id: string, kind: string, categoryId: string) => ({
  id,
  kind,
  categoryId,
  private: false,
});
const state = {
  members: [],
  roles: [],
  categories: ["text", "voice", "mixed", "empty"].map((id) => ({ id })),
  channels: [
    channel("general", "TEXT", "text"),
    channel("lounge", "VOICE", "voice"),
    channel("news", "ANNOUNCEMENT", "mixed"),
    channel("standup", "VOICE", "mixed"),
  ],
} as unknown as ServerState;
const ids = (list: Array<{ id: string }>) => list.map((item) => item.id);

it("shows voice channels only where there is a voice server", () => {
  expect(ids(visibleChannels(state, "me", true))).toHaveLength(4);
  expect(ids(visibleChannels(state, "me", false))).toEqual(["general", "news"]);
});

it("leaves out a heading with nothing but hidden channels under it", () => {
  expect(ids(visibleCategories(state, true))).toHaveLength(4);
  // An empty one is somebody's new category, not a hidden one.
  expect(ids(visibleCategories(state, false))).toEqual([
    "text",
    "mixed",
    "empty",
  ]);
});
