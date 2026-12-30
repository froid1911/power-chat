/**
 * Makes the workflow in Connect, so that the person who chooses the vault
 * signs its publish: it works with their rights, and with nobody else's.
 */
import {
  addDocument,
  dispatchActions,
  getFullReactorClient,
  getPHStore,
  useDrives,
} from "@powerhousedao/reactor-browser";
import { generateActionId, generateId } from "document-model";
import pkg from "../../../package.json" with { type: "json" };
import {
  CONNECTION,
  CONNECTION_NAME,
  connectionSteps,
  enableStep,
  isMeetingWorkflow,
  publishStep,
  type Step,
  WORKFLOW,
  WORKFLOW_NAME,
  workflowSteps,
} from "./meeting-workflow.js";
import { arrives } from "./open-source.js";
import { nodesOf, servedDrive } from "./served-drive.js";

/** The drive that opens in Workflow Studio, once Connect has it. */
export function useWorkflowsDrive(): string | null {
  const drive = useDrives()?.find(
    ({ header }) => header.meta?.preferredEditor === "workflow-studio",
  );
  return drive?.header.id ?? null;
}

async function apply(documentId: string, steps: Step[]): Promise<void> {
  const actions = steps.map((step) => ({
    ...step,
    id: generateActionId(),
    scope: "global",
    timestampUtcMs: new Date().toISOString(),
  }));
  let refused: Error | undefined;
  await dispatchActions(actions, documentId, (errors) => {
    refused = errors[0];
  });
  if (refused) throw refused;
}

/** A new document can be changed only once Switchboard knows its drive. */
async function create(driveId: string, name: string, type: string) {
  const { id } = await addDocument(driveId, name, type);
  for (let tries = 0; ; tries++) {
    try {
      await getPHStore()?.reactorClient?.get(id);
      return id;
    } catch (error) {
      if (tries === 40) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}

/** One step at a time: a publish must be the last of what it publishes. */
async function publish(workflowId: string): Promise<void> {
  await apply(workflowId, [publishStep(new Date().toISOString())]);
  await apply(workflowId, [enableStep]);
}

/** Gives back the workflow's id: the one there is, or a new one. */
export async function setUpWorkflow(
  driveId: string,
  known: string | null,
): Promise<string> {
  // The Switchboard may give out one whose drive is not in this Connect: that
  // one can be read here, and not changed.
  const isHere =
    !!known &&
    (getPHStore()?.drives?.some((drive) =>
      nodesOf(drive).some(({ id }) => id === known),
    ) ||
      // It may be newer than the list of a drive that stays there.
      (!!servedDrive(driveId) &&
        (await arrives({ driveId, documentId: known, kind: null }))));
  if (known && isHere) {
    const there = await getFullReactorClient()
      ?.read.get(known)
      .catch(() => undefined);
    const { global } = (there?.state ?? {}) as { global?: unknown };
    if (isMeetingWorkflow(global)) {
      await publish(known);
      return known;
    }
  }
  try {
    await getFullReactorClient()?.read.getDocumentModelModule(WORKFLOW);
  } catch {
    throw new Error("Workflows aren't turned on in this Connect.");
  }
  const connectionId = await create(driveId, CONNECTION_NAME, CONNECTION);
  await apply(connectionId, connectionSteps(new Date().toISOString()));
  const workflowId = await create(driveId, WORKFLOW_NAME, WORKFLOW);
  await apply(workflowId, workflowSteps(connectionId, pkg.version, generateId));
  await publish(workflowId);
  return workflowId;
}
