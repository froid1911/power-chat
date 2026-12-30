/** The field in which a message is changed. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.stubGlobal(
  "window",
  Object.assign(new EventTarget(), { matchMedia: () => ({ matches: false }) }),
);
vi.stubGlobal("document", new EventTarget());

const { MessageEditor } = await import("./MessageEditor.js");

it("is as high as its text, also where a paragraph has no line breaks", () => {
  const html = renderToStaticMarkup(
    <MessageEditor
      content={"word ".repeat(200)}
      onSave={() => Promise.resolve(true)}
      onClose={() => undefined}
    />,
  );
  expect(html).toMatch(/<textarea[^>]*class="[^"]*\bfield-sizing-content\b/);
  // Not without end: a long one scrolls.
  expect(html).toMatch(/<textarea[^>]*class="[^"]*\bmax-h-/);
});
