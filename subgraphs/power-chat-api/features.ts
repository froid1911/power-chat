/** What this Switchboard can do for the app; it shows only what works here. */
import { serverAttachments } from "../../processors/message-index/server-attachments.js";
import type { Callers } from "./access/callers.js";
import {
  blockedFileTypes,
  MAX_ATTACHMENTS,
  maxFileBytes,
} from "./attachments.js";
import type { BotHost } from "./hosting/bot-host.js";
import type { HookHost } from "./hosting/hook-host.js";
import type { Recordings } from "./meetings/recordings.js";
import { keepDays } from "./recording.js";
import type { Routes } from "./routes.js";
import { clamavConfig } from "./scan.js";
import { summarizedBy, summaryConfig } from "./summary.js";
import { transcribedBy, transcriptionConfig } from "./transcribe.js";
import { voiceConfig } from "./voice.js";

/** What {@link Features} needs of the rest of the chat. */
export type FeaturesDeps = {
  readonly callers: Pick<Callers, "checksIdentity">;
  readonly meetings: Pick<Recordings, "canRecord">;
  readonly botHost: Pick<BotHost, "bots">;
  readonly hookHost: Pick<HookHost, "outgoing" | "webhooks">;
  readonly paths: Pick<
    Routes,
    "filesPath" | "leavePath" | "recordingsPath" | "runPath"
  >;
};

/** Tells the app what it may offer. */
export class Features {
  constructor(private readonly deps: FeaturesDeps) {}

  /** What the app may offer here: files, and GIF search. */
  features() {
    const transcription = transcriptionConfig();
    const summary = summaryConfig();
    return {
      files:
        this.deps.paths.filesPath !== null && serverAttachments() !== undefined,
      filesPath: this.deps.paths.filesPath,
      leavePath: this.deps.paths.leavePath,
      runPath: this.deps.paths.runPath,
      maxFileBytes: maxFileBytes(),
      maxFiles: MAX_ATTACHMENTS,
      blockedFileTypes: blockedFileTypes(),
      virusScan: clamavConfig() !== null,
      gifs: Boolean(process.env.GIPHY_API_KEY),
      voice: voiceConfig() !== null,
      recording: this.deps.meetings.canRecord(),
      recordingsPath: this.deps.paths.recordingsPath,
      recordingDays: keepDays(),
      transcribedBy: transcription && transcribedBy(transcription),
      // An app from before 1.15.0 that is still open asks for names only
      // when this is set. It finds no pictures there.
      picturesPath: this.deps.callers.checksIdentity() ? "/pictures" : null,
      summarizedBy: summary && summarizedBy(summary),
      checksIdentity: this.deps.callers.checksIdentity(),
      webhooks: this.deps.hookHost.webhooks.isOn,
      outgoingWebhooks: this.deps.hookHost.outgoing.isOn,
      bots: this.deps.botHost.bots.isOn,
      botKeys: this.deps.botHost.bots.keepsKeys,
      botApps: this.deps.botHost.bots.isOn,
      botJobs: this.deps.botHost.bots.isOn,
      botChanges: this.deps.botHost.bots.isOn,
      botTasks: this.deps.botHost.bots.isOn,
      botTriggers: this.deps.botHost.bots.isOn,
    };
  }
}
