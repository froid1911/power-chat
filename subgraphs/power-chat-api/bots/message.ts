/** A message as the bots read it: what the API's own messages have, and no more. */
import type { AttachmentDto } from "../attachments.js";

export type ReadFile = Pick<
  AttachmentDto,
  "id" | "ref" | "fileName" | "mimeType" | "sizeBytes"
>;
export type ReadMessage = {
  id: string;
  serverId: string;
  channelId: string;
  bucketId: string;
  authorId: string;
  authorName: string;
  content: string;
  createdAt: string;
  deleted: boolean;
  replyToId: string | null;
  reply: { authorId: string } | null;
  attachments: ReadFile[];
};
