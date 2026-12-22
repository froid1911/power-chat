/** The errors the Conversation operations declare. */
import { ph } from "document-model";

export const AlreadyStarted = ph.error("AlreadyStarted", {
  description: "The conversation has its participants already.",
});

export const NotStarted = ph.error("NotStarted", {
  description: "The conversation has no participants yet.",
});

export const WrongSize = ph.error("WrongSize", {
  description:
    "A direct conversation is between two people, a group has at most 10.",
});

export const DuplicateParticipant = ph.error("DuplicateParticipant", {
  description: "This person is in the conversation already.",
});

export const MissingParticipant = ph.error("MissingParticipant", {
  description: "Nobody in the conversation has this id.",
});

export const DirectIsFixed = ph.error("DirectIsFixed", {
  description: "A direct conversation keeps its two people and has no name.",
});

export const InvalidName = ph.error("InvalidName", {
  description: "A name has 1 to 100 characters.",
});
