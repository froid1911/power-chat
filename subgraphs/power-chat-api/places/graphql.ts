/** The calls for a server as a whole, and for what works here. */
import { ph } from "document-model";
import { APP_VERSION } from "../../../editors/power-chat/lib/app-version.js";
import type { Entries, Schema } from "../chat-api.js";
import { PowerChatFeatures } from "../schema.js";

export const placeEntries = (schema: Schema): Entries => [
  schema.query("powerChatFeatures", {
    description:
      "What this Switchboard offers Power Chat: message files and GIF search.",
    type: ph.ref(PowerChatFeatures, { required: true }),
    resolve: ({ subgraph }) => subgraph.offers.features(),
  }),

  schema.query("powerChatVersion", {
    description:
      "The version of Power Chat on this Switchboard. An app that is older than it was loaded before the last update, and lacks what came with it.",
    type: ph.String({ required: true }),
    resolve: () => APP_VERSION,
  }),

  schema.mutation("powerChatEnsureServer", {
    description:
      "Every drive is one chat server. Returns the drive's server, creating it the first time, named after the drive, with the caller as its admin. Gives the drive the Power Chat icon unless it has one someone chose.",
    args: {
      driveId: ph.String({ required: true }),
      ownerId: ph.String({ required: true }),
      ownerName: ph.String({ required: true }),
      ownerColor: ph.String(),
    },
    type: ph.String({ required: true }),
    resolve: ({ args, request, subgraph }) =>
      subgraph.joining.ensureServer(request, args),
  }),
];
