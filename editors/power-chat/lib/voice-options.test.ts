import { describe, expect, it } from "vitest";
import { createVoiceOptions, isPhone } from "./voice-options.js";

const storage = (value: string | null = null) => ({
  value,
  getItem() {
    return this.value;
  },
  setItem(_key: string, next: string) {
    this.value = next;
  },
});

describe("the microphone's options", () => {
  it("guard against echo on phones, and against noise on computers", () => {
    expect(createVoiceOptions(true).get()).toMatchObject({
      guard: true,
      denoise: false,
    });
    expect(createVoiceOptions(false).get()).toMatchObject({
      guard: false,
      denoise: true,
    });
  });

  it("are kept on the device", () => {
    const kept = storage();
    createVoiceOptions(true, kept).set({ guard: false });
    expect(createVoiceOptions(true, kept).get().guard).toBe(false);
    createVoiceOptions(false, kept).set({ denoise: false });
    expect(createVoiceOptions(false, kept).get().denoise).toBe(false);
  });

  it("don't mind a broken or missing storage", () => {
    for (const broken of ["{", "null", "3"]) {
      expect(createVoiceOptions(true, storage(broken)).get().guard).toBe(true);
    }
    const full = {
      getItem: () => null,
      setItem: () => {
        throw new Error("full");
      },
    };
    const options = createVoiceOptions(true, full);
    options.set({ guard: false });
    expect(options.get().guard).toBe(false);
  });

  it("know a phone, also an iPad that says it is a Mac", () => {
    const nav = (userAgent: string, maxTouchPoints = 0) => ({
      userAgent,
      maxTouchPoints,
    });
    expect(isPhone(nav("Mozilla/5.0 (Linux; Android 10; K) Mobile"))).toBe(
      true,
    );
    expect(isPhone(nav("Mozilla/5.0 (iPhone; CPU iPhone OS 19)"))).toBe(true);
    expect(isPhone(nav("Mozilla/5.0 (Macintosh)", 5))).toBe(true);
    expect(isPhone(nav("Mozilla/5.0 (Macintosh)"))).toBe(false);
    expect(isPhone(nav("Mozilla/5.0 (X11; Linux x86_64)", 10))).toBe(false);
  });
});

it("keeps older choices without opening a device on join", () => {
  const kept = storage('{"route":"ear","denoise":false,"joinMic":"false"}');
  const options = createVoiceOptions(false, kept);
  expect(options.get()).toMatchObject({
    denoise: false,
    noise: false,
    echo: true,
    gain: true,
    mirror: true,
    joinMic: false,
    joinCamera: false,
    volume: 1,
    receive: "auto",
    quality: "auto",
    background: "none",
  });
  options.set({ microphone: "usb", volume: 0, joinCamera: true });
  expect(kept.value).not.toContain("route");
  expect(createVoiceOptions(false, kept).get()).toMatchObject({
    microphone: "usb",
    volume: 0,
    joinCamera: true,
    denoise: false,
  });
});

describe("the layout of calls", () => {
  it("is Auto, with as many tiles as fit on the device", () => {
    const auto = { layout: "auto", hideEmpty: false };
    expect(createVoiceOptions(false).get()).toMatchObject({
      ...auto,
      tiles: 9,
    });
    expect(createVoiceOptions(true).get()).toMatchObject({ ...auto, tiles: 6 });
  });

  it("is kept for later calls", () => {
    const kept = storage();
    const chosen = { layout: "sidebar", tiles: 16, hideEmpty: true } as const;
    createVoiceOptions(false, kept).set(chosen);
    expect(createVoiceOptions(false, kept).get()).toMatchObject(chosen);
  });

  it("is as usual where something unknown was kept", () => {
    const kept = `{"layout":"mosaic","tiles":7,"hideEmpty":"yes"}`;
    expect(createVoiceOptions(false, storage(kept)).get()).toMatchObject({
      layout: "auto",
      tiles: 9,
      hideEmpty: false,
    });
    // Six are only offered on a phone.
    const six = storage(`{"tiles":6}`);
    expect(createVoiceOptions(false, six).get().tiles).toBe(9);
  });
});
