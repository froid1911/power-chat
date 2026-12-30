/** The one call for all bots of a chat, whoever answers for them. */
import type { Context } from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { mentionHandle } from "../../../editors/power-chat/lib/mentions.js";
import type { ChatApi, Entries, Schema } from "../chat-api.js";
import { can, type ServerState } from "../permissions.js";
import { PowerChatBotDirectory } from "../schema.js";

/** Whether the caller is told what only administrators are. */
function isKeeper(
  { access }: Pick<ChatApi, "access">,
  request: Context,
  state: ServerState,
  actor: string,
): boolean {
  if (!can(state, actor, "ADMINISTRATOR")) return false;
  try {
    access.assertVouchedFor(request, state);
    return true;
  } catch {
    return false;
  }
}

export const botDirectoryEntries = (schema: Schema): Entries => [
  schema.query("powerChatBotDirectory", {
    description:
      "The bots of a chat as the caller may know them, those of an AI and those of somebody's own service: what each is for, who runs it, whether it is awake, where it listens as far as the caller sees those channels, and where what is written to it goes. For its members.",
    args: {
      serverId: ph.String({ required: true }),
      viewerId: ph.String({ required: true }),
    },
    type: ph.ref(PowerChatBotDirectory, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const { serverId } = args;
      const actor = subgraph.callers.actor(request, args.viewerId);
      await subgraph.access.assertCanUseServer(serverId, request, actor);
      const state = await subgraph.access.requireMember(
        request.clients.read,
        serverId,
        actor,
      );
      const by = { serverId, state, actor };
      const proved = subgraph.callers.vouched(request);
      const [ai, services] = await Promise.allSettled([
        subgraph.bots.faces(by),
        subgraph.outgoing.knownTo(
          { ...by, proved },
          isKeeper(subgraph, request, state, actor),
        ),
      ]);
      if (ai.status === "rejected" && services.status === "rejected") {
        throw ai.reason;
      }
      for (const read of [ai, services]) {
        if (read.status === "fulfilled") continue;
        const { message } = read.reason as Error;
        console.warn(`[power-chat] not all bots could be read: ${message}`);
      }
      const faces = ai.status === "fulfilled" ? ai.value : [];
      const others = services.status === "fulfilled" ? services.value : [];
      return {
        bots: [
          ...faces.map((face) => ({
            ...face,
            kind: "AI" as const,
            handle: mentionHandle(face.name),
            who: null,
            isPulled: false,
            turnedPrivateIds: [],
            readsAlongIn: [],
            arrivesIn: [],
            passesOnIn: [],
          })),
          ...others.map((service) => ({
            ...service,
            kind: "SERVICE" as const,
            examples: [],
            directMessages: false,
            apps: [],
            modelName: null,
            onComputer: false,
          })),
        ],
        unread: [
          ...(ai.status === "rejected" ? ["AI" as const] : []),
          ...(services.status === "rejected" ? ["SERVICE" as const] : []),
        ],
      };
    },
  }),
];
