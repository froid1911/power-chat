import { createPiece, PieceAuth } from "@powerhousedao/pieces-framework";
import { addToVault } from "./lib/actions/add-to-vault.js";
import { MEETINGS_LOGO } from "./lib/logo.js";
import { newMeeting } from "./lib/triggers/new-meeting.js";

export const meetings = createPiece({
  displayName: "Power Chat",
  description: "Puts recorded Power Chat meetings into a knowledge vault.",
  auth: PieceAuth.None(),
  minimumSupportedRelease: "0.30.0",
  logoUrl: MEETINGS_LOGO,
  authors: [],
  actions: [addToVault],
  triggers: [newMeeting],
});

export default meetings;
