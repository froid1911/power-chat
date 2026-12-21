/**
 * Version 1 of the Message Bucket document model.
 *
 * A bucket holds one slice of one channel's history: at most `capacity`
 * messages. When it is full, the server seals it and opens the next one. Each
 * document therefore stays small however long the channel lives, so a write
 * never loads a huge state, keyframes stay small, and a peer can fetch one
 * slice of history without the rest.
 */
import { defineDocumentModel, ph } from "document-model";

export const BucketReaction = ph.object("BucketReaction", {
  fields: {
    emoji: ph.String({ required: true }),
    userIds: ph.list(ph.String({ required: true }), { required: true }),
  },
});

/**
 * A file sent with a message. The bucket holds its reference; Switchboard
 * keeps the bytes, and serves them to whoever may read the message.
 */
export const BucketAttachment = ph.object("BucketAttachment", {
  fields: {
    id: ph.OID({ required: true }),
    file: ph.AttachmentRef({ required: true }),
    fileName: ph.String({ required: true }),
    mimeType: ph.String({ required: true }),
    sizeBytes: ph.Int({ required: true }),
    /** Pixel size of an image or video, so the app can reserve its space. */
    width: ph.Int(),
    height: ph.Int(),
  },
});

export const BucketMessage = ph.object("BucketMessage", {
  fields: {
    id: ph.OID({ required: true }),
    authorId: ph.String({ required: true }),
    authorName: ph.String({ required: true }),
    authorColor: ph.String(),
    content: ph.String({ required: true }),
    createdAt: ph.DateTime({ required: true }),
    editedAt: ph.DateTime(),
    deleted: ph.Boolean({ required: true }),
    replyToId: ph.OID(),
    reactions: ph.list(ph.ref(BucketReaction, { required: true }), {
      required: true,
    }),
    /** Absent on messages posted before files existed. */
    attachments: ph.list(ph.ref(BucketAttachment, { required: true })),
  },
});

export const messageBucketModel = defineDocumentModel({
  id: "powerchat/message-bucket",
  name: "Message Bucket",
  description:
    "One slice of a chat channel's history, capped at a fixed number of messages.",
  extension: ".pcbucket",
  version: 1,
  author: {
    name: "Powerhouse",
    website: "https://powerhouse.inc",
  },
  scopes: {
    global: {
      schema: ph.object("MessageBucketState", {
        fields: {
          serverId: ph.PHID(),
          channelId: ph.OID(),
          sequence: ph.Int(),
          capacity: ph.Int({ required: true }),
          sealed: ph.Boolean({ required: true }),
          openedAt: ph.DateTime(),
          sealedAt: ph.DateTime(),
          messages: ph.list(ph.ref(BucketMessage, { required: true }), {
            required: true,
          }),
        },
      }),
      initialValue: {
        serverId: null,
        channelId: null,
        sequence: null,
        capacity: 0,
        sealed: false,
        openedAt: null,
        sealedAt: null,
        messages: [],
      },
    },
  },
});
