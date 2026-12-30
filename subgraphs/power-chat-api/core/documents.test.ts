import { expect, it } from "vitest";
import { isGone, isMissingTable, isNotThere } from "./documents.js";

it("takes a document for missing in all words that Powerhouse has for it", () => {
  for (const said of [
    "Document 0f8fad5b not found",
    "Document not found: 0f8fad5b",
    "Document not found with slug: power-chat-archive",
    "Document header not found: 0f8fad5b",
    "Document with id 0f8fad5b does not exist",
  ])
    expect(isNotThere(new Error(said)), said).toBe(true);
});

it("takes no trouble of the database or the reactor for a deleted document", () => {
  for (const said of [
    'relation "Document" does not exist',
    'column "slug" of relation "Document" does not exist',
    "Document model module not found for type: powerchat/chat-server version 9",
  ])
    expect(isGone(new Error(said)), said).toBe(false);
  expect(isMissingTable(new Error('relation "x" does not exist'))).toBe(true);
});
