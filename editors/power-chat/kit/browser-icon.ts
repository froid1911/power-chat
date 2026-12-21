/**
 * The drive icon, set from the browser and signed by the person who opens the
 * drive, as Grant Management does. It lands even when the Power Chat API is
 * unavailable. Kept apart from app-icon.ts, which the API's bundle imports
 * too: this file uses reactor-browser, which a Switchboard may not load.
 */
import { baseDocumentModels } from "@powerhousedao/reactor-browser";
import { driveIconToSet } from "./app-icon.js";

type DriveLike = {
  header: { id: string; documentType: string };
  state: unknown;
};

type ActionCreators = Record<string, ((input: unknown) => unknown) | undefined>;

const driveActions = (
  baseDocumentModels as unknown as Array<{
    documentModel: { global: { id: string } };
    actions: ActionCreators;
  }>
).find(
  (model) => model.documentModel.global.id === "powerhouse/document-drive",
)?.actions;

/** The action that gives this drive the Power Chat icon, or null when it needs none. */
export function driveIconAction(drive: DriveLike): unknown {
  if (drive.header.documentType !== "powerhouse/document-drive") return null;
  const state = drive.state as { global?: { icon?: string | null } };
  const icon = driveIconToSet(state.global?.icon);
  const create = driveActions?.setDriveIcon;
  return icon && create ? create({ icon }) : null;
}
