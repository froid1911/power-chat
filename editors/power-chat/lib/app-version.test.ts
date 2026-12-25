import { describe, expect, it } from "vitest";
import pkg from "../../../package.json" with { type: "json" };
import { APP_VERSION, isNewer, lastingUrl } from "./app-version.js";

describe("the app's version", () => {
  it("is the package's", () => {
    expect(APP_VERSION).toBe(pkg.version);
  });

  it("is told from a later one, number by number", () => {
    expect(isNewer("1.16.0", "1.15.0")).toBe(true);
    expect(isNewer("1.16.0", "1.9.3")).toBe(true);
    expect(isNewer("2.0.0", "1.99.99")).toBe(true);
    expect(isNewer("1.16.1", "1.16.0")).toBe(true);
    expect(isNewer("1.16.0", "1.16.0")).toBe(false);
    expect(isNewer("1.15.9", "1.16.0")).toBe(false);
    expect(isNewer("1.16", "1.16.0")).toBe(false);
  });

  it("says where its files stay after the next release", () => {
    const cdn = "https://registry.example/-/cdn/@froid1911/power-chat";
    expect(lastingUrl(`${cdn}/browser/mic-worklet-Abc.js`)).toBe(
      `${cdn}@${pkg.version}/browser/mic-worklet-Abc.js`,
    );
    // In development, and where it names the version already.
    expect(lastingUrl("http://localhost:3000/lib/mic-worklet.ts")).toBeNull();
    expect(lastingUrl(`${cdn}@1.2.3/browser/x.js`)).toBeNull();
  });

  it("takes a build of the same release for the same", () => {
    expect(isNewer("1.16.0-dev.3", "1.16.0")).toBe(false);
    expect(isNewer("1.16.0+build", "1.16.0-rc.1")).toBe(false);
    expect(isNewer("nonsense", "1.16.0")).toBe(false);
    expect(isNewer("1.16.0", "")).toBe(true);
  });
});
