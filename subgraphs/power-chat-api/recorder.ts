/** LiveKit's recorder (Egress): one file for each microphone. */
import type { StorageConfig } from "./storage.js";
import { signToken, type VoiceConfig } from "./voice.js";

export type RecorderFile = {
  egressId: string;
  key: string;
  /** Still writing, or done with or without a file. */
  state: "RUNNING" | "DONE" | "FAILED";
  /** Milliseconds; when the file's first moment was. */
  startedAt: number | null;
  /** How long it is, once it is done. */
  lengthMs: number | null;
  error: string | null;
};

export interface Recorder {
  start(room: string, trackId: string, key: string): Promise<string>;
  /** Fine when it has ended already. */
  stop(egressId: string): Promise<void>;
  /** Null when the recorder doesn't know it any more. */
  find(egressId: string): Promise<RecorderFile | null>;
  /** What it recorded or records in a room. */
  inRoom(room: string): Promise<RecorderFile[]>;
}

type Item = {
  egress_id: string;
  status?: string;
  started_at?: string;
  error?: string;
  track?: { file?: { filepath?: string } };
  file_results?: Array<{
    filename?: string;
    started_at?: string;
    duration?: string;
  }>;
};

const RUNNING = ["EGRESS_STARTING", "EGRESS_ACTIVE", "EGRESS_ENDING"];
/** LiveKit counts in billionths of a second, more than a number can hold. */
const toMs = (ns: string | undefined) =>
  ns && ns !== "0" ? Number(BigInt(ns) / 1_000_000n) : null;

function fileOf(item: Item): RecorderFile {
  const result = item.file_results?.[0];
  const status = item.status ?? "EGRESS_STARTING";
  return {
    egressId: item.egress_id,
    key: item.track?.file?.filepath ?? result?.filename ?? "",
    state: RUNNING.includes(status)
      ? "RUNNING"
      : // It hit its limit: what was recorded until then is there.
        status === "EGRESS_COMPLETE" || status === "EGRESS_LIMIT_REACHED"
        ? "DONE"
        : "FAILED",
    startedAt: toMs(result?.started_at) ?? toMs(item.started_at),
    lengthMs: toMs(result?.duration),
    error: item.error || null,
  };
}

export function liveKitRecorder(
  voice: VoiceConfig,
  /** Without one it can still be stopped. */
  storage: StorageConfig | null,
  request: typeof fetch = fetch,
): Recorder {
  const call = async <T>(method: string, body: object): Promise<T> => {
    const token = signToken(voice, { video: { roomRecord: true } }, 60);
    const response = await request(
      `${voice.api}/twirp/livekit.Egress/${method}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
        // Starting waits for a recorder with room to answer.
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!response.ok) {
      const said = (await response.json().catch(() => null)) as {
        code?: string;
      } | null;
      throw Object.assign(
        new Error(`The recorder answered ${response.status} to ${method}`),
        { code: said?.code },
      );
    }
    return (await response.json()) as T;
  };
  return {
    async start(room, trackId, key) {
      if (!storage) throw new Error("The recording storage isn't set up.");
      const started = await call<Item>("StartTrackEgress", {
        room_name: room,
        track_id: trackId,
        file: {
          filepath: key,
          disable_manifest: true,
          s3: {
            access_key: storage.accessKey,
            secret: storage.secretKey,
            region: storage.region,
            endpoint: storage.endpoint,
            bucket: storage.bucket,
            force_path_style: true,
          },
        },
      });
      return started.egress_id;
    },
    async stop(egressId) {
      await call("StopEgress", { egress_id: egressId }).catch(
        (error: { code?: string }) => {
          if (
            error.code !== "not_found" &&
            error.code !== "failed_precondition"
          ) {
            throw error;
          }
        },
      );
    },
    async find(egressId) {
      const { items } = await call<{ items?: Item[] }>("ListEgress", {
        egress_id: egressId,
      }).catch((error: { code?: string }) => {
        if (error.code !== "not_found") throw error;
        return { items: [] };
      });
      return items?.[0] ? fileOf(items[0]) : null;
    },
    async inRoom(room) {
      const { items } = await call<{ items?: Item[] }>("ListEgress", {
        room_name: room,
      });
      return (items ?? []).map(fileOf);
    },
  };
}
