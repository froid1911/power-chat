/**
 * The errors the Chat Server operations declare. An error's code derives
 * from its name: DuplicateId has the code DUPLICATE_ID.
 */
import { ph } from "document-model";

export const DuplicateId = ph.error("DuplicateId", {
  description: "An object with the given id already exists.",
});

export const InvalidName = ph.error("InvalidName", {
  description: "The name is empty or too long.",
});

export const MissingCategory = ph.error("MissingCategory", {
  description: "No category has the given id.",
});

export const MissingChannel = ph.error("MissingChannel", {
  description: "No channel has the given id.",
});

export const MissingRole = ph.error("MissingRole", {
  description: "No role has the given id.",
});

export const MissingMember = ph.error("MissingMember", {
  description: "No member has the given id.",
});

export const ProtectedRole = ph.error("ProtectedRole", {
  description: "The @everyone role can't be removed or unassigned.",
});

export const NameTaken = ph.error("NameTaken", {
  description:
    "Another member has the name, or it is reserved for @everyone or @here. Names are compared without case, spaces, punctuation or look-alike letters.",
});
