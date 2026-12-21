/**
 * The errors the Message Bucket operations declare.
 */
import { ph } from "document-model";

export const AlreadyInitialized = ph.error("AlreadyInitialized", {
  description: "The bucket already belongs to a channel.",
});

export const NotInitialized = ph.error("NotInitialized", {
  description: "The bucket doesn't belong to a channel yet.",
});

export const InvalidCapacity = ph.error("InvalidCapacity", {
  description: "A bucket holds between 1 and 10000 messages.",
});

export const BucketSealed = ph.error("BucketSealed", {
  description: "The bucket is sealed and takes no new messages.",
});

export const BucketFull = ph.error("BucketFull", {
  description: "The bucket holds as many messages as its capacity.",
});

export const DuplicateMessage = ph.error("DuplicateMessage", {
  description: "A message with the given id is already in the bucket.",
});

export const MissingMessage = ph.error("MissingMessage", {
  description: "No message in the bucket has the given id.",
});

export const EmptyMessage = ph.error("EmptyMessage", {
  description: "A message needs text, at most 4000 characters, or files.",
});

export const MessageDeleted = ph.error("MessageDeleted", {
  description: "The message was deleted.",
});

export const InvalidAttachment = ph.error("InvalidAttachment", {
  description:
    "A message carries at most 10 files, each with a name, a media type and a size.",
});
