/**
 * Version 1 of the Conversation document model.
 *
 * Who is in a direct conversation or a group. The messages live in Message
 * Bucket documents, whose `serverId` and `channelId` are both this document's
 * id. Unlike a chat server it has no roles: whoever is in it may write, and
 * nobody manages it.
 */
import { defineDocumentModel, ph } from "document-model";

export const MAX_PARTICIPANTS = 10;

export const ConversationKind = ph.enum("ConversationKind", {
  values: ["DIRECT", "GROUP"],
});

export const ConversationParticipant = ph.object("ConversationParticipant", {
  fields: {
    /** The wallet address, in lower case. */
    id: ph.String({ required: true }),
    /** As last used in a chat server they opened. */
    name: ph.String({ required: true }),
    avatarColor: ph.String(),
    joinedAt: ph.DateTime({ required: true }),
  },
});

export const conversationModel = defineDocumentModel({
  id: "powerchat/conversation",
  name: "Conversation",
  description:
    "The people in a direct conversation or a group. Its messages live in Message Bucket documents.",
  extension: ".pcconversation",
  version: 1,
  author: {
    name: "Powerhouse",
    website: "https://powerhouse.inc",
  },
  scopes: {
    global: {
      schema: ph.object("ConversationState", {
        fields: {
          /** Null until the conversation starts. */
          kind: ph.ref(ConversationKind),
          name: ph.String(),
          createdBy: ph.String(),
          participants: ph.list(
            ph.ref(ConversationParticipant, { required: true }),
            { required: true },
          ),
        },
      }),
      initialValue: {
        kind: null,
        name: null,
        createdBy: null,
        participants: [],
      },
    },
  },
});
