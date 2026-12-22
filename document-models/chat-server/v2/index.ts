/**
 * Version 2 of the Chat Server model: member names are unique in a server.
 * To add version 3, copy this directory to `v3`, set `version: 3` in its
 * `definition.ts`, and list the new version in `../index.ts` and in
 * `../upgrades/index.ts`.
 */
import { chatServerModel } from "./definition.js";
import { chatServerChannelAccess } from "./modules/channel-access.js";
import { chatServerChannels } from "./modules/channels.js";
import { chatServerMembers } from "./modules/members.js";
import { chatServerProfile } from "./modules/profile.js";
import { chatServerRoles } from "./modules/roles.js";

export const chatServerV2 = chatServerModel.version({
  modules: [
    chatServerProfile,
    chatServerChannels,
    chatServerChannelAccess,
    chatServerRoles,
    chatServerMembers,
  ],
});
