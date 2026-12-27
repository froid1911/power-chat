/** Sending meetings to a knowledge vault on the same Switchboard. */
import { type Context, ForbiddenError } from "@powerhousedao/reactor-api";
import type { PHDocument } from "document-model";
import { GraphQLError } from "graphql";
import type { Access } from "../access/access.js";
import type { Callers } from "../access/callers.js";
import { driveName } from "../core/documents.js";
import type { Tables } from "../core/tables.js";
import type { ReadClient } from "../core/types.js";
import { can } from "../permissions.js";
import type { Servers } from "../places/servers.js";
import type { VoiceRooms } from "../rooms/voice-rooms.js";
import {
  meetingsFor,
  noteWorkflow,
  runs,
  sendToVault,
  setVault,
  textForVault,
  vaultOf,
  workflowOf,
} from "../vault.js";
import type { Recordings } from "./recordings.js";
import type { Tending } from "./tending.js";

/** What {@link MeetingVaults} needs of the rest of the chat. */
export type MeetingVaultsDeps = {
  readonly tables: Pick<Tables, "recordings">;
  readonly callers: Pick<Callers, "checksIdentity">;
  readonly servers: Pick<Servers, "loadServer">;
  readonly access: Pick<Access, "assertCanUseServer">;
  readonly voice: Pick<VoiceRooms, "voiceUser">;
  readonly tending: Pick<
    Tending,
    | "managesDrive"
    | "recordingChanged"
    | "tendRecordings"
    | "tendVaults"
    | "vaultDeps"
  >;
  readonly meetings: Pick<Recordings, "ownRecording">;
};

/** Lets people choose a server's vault, and send meetings there. */
export class MeetingVaults {
  constructor(private readonly deps: MeetingVaultsDeps) {}

  /** Where this server's meetings go, for whoever runs the server. */
  async meetingVault(request: Context, serverId: string, userId: string) {
    const actor = await this.assertRunsServer(request, serverId, userId);
    const deps = await this.deps.tending.vaultDeps();
    const vault = await vaultOf(deps.db, serverId);
    const workflow = await workflowOf(deps.db, vault?.set_by ?? actor);
    return {
      driveId: vault?.drive_id ?? null,
      driveName: vault?.drive_name ?? null,
      setBy: vault?.set_by ?? null,
      allowed: vault ? await deps.mayChoose(vault) : true,
      runs: runs(workflow, Date.now()),
      workflowId: workflow?.workflow_id ?? null,
      ownWorkflowId: (await workflowOf(deps.db, actor))?.workflow_id ?? null,
      choices: await this.vaultsOf(request),
    };
  }

  /** The knowledge vaults the caller manages. */
  private async vaultsOf(request: Context) {
    const { read } = request.clients;
    const found: Array<{ id: string; name: string }> = [];
    let page = await read.find({ type: "powerhouse/document-drive" });
    for (;;) {
      for (const drive of page.results) {
        if (
          (await this.isVault(read, drive)) &&
          (await this.deps.tending.managesDrive(
            drive.header.id,
            request.user?.address,
          ))
        ) {
          found.push({ id: drive.header.id, name: driveName(drive) });
        }
      }
      if (!page.next) break;
      page = await page.next();
    }
    return found.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** As the vault app tells its drives from others. */
  private async isVault(read: ReadClient, drive: PHDocument) {
    const app = drive.header.meta?.preferredEditor;
    if (app) return app === "knowledge-vault";
    const marks = await read.find({
      type: "bai/vault-config",
      parentId: drive.header.id,
    });
    return marks.results.length > 0;
  }

  private async assertRunsServer(
    request: Context,
    serverId: string,
    userId: string,
  ): Promise<string> {
    const actor = this.deps.voice.voiceUser(request, userId);
    await this.deps.access.assertCanUseServer(serverId, request, actor);
    const { state } = await this.deps.servers.loadServer(
      request.clients.read,
      serverId,
    );
    if (!can(state, actor, "MANAGE_SERVER")) {
      throw new ForbiddenError("to change where meetings go");
    }
    return actor;
  }

  /** Sends this server's meetings to a vault from now on, or to none. */
  async chooseVault(
    request: Context,
    serverId: string,
    userId: string,
    driveId: string | null,
    workflowId: string | null,
  ): Promise<void> {
    const actor = await this.assertRunsServer(request, serverId, userId);
    const db = await this.deps.tables.recordings();
    if (driveId === null) {
      await setVault(db, serverId, null, Date.now());
      return;
    }
    // Where anyone may claim to be anyone, so could who fetches the text.
    if (!this.deps.callers.checksIdentity()) {
      throw new GraphQLError(
        "This Switchboard doesn't check who is who, so meetings stay here.",
        { extensions: { code: "RECORDING_OFF" } },
      );
    }
    const { read } = request.clients;
    // Only who manages the vault may fill it.
    if (
      !(await this.deps.tending.managesDrive(driveId, request.user?.address))
    ) {
      throw new ForbiddenError("to choose this vault");
    }
    const drive = await read.get(driveId);
    if (!(await this.isVault(read, drive))) {
      throw new GraphQLError("That drive isn't a knowledge vault.", {
        extensions: { code: "NOT_A_VAULT" },
      });
    }
    if (workflowId) await noteWorkflow(db, actor, { workflow_id: workflowId });
    await setVault(
      db,
      serverId,
      { driveId: drive.header.id, name: driveName(drive), by: actor },
      Date.now(),
    );
    this.deps.tending.tendRecordings();
  }

  /** Has a meeting brought to the vault that doesn't go there by itself. */
  async sendMeeting(
    request: Context,
    args: { serverId: string; recordingId: string; userId: string },
  ): Promise<void> {
    const row = await this.deps.meetings.ownRecording(request, args);
    const refused = await sendToVault(
      await this.deps.tables.recordings(),
      row,
      this.deps.voice.voiceUser(request, args.userId),
    );
    if (refused) {
      const why = {
        NOT_TOLD:
          "The people in this meeting weren't told that it may go to a knowledge vault, so it stays here.",
        VAULT_OFF:
          "The knowledge vault these people were told about isn't set up any more.",
        NOT_READY: "The text of this meeting isn't ready yet.",
      }[refused];
      throw new GraphQLError(why, { extensions: { code: refused } });
    }
    this.deps.tending.recordingChanged(row);
    this.deps.tending.tendRecordings();
  }

  /** What the caller's workflow is to bring to a vault now. */
  async meetingsForVault(request: Context, userId: string) {
    const due = await meetingsFor(
      await this.deps.tending.vaultDeps(),
      this.deps.voice.voiceUser(request, userId),
    );
    // Also tries again what failed since.
    this.deps.tending.tendVaults();
    return due;
  }

  async meetingForVault(request: Context, recordingId: string, userId: string) {
    return textForVault(
      await this.deps.tending.vaultDeps(),
      recordingId,
      this.deps.voice.voiceUser(request, userId),
    );
  }
}
