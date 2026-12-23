/** The workflow that brings recorded meetings to a knowledge vault. */

/** As in pieces/index.ts, which only Switchboard loads. */
export const PIECE = "@froid1911/piece-power-chat";
export const WORKFLOW = "powerhouse/workflow";
export const CONNECTION = "powerhouse/connection";
export const WORKFLOW_NAME = "Meetings to the knowledge vault";
export const CONNECTION_NAME = "Power Chat meetings";

export type Step = { type: string; input: Record<string, unknown> };

/** Lets the workflow read and write documents, as the person who publishes it. */
export function connectionSteps(now: string): Step[] {
  return [
    { type: "SET_CONNECTION_NAME", input: { name: CONNECTION_NAME } },
    {
      type: "SET_CONNECTOR",
      input: {
        connectorId: "@powerhousedao/reactor#reactor",
        authType: "REACTOR",
      },
    },
    { type: "SET_CONFIG", input: { config: { endpoint: "local" } } },
    { type: "RECORD_CHECK_RESULT", input: { status: "OK", checkedAt: now } },
  ];
}

export function workflowSteps(
  connectionId: string,
  pieceVersion: string,
  newId: () => string,
): Step[] {
  const block = {
    pieceName: PIECE,
    pieceVersion,
    reactorConnectionId: connectionId,
  };
  const [trigger, step] = [newId(), newId()];
  return [
    { type: "SET_WORKFLOW_NAME", input: { name: WORKFLOW_NAME } },
    {
      type: "SET_WORKFLOW_DESCRIPTION",
      input: {
        description:
          "Brings recorded Power Chat meetings to the knowledge vault chosen in the chat's server settings, with the rights of whoever published this workflow.",
      },
    },
    {
      type: "SET_TRIGGER",
      input: { ...block, id: trigger, triggerName: "new-meeting", config: {} },
    },
    {
      type: "ADD_STEP",
      input: {
        ...block,
        id: step,
        key: "add",
        name: "Add to the knowledge vault",
        actionName: "add-to-vault",
        config: {
          recordingId: "{{trigger.payload.recordingId}}",
          driveId: "{{trigger.payload.driveId}}",
          sourceId: "{{trigger.payload.sourceId}}",
        },
      },
    },
    {
      type: "ADD_EDGE",
      input: { id: newId(), from: trigger, to: step, port: "next" },
    },
    // The initial policy stops a workflow for good at its first failed run.
    // Power Chat gives out again what didn't arrive.
    { type: "SET_POLICY", input: { onFailure: "NOTIFY" } },
  ];
}

export const publishStep = (now: string): Step => ({
  type: "PUBLISH_WORKFLOW",
  input: { publishedAt: now },
});
export const enableStep: Step = {
  type: "SET_WORKFLOW_STATUS",
  input: { status: "ENABLED" },
};

/** Whether a workflow document is this one, and still does its work. */
export function isMeetingWorkflow(global: unknown): boolean {
  const { trigger, steps } = (global ?? {}) as {
    trigger?: { pieceName?: string } | null;
    steps?: Array<{ pieceName?: string; actionName?: string }>;
  };
  return (
    trigger?.pieceName === PIECE &&
    (steps ?? []).some(
      (step) => step.pieceName === PIECE && step.actionName === "add-to-vault",
    )
  );
}
