/** The errors the Meeting operations declare. */
import { ph } from "document-model";

export const AlreadyStarted = ph.error("AlreadyStarted", {
  description: "The meeting's recording has started already.",
});

export const NotStarted = ph.error("NotStarted", {
  description: "The meeting has no recording yet.",
});

export const WrongLines = ph.error("WrongLines", {
  description:
    "Lines need a speaker of the meeting, a time that doesn't run backwards, and come at most 200 at once.",
});
