/** The call that finds GIFs. Files go over HTTP; see routes.ts. */
import { ph } from "document-model";
import type { Entries, Schema } from "../chat-api.js";
import { PowerChatGifResult } from "../schema.js";

export const fileEntries = (schema: Schema): Entries => [
  schema.query("powerChatGifs", {
    description:
      "GIFs from Giphy for a search, or trending ones for an empty query. Needs GIPHY_API_KEY on Switchboard.",
    args: {
      serverId: ph.String({ required: true }),
      query: ph.String(),
      viewerId: ph.String(),
      limit: ph.Int(),
    },
    type: ph.ref(PowerChatGifResult, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      await subgraph.access.assertCanUseServer(
        args.serverId,
        request,
        subgraph.callers.actor(request, args.viewerId ?? ""),
        "ANY",
      );
      const key = process.env.GIPHY_API_KEY;
      if (!key) return { enabled: false, gifs: [] };
      const limit = Math.min(Math.max(args.limit ?? 24, 1), 50);
      return {
        enabled: true,
        gifs: await subgraph.gifs.searchGifs(key, args.query ?? "", limit),
      };
    },
  }),
];
