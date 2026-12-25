/** Which pictures an opened one stands among. */
import type { Attachment, ChatMessage } from "./api.js";
import { isImage } from "./files.js";

export type Viewed = { message: ChatMessage; file: Attachment };

export const keyOf = ({ message, file }: Viewed) => `${message.id}/${file.id}`;

/** The pictures people sent, in the order of their messages. */
export const picturesOf = (messages: ChatMessage[]): Viewed[] =>
  messages.flatMap((message) =>
    message.deleted
      ? []
      : message.attachments
          .filter((file) => isImage(file.mimeType))
          .map((file) => ({ message, file })),
  );

/**
 * The pictures to go through with `opened` among them, and where it is. Null
 * once its message was deleted, or lost the file.
 *
 * The chat lets go of messages, the oldest ones as new ones come. A picture
 * of theirs that someone looks at stays, before or after what is loaded.
 */
export function picturesAround(
  messages: ChatMessage[],
  opened: Viewed,
): { pictures: Viewed[]; at: number } | null {
  const pictures = picturesOf(messages);
  const at = pictures.findIndex((one) => keyOf(one) === keyOf(opened));
  if (at !== -1) return { pictures, at };
  if (messages.some((message) => message.id === opened.message.id)) return null;
  const older =
    messages.length === 0 || opened.message.createdAt < messages[0].createdAt;
  return older
    ? { pictures: [opened, ...pictures], at: 0 }
    : { pictures: [...pictures, opened], at: pictures.length };
}
