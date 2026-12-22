import { afterEach, expect, it, vi } from "vitest";
import { ChatApi } from "./api.js";

afterEach(() => vi.unstubAllGlobals());

it("says goodbye with a beacon, the one request a closing page can send", () => {
  const sendBeacon = vi.fn(() => true);
  vi.stubGlobal("navigator", { sendBeacon });
  const api = new ChatApi("https://sb.example/graphql", "0xme");
  api.leave("/api/@froid1911/power-chat/leave", "w/1");
  // No body and no headers: anything more makes the browser ask first.
  expect(sendBeacon).toHaveBeenCalledExactlyOnceWith(
    "https://sb.example/api/@froid1911/power-chat/leave/w%2F1",
  );
});
