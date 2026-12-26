import { expect, it } from "vitest";
import { kindName, offerIn, sourceIn } from "./citations.js";

it("reads which document of which app a link names", () => {
  expect(sourceIn("?drive=d1&document=n:1&kind=bai/moc")).toEqual({
    driveId: "d1",
    documentId: "n:1",
    kind: "bai/moc",
  });
  expect(sourceIn("?drive=d1&document=n1&kind=bai%2Fmoc")?.kind).toBe(
    "bai/moc",
  );
  expect(sourceIn("?drive=d1&document=n1")?.kind).toBeNull();
  for (const not of ["?drive=d1", "?channel=a&message=b", "https://a.example"])
    expect(sourceIn(not)).toBeNull();
});

it("reads which bot offers a private answer, and to what", () => {
  expect(offerIn("?ask=bot:b1&message=m1")).toEqual({
    botId: "bot:b1",
    questionId: "m1",
  });
  expect(offerIn("?ask=bot:b1")).toBeNull();
});

it("says what a document is in words", () => {
  expect(kindName("bai/tension")).toBe("Contradiction");
  expect(kindName("powerbd/investor-list")).toBe("Investor list");
  expect(kindName("acme/")).toBe("Document");
  expect(kindName("toString")).toBe("ToString");
});
