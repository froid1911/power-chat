/** A message as another one quotes it when it answers. */
import { plainText } from "../../../editors/power-chat/lib/message-text.js";
import { citesAsText } from "../bots/cites.js";
import type { MessageDto, ReplyDto } from "../core/types.js";

/** What a reply shows of the message it answers: words, cut short. */
export const quoted = (content: string): string =>
  plainText(citesAsText(content))
    .slice(0, 200)
    // Half an emoji, where the cut went through one.
    .replace(/[\uD800-\uDBFF]$/, "");

export function replyOf(message: MessageDto): ReplyDto {
  return {
    id: message.id,
    authorId: message.authorId,
    authorName: message.authorName,
    authorColor: message.authorColor,
    content: quoted(message.content),
    deleted: message.deleted,
    attachmentCount: message.attachments.length,
  };
}
