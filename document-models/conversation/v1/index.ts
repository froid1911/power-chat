/**
 * Version 1 of the Conversation model. To add version 2, copy this directory
 * to `v2`, set `version: 2` in its `definition.ts`, and list the new version
 * in `../index.ts` and in `../upgrades/index.ts`.
 */
import { conversationModel } from "./definition.js";
import { conversationParticipants } from "./modules/participants.js";

export const conversationV1 = conversationModel.version({
  modules: [conversationParticipants],
});
