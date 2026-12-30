/** The list of members to tick, drawn without a browser. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { MemberChecklist } from "./MemberChecklist.js";

it("doesn't say that nobody is here when only nobody is left to choose", () => {
  const html = renderToStaticMarkup(
    <MemberChecklist
      members={[]}
      selected={new Set()}
      onChange={() => undefined}
    />,
  );
  expect(html).toContain("There is no one else to choose yet.");
  expect(html).not.toContain("on this server");
});
