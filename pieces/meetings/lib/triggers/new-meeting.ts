import {
  createTrigger,
  PieceAuth,
  TriggerStrategy,
} from "@powerhousedao/pieces-framework";
import { ask } from "../ask.js";

export type DueMeeting = {
  recordingId: string;
  serverId: string;
  driveId: string;
  sourceId: string;
};

/**
 * Ids only. The run journal keeps a trigger's payload for 30 days, for all who
 * can open the workflow, and what was said must not end up there.
 */
export const newMeeting = createTrigger({
  auth: PieceAuth.None(),
  requireAuth: false,
  // Saved workflows refer to it by name: don't rename it.
  name: "new-meeting",
  displayName: "Meeting for the vault",
  description:
    "Starts for each recorded meeting that is to go to the knowledge vault chosen in Power Chat, under Server settings, Meetings. Publish the workflow as the person who chose the vault.",
  requireReactor: "read",
  props: {},
  sampleData: {
    recordingId: "5f2c…",
    serverId: "server",
    driveId: "vault",
    sourceId: "6a1b…",
  },
  type: TriggerStrategy.POLLING,
  // Trying it out must not take a meeting from the real thing.
  test: () => Promise.resolve([]),
  async onEnable(context) {
    context.setSchedule({ intervalMs: 30_000 });
    return Promise.resolve();
  },
  onDisable: () => Promise.resolve(),
  async run(context) {
    const due = await ask<DueMeeting[]>(
      context.reactor,
      "powerChatMeetingsForVault",
      '{ powerChatMeetingsForVault(userId: "") { recordingId serverId driveId sourceId } }',
    );
    return due.map((one) => ({ ...one, _dedupe_key: one.sourceId }));
  },
});
