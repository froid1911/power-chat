/** The name a guest chooses, kept in this browser. */
import { afterEach, expect, it, vi } from "vitest";
import { draw } from "./test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./test-draw.js")).hooks,
}));
vi.mock("@powerhousedao/reactor-browser", () => ({ useUser: () => undefined }));
const { useMe } = await import("./identity.js");

afterEach(() => vi.unstubAllGlobals());

function guest(setItem: (key: string, value: string) => void) {
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem });
  let now!: ReturnType<typeof useMe>;
  draw(() => {
    now = useMe();
    return null;
  }, {});
  return () => now;
}

it("is kept for the next visit", () => {
  const setItem = vi.fn();
  const now = guest(setItem);
  now().save(" Ann ", "#fff");
  expect(now().me).toMatchObject({ name: "Ann", signedIn: false });
  const [key, value] = setItem.mock.calls[0];
  expect(key).toBe("power-chat:me");
  expect(JSON.parse(value)).toEqual({
    id: now().me!.id,
    name: "Ann",
    color: "#fff",
  });
});

it("holds for this visit where the browser keeps nothing", () => {
  const now = guest(() => {
    throw new Error("QuotaExceededError");
  });
  now().save("Ann", "#fff");
  const { id } = now().me!;
  expect(now().me).toMatchObject({ name: "Ann", signedIn: false });
  // The same guest under another name.
  now().save("Anna", "#fff");
  expect(now().me).toMatchObject({ id, name: "Anna" });
});
