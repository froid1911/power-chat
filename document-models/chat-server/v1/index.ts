/**
 * Version 1 of the Chat Server model. To add version 2, copy this
 * directory to `v2`, set `version: 2` in its `definition.ts`, and list the
 * new version in `../index.ts` and in `../upgrades/index.ts`.
 */
import { chatServerModel } from "./definition.js";
import { chatServerChannelAccess } from "./modules/channel-access.js";
import { chatServerChannels } from "./modules/channels.js";
import { chatServerMembers } from "./modules/members.js";
import { chatServerProfile } from "./modules/profile.js";
import { chatServerRoles } from "./modules/roles.js";

export const chatServerV1 = chatServerModel.version({
  modules: [
    chatServerProfile,
    chatServerChannels,
    chatServerChannelAccess,
    chatServerRoles,
    chatServerMembers,
  ],
});
