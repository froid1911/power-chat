import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { renderMessage } from "../lib/format.js";
import { CopiesCode, CopyBlock } from "./CopyCode.js";

const draw = (content: string, copies = true) =>
  renderToStaticMarkup(
    <CopiesCode value={copies}>
      {renderMessage(content, undefined, (code) => (
        <CopyBlock code={code} />
      ))}
    </CopiesCode>,
  );

it("offers to copy a block of code, and code in a line", () => {
  expect(draw("```ts\nlet a = 1;\n```")).toContain(
    'aria-label="Copy the code"',
  );
  const line = draw("Run `bun test` and ``a ` b``");
  expect(line).toContain('aria-label="Copy bun test"');
  expect(line).toContain('aria-label="Copy a ` b"');
});

it("leaves code alone in a link, a list of pins and a preview", () => {
  const link = draw("[`bun`](https://bun.sh)");
  expect(link).toContain("<code>bun</code>");
  expect(link).not.toContain("<button");
  expect(draw("Run `bun test`", false)).toBe(
    "<span>Run <code>bun test</code></span>",
  );
});
