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
    expect(createVoiceOptions(true).get()).toEqual({
      guard: true,
      denoise: false,
    });
    expect(createVoiceOptions(false).get()).toEqual({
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
