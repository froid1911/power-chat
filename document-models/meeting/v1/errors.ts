/** The errors the Meeting operations declare. */
import { ph } from "document-model";

export const AlreadyStarted = ph.error("AlreadyStarted", {
  description: "The meeting's recording has started already.",
});

export const NotStarted = ph.error("NotStarted", {
  description: "The meeting has no recording yet.",
});
