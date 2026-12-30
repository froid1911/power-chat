import {
  assertActionsApplied,
  createAction,
  PieceAuth,
  Property,
} from "@powerhousedao/pieces-framework";
import type { Action } from "document-model";
import { addMeeting, type MeetingText, QUEUE, SOURCE } from "../add.js";
import { ask } from "../ask.js";

const stateOf = (document: unknown) =>
  (document as { state: { global: Record<string, unknown> } }).state.global;

type Drives = {
  listNodes: (
    driveId: string,
    parent: null,
    paging: { cursor: string; limit: number },
  ) => Promise<{
    results: ReadonlyArray<{ kind: string; name: string; id: string }>;
    nextCursor?: string;
  }>;
};

/**
 * What a run creates is otherwise readable by the run's user alone. A source
 * is for everyone the vault is for, and who that is the drive decides: its
 * protection is checked before these grants are.
 */
export const openLikeItsDrive = <State extends object>(state: State) => ({
  ...state,
  auth: {
    version: 1,
    grants: [
      {
        id: "vault",
        description: "Whoever the drive lets in",
        effect: "allow" as const,
        principal: { anyone: true as const },
        capability: { can: "execute" as const },
      },
    ],
  },
});

/** The vault's own folder for sources; without it they go to its root. */
export async function sourcesFolder(drives: Drives, driveId: string) {
  let cursor = "";
  for (;;) {
    const page = await drives.listNodes(driveId, null, { cursor, limit: 100 });
    const folder = page.results.find(
      (node) => node.kind === "folder" && node.name === "sources",
    );
    if (folder || !page.nextCursor) return folder;
    cursor = page.nextCursor;
  }
}

/** Gives back ids only, for the same reason as the trigger. */
export const addToVault = createAction({
  auth: PieceAuth.None(),
  requireAuth: false,
  // Saved workflows refer to it by name: don't rename it.
  name: "add-to-vault",
  displayName: "Add to the knowledge vault",
  description:
    "Adds a recorded meeting to the vault's sources, with its summary, and a task for the vault's pipeline. Repeating it adds nothing twice.",
  requireReactor: "write",
  defaultTimeoutSeconds: 120,
  defaultRetry: { maxAttempts: 3 },
  props: {
    recordingId: Property.ShortText({
      displayName: "Recording",
      required: true,
    }),
    driveId: Property.ShortText({ displayName: "Vault", required: true }),
    sourceId: Property.ShortText({ displayName: "Source", required: true }),
  },
  outputSchema: {
    fields: [
      { key: "result", label: "Result" },
      { key: "sourceId", label: "Source" },
    ],
  },
  async run(context) {
    const { recordingId, driveId, sourceId } = context.propsValue;
    const { reactor } = context;
    const result = await addMeeting(
      {
        text: () =>
          ask<MeetingText | null>(
            reactor,
            "powerChatMeetingForVault",
            'query($id: String!) { powerChatMeetingForVault(recordingId: $id, userId: "") { header title description content author startedAt } }',
            { id: recordingId },
          ),
        source: async () => {
          const found = await reactor.find({ ids: [sourceId] });
          if (found.results.length === 0) return null;
          const { title, content, status } = stateOf(found.results[0]) as {
            title: string | null;
            content: string | null;
            status: string | null;
          };
          return { title, content, status: status ?? "INBOX" };
        },
        create: async ({ title, header }) => {
          const document = await reactor.newDocument(SOURCE, { name: title });
          const folder = await sourcesFolder(reactor.drives, driveId);
          const added = await reactor.write.drives.addFile(
            driveId,
            {
              ...document,
              state: openLikeItsDrive(document.state),
              header: {
                ...document.header,
                ...(JSON.parse(header) as Partial<typeof document.header>),
              },
            },
            folder?.id,
          );
          await added.readable;
        },
        list: async ({ title }) => {
          const drive = await reactor.get(driveId);
          // Other drives have no such list: they go by their relationships.
          if (drive.header.documentType !== "powerhouse/document-drive") return;
          const { nodes } = stateOf(drive) as { nodes: Array<{ id: string }> };
          if (nodes.some((node) => node.id === sourceId)) return;
          const folder = await sourcesFolder(reactor.drives, driveId);
          const listed = await reactor.write.execute(driveId, "main", [
            {
              id: crypto.randomUUID(),
              type: "ADD_FILE",
              input: {
                id: sourceId,
                name: title,
                documentType: SOURCE,
                parentFolder: folder?.id,
              },
              scope: "global",
              timestampUtcMs: new Date().toISOString(),
            },
          ]);
          // The drive refuses it where the first try got through late: then it
          // is there, and that must not hold up the meeting.
          await listed.readable;
        },
        apply: async (documentId, inputs) => {
          const actions = inputs.map((one): Action => ({
            ...one,
            id: crypto.randomUUID(),
            scope: "global",
            timestampUtcMs: new Date().toISOString(),
          }));
          const handle = await reactor.write.execute(
            documentId,
            "main",
            actions,
          );
          const receipt = await handle.readable;
          assertActionsApplied(receipt.job, actions);
        },
        queue: async () => {
          const found = await reactor.find({ type: QUEUE, parentId: driveId });
          const queue = found.results.at(0);
          if (!queue) return null;
          const { tasks } = stateOf(queue) as {
            tasks?: Array<{ documentRef?: string | null }>;
          };
          return {
            id: queue.header.id,
            documentRefs: (tasks ?? []).flatMap((t) => t.documentRef ?? []),
          };
        },
      },
      sourceId,
      () => new Date().toISOString(),
      () => crypto.randomUUID(),
    );
    return { result, sourceId };
  },
});
