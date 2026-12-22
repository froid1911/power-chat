import { expect, it, vi } from "vitest";
import { createAudioSettings } from "./audio-settings.js";

it("starts with the mic off and the headphones on", () => {
  expect(createAudioSettings().get()).toEqual({ muted: true, deafened: false });
});

it("keeps both when the chat closes and opens again", () => {
  const settings = createAudioSettings();
  const chat = vi.fn();
  const close = settings.subscribe(chat);
  settings.set({ muted: false });
  settings.set({ deafened: true });
  expect(chat).toHaveBeenCalledTimes(2);
  // Another drive: the chat is gone, the settings aren't.
  close();
  expect(settings.get()).toEqual({ muted: false, deafened: true });
  settings.set({ muted: true });
  expect(chat).toHaveBeenCalledTimes(2);
});
