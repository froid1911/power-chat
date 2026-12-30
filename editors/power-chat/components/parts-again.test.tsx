/** Every part that opens later has a way back after it didn't load. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

const Came = () => <b>It came</b>;
/** Stands in for all of them, as they come from another address. */
const loadAgain = vi.hoisted(() => vi.fn());
vi.mock("../lib/load-part.js", () => ({ loadAgain }));
loadAgain.mockResolvedValue(
  new Proxy({}, { get: (_, name) => name !== "then" && Came }),
);

const { warmParts: _warmParts, ...parts } = await import("./parts.js");

it.each(Object.entries(parts))("asks again for %s", async (_, part) => {
  part.warm();
  const Part = part as unknown as () => null;
  await vi.waitFor(() =>
    expect(renderToStaticMarkup(<Part />)).toBe("<b>It came</b>"),
  );
});
