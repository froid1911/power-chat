/** What stands below the files of an archive, drawn without a browser. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { Archive } from "../lib/readers/archive.js";
import { ArchiveView } from "./FileArchive.js";

const drawn = (cut: Archive["cut"], files = 1) =>
  renderToStaticMarkup(
    <ArchiveView
      shown={{
        is: "archive",
        entries: Array.from({ length: files }, (_, i) => ({
          path: `${i}.txt`,
          size: 1,
          locked: false,
        })),
        cut,
      }}
      onOpen={() => undefined}
      onDownload={() => undefined}
    />,
  );

it("says that there are more files only where that is known", () => {
  expect(drawn(true)).toContain("There are more files in it than");
  expect(drawn("perhaps")).toContain("There may be more files in it than");
  expect(drawn(false)).not.toContain("more files");
  // More than are drawn: there certainly are, and a search finds them.
  expect(drawn("perhaps", 1001)).toContain("And 1 more. Search for a name");
});
