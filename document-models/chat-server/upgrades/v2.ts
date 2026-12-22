/**
 * Version 1 to 2: member names become unique in a server. The state keeps
 * its shape, so the document carries over as it is. Names two members
 * already share stay until one of them changes theirs; from version 2 on, a
 * name another member holds is refused.
 */
import type { Action, DocumentOf, UpgradeTransition } from "document-model";
import type { ChatServerV1, ChatServerV2 } from "../index.js";

function upgradeReducer(
  document: DocumentOf<typeof ChatServerV1>,
  _action: Action,
): DocumentOf<typeof ChatServerV2> {
  return document as DocumentOf<typeof ChatServerV2>;
}

export const v2: UpgradeTransition = {
  toVersion: 2,
  upgradeReducer,
  description:
    "Member names are unique: a name another member holds, compared without case, spaces or punctuation, is refused.",
};
