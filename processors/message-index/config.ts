/**
 * Settings shared by the Message Index processor and the Power Chat API
 * subgraph.
 */

/** The Switchboard-only drive that holds every Message Bucket document. */
export const ARCHIVE_DRIVE_SLUG = "power-chat-archive";
export const ARCHIVE_DRIVE_NAME = "Power Chat Archive";

/** The drive the chat app opens: chat servers live here and sync to Connect. */
export const CHAT_DRIVE_SLUG = "power-chat";

/** Messages per bucket before the server seals it and opens the next one. */
export const BUCKET_CAPACITY = 500;

export const BUCKET_TYPE = "powerchat/message-bucket";
export const SERVER_TYPE = "powerchat/chat-server";
export const CONVERSATION_TYPE = "powerchat/conversation";
export const DRIVE_TYPE = "powerhouse/document-drive";

/** One namespace for every drive, so each message is stored once. */
export const INDEX_NAMESPACE = "power_chat_index";

/**
 * Put before the ids that would let people find a document, while it isn't
 * known to be in the archive drive. Anyone may create a document of any type
 * on a Switchboard and write into it what they like: a bucket that claims to
 * be a channel's would show forged messages there, and take the next real
 * ones, for its owner to read. Only the API writes to the archive drive.
 */
export const UNTRUSTED = "untrusted:";
