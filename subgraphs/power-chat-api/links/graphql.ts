/** The calls for what links lead to. */
import { ph } from "document-model";
import type { Entries, Schema } from "../chat-api.js";
import { PowerChatMessageLinks } from "../schema.js";

export const linkEntries = (schema: Schema): Entries => [
  schema.query("powerChatPreviews", {
    description:
      "What the links in messages lead to, a few of each message. Messages the caller can't read are left out.",
    args: {
      messageIds: ph.list(ph.String({ required: true }), {
        required: true,
      }),
      viewerId: ph.String(),
    },
    type: ph.list(ph.ref(PowerChatMessageLinks, { required: true }), {
      required: true,
    }),
    resolve: ({ args, request, subgraph }) =>
      subgraph.links.previewsOf(
        args.messageIds,
        request.user?.address,
        args.viewerId ?? "",
      ),
  }),

  schema.mutation("powerChatClosePreview", {
    description:
      "Closes the preview of a link in a message, or puts it back: for everyone on the caller's own message, and only for the caller on someone else's. Says whether that changed anything.",
    args: {
      messageId: ph.String({ required: true }),
      link: ph.String({ required: true }),
      closed: ph.Boolean({ required: true }),
      viewerId: ph.String(),
    },
    type: ph.Boolean({ required: true }),
    resolve: ({ args, request, subgraph }) =>
      subgraph.links.closePreview(
        args.messageId,
        args.link,
        args.closed,
        request.user?.address,
        args.viewerId ?? "",
      ),
  }),
];
