/** Puts one meeting into a knowledge vault, as its own way in does. */

export const SOURCE = "bai/source";
export const QUEUE = "bai/pipeline-queue";

export type MeetingText = {
  /** Of the source to create, as JSON; Power Chat chose it once. */
  header: string;
  title: string;
  description: string;
  content: string;
  author: string;
  startedAt: string;
};
export type Vault = {
  /** The meeting's text, or null when it no longer goes to the vault. */
  text: () => Promise<MeetingText | null>;
  source: () => Promise<{
    title: string | null;
    content: string | null;
    status: string;
  } | null>;
  /** Creates the empty source, in the vault's folder for sources. */
  create: (text: MeetingText) => Promise<void>;
  /** Puts a source that is there into the vault's list of files, if it isn't. */
  list: (text: MeetingText) => Promise<void>;
  apply: (documentId: string, actions: Input[]) => Promise<void>;
  queue: () => Promise<{ id: string; documentRefs: string[] } | null>;
};
export type Input = { type: string; input: Record<string, unknown> };
export type Added = "ADDED" | "ALREADY_THERE" | "WITHDRAWN";

/**
 * Every step looks first whether it is done, so that a run that broke off can
 * be repeated: the source always has the same id, and gets one task.
 */
export async function addMeeting(
  vault: Vault,
  sourceId: string,
  now: () => string,
  newId: () => string,
): Promise<Added> {
  let source = await vault.source();
  if (source?.content && source.status !== "INBOX") return "ALREADY_THERE";
  let title = source?.title || "Meeting";
  if (!source?.content) {
    const text = await vault.text();
    if (!text) return "WITHDRAWN";
    title = text.title;
    // Creating it writes the source first, and the vault's list after that.
    await (source ? vault.list(text) : vault.create(text));
    const at = now();
    await vault.apply(sourceId, [
      {
        type: "INGEST_SOURCE",
        input: {
          title,
          content: text.content,
          sourceType: "TRANSCRIPT",
          description: text.description,
          author: text.author,
          publishedAt: text.startedAt,
          method: "Recorded and transcribed",
          tool: "Power Chat",
          createdAt: at,
          createdBy: "Power Chat",
        },
      },
    ]);
    source = { title, content: text.content, status: "INBOX" };
  }
  const queue = await vault.queue();
  // Without a queue nobody works on it: it waits in the vault's inbox.
  if (!queue) return "ADDED";
  if (!queue.documentRefs.includes(sourceId)) {
    await vault.apply(queue.id, [
      {
        type: "ADD_TASK",
        input: {
          id: newId(),
          taskType: "claim",
          target: title,
          documentRef: sourceId,
          createdAt: now(),
        },
      },
    ]);
  }
  // Last: it tells Power Chat that all of it is there.
  await vault.apply(sourceId, [
    { type: "SET_SOURCE_STATUS", input: { status: "EXTRACTING" } },
  ]);
  return "ADDED";
}
