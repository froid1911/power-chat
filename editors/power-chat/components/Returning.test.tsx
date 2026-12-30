/** What is said while last time's conversation is looked for. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("./ChatView.js", () => ({ SkeletonRows: () => null }));

const { Returning } = await import("./Returning.js");

it("keeps what is read out outside of what is marked as busy", () => {
  const nothing = () => undefined;
  const html = renderToStaticMarkup(
    <Returning onOpenNav={nothing} instead={null} onInstead={nothing} />,
  );
  // Screen readers may hold back what changes inside of it.
  expect(html).toMatch(/<div[^>]*aria-busy="true"[^>]*><\/div>/);
  expect(html).toContain('role="status"');
});
