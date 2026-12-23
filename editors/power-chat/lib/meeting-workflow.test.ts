import { expect, it } from "vitest";
import { pieces } from "../../../pieces/index.js";
import { meetings } from "../../../pieces/meetings/index.js";
import { isMeetingWorkflow, PIECE, workflowSteps } from "./meeting-workflow.js";

const steps = () => {
  let n = 0;
  return workflowSteps("connection", "1.0.0", () => `id-${++n}`);
};
const of = (type: string) =>
  steps().find((step) => step.type === type)!.input as Record<string, string>;

it("uses blocks that the piece has, with every prop", () => {
  expect(pieces.map((piece) => piece.name)).toContain(PIECE);
  expect(Object.keys(meetings.triggers())).toContain(
    of("SET_TRIGGER").triggerName,
  );
  const action = meetings.actions()[of("ADD_STEP").actionName];
  const props = Object.keys(action.props as object);
  expect(new Set(Object.keys(of("ADD_STEP").config))).toEqual(new Set(props));
});

it("goes on after a run that failed", () => {
  expect(of("SET_POLICY")).toEqual({ onFailure: "NOTIFY" });
});

it("knows itself, and not a workflow someone changed to something else", () => {
  const state = { trigger: of("SET_TRIGGER"), steps: [of("ADD_STEP")] };
  expect(isMeetingWorkflow(state)).toBe(true);
  expect(isMeetingWorkflow({ ...state, steps: [] })).toBe(false);
  expect(isMeetingWorkflow(undefined)).toBe(false);
});
