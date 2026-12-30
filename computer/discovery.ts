/**
 * Finds the AI models that run on this computer. Only looks: nothing is
 * loaded or changed. Taken over from knowledge-vault-app
 * (sidecar/src/model-discovery.ts), same owner, same licence.
 */
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { portOf } from "./address.js";
import {
  asCount,
  asList,
  asObject,
  asText,
  type Json,
  parsed,
  readText,
} from "./json.js";
import { type Model, MOST_MODELS } from "./types.js";

/** Asked even if the system doesn't say who listens. */
const USUAL_PORTS = [11434, 1234, 8080, 8000, 13305, 1337, 4891, 5001];

export type Found = { address: string; title: string; models: Model[] };

/** Linux, /proc/net/tcp: who listens on this computer's own address or on all. */
export function portsInProc(text: string): number[] {
  return text
    .split("\n")
    .slice(1)
    .flatMap((line) => {
      const [, local = "", , state] = line.trim().split(/\s+/);
      const [ip = "", port = ""] = local.split(":");
      // Java writes 127.0.0.1 as an IPv6 address: ::ffff:127.0.0.1.
      const isHere =
        /^0+$/.test(ip) ||
        /^(0{16}FFFF0000.{6}|.{6})7F$/i.test(ip) ||
        /^0{24}01000000$/.test(ip);
      return state === "0A" && isHere ? [Number.parseInt(port, 16)] : [];
    });
}

/** macOS, `lsof -F n`: `n127.0.0.1:8080`, `n*:11434`, `n[::1]:1234`. */
export const portsInLsof = (text: string): number[] =>
  text.split("\n").flatMap((line) => {
    const found = /^n(?:\*|127\.[\d.]+|localhost|\[::1?\]):(\d+)$/.exec(
      line.trim(),
    );
    return found ? [Number(found[1])] : [];
  });

/**
 * Windows, `netstat -ano`. The word for "listening" is translated there, so
 * such a line is known by its other end: 0.0.0.0:0 or [::]:0.
 */
export const portsInNetstat = (text: string): number[] =>
  text.split("\n").flatMap((line) => {
    const found =
      /^TCP\s+(?:127\.[\d.]+|0\.0\.0\.0|\[::1?\]):(\d+)\s+(?:0\.0\.0\.0|\[::\]):0\s/.exec(
        line.trim(),
      );
    return found ? [Number(found[1])] : [];
  });

const outputOf = (program: string, args: string[]) =>
  new Promise<string>((resolve) => {
    // lsof can hang for good on a dead network drive.
    const late = setTimeout(() => resolve(""), 8_000);
    execFile(
      program,
      args,
      { timeout: 6_000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (_error, stdout) => {
        clearTimeout(late);
        resolve(stdout);
      },
    );
  });

function fileText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

async function listeningPorts(): Promise<number[]> {
  if (process.platform === "win32") {
    // The whole path: else Windows looks in the folder one is in first.
    const windows = process.env.SystemRoot || "C:\\Windows";
    return portsInNetstat(
      await outputOf(`${windows}\\System32\\netstat.exe`, ["-ano"]),
    );
  }
  if (process.platform === "darwin") {
    const args = ["-b", "-w", "-nP", "-iTCP", "-sTCP:LISTEN", "-F", "n"];
    return portsInLsof(await outputOf("/usr/sbin/lsof", args));
  }
  return [
    ...portsInProc(fileText("/proc/net/tcp")),
    ...portsInProc(fileText("/proc/net/tcp6")),
  ];
}

const QUICK_MS = 700;

async function look(url: string, body?: Json): Promise<Json | null> {
  try {
    const response = await fetch(url, {
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      redirect: "error",
      signal: AbortSignal.timeout(body ? 3_000 : QUICK_MS),
    });
    if (!response.ok) return null;
    return asObject(parsed(await readText(response, 8 * 1024 * 1024)));
  } catch {
    return null;
  }
}

const listIn = (body: Json | null, field: string): Json[] | null =>
  body && Array.isArray(body[field])
    ? asList(body[field]).flatMap((one): Json[] => {
        const entry = asObject(one);
        return entry ? [entry] : [];
      })
    : null;

/** An older Ollama without a model says null instead of an empty list. */
const modelsIn = (body: Json | null): Json[] | null =>
  body && body.object === "list" && body.data === null
    ? []
    : listIn(body, "data");

/** What a model server is and has. Null if there is none at that address. */
export async function lookAt(typed: string): Promise<Found | null> {
  // With or without the "/v1" at its end; Lemonade has "/api/v1".
  const root = typed.replace(/(\/api)?\/v1$/, "");
  let address = `${root}/v1`;
  let list = modelsIn(await look(`${address}/models`));
  if (!list) {
    address = `${root}/api/v1`;
    list = modelsIn(await look(`${address}/models`));
  }
  if (!list) return null;
  const models = list.flatMap((entry): Model[] => {
    const id = asText(entry.id);
    const contextTokens = asCount(entry.max_model_len);
    return id ? [{ id, ...(contextTokens ? { contextTokens } : {}) }] : [];
  });
  const known = await kindOf(root, address, models);
  return { address, ...known, models: known.models.slice(0, MOST_MODELS) };
}

async function kindOf(
  root: string,
  address: string,
  models: Model[],
): Promise<{ title: string; models: Model[] }> {
  const [llama, ollama, studio, kobold, version] = await Promise.all([
    look(`${root}/props`),
    look(`${root}/api/version`),
    look(`${root}/api/v0/models`),
    look(`${root}/api/extra/version`),
    look(`${root}/version`),
  ]);
  const settings = asObject(llama && llama.default_generation_settings);
  if (llama && (settings || "total_slots" in llama)) {
    const contextTokens =
      asCount(settings && settings.n_ctx) || asCount(llama.n_ctx);
    const reads = asObject(llama.modalities);
    return {
      title: "llama.cpp",
      models: models.map((model) => ({
        ...model,
        ...(contextTokens ? { contextTokens } : {}),
        ...(reads ? { pictures: reads.vision === true } : {}),
      })),
    };
  }
  if (ollama && asText(ollama.version)) {
    return { title: "Ollama", models: await inOllama(root, models) };
  }
  const listed = listIn(studio, "data");
  if (listed) return { title: "LM Studio", models: inStudio(listed, models) };
  if (kobold && /kobold/i.test(asText(kobold.result))) {
    return { title: "KoboldCpp", models };
  }
  if (
    version &&
    asText(version.version) &&
    models.some((model) => model.contextTokens)
  ) {
    return { title: "vLLM", models };
  }
  const port = portOf(address);
  if (port === 13305 || address.endsWith("/api/v1")) {
    return { title: "Lemonade", models };
  }
  if (port === 1337) return { title: "Jan", models };
  if (port === 4891) return { title: "GPT4All", models };
  return { title: "AI on this computer", models };
}

/** What Ollama says of each model doesn't change while it is there. */
const shown = new Map<string, Json>();

async function inOllama(root: string, models: Model[]): Promise<Model[]> {
  const [tags, running] = await Promise.all([
    look(`${root}/api/tags`),
    look(`${root}/api/ps`),
  ]);
  const details = new Map(
    (listIn(tags, "models") || []).map((one) => [asText(one.name), one]),
  );
  const loaded = new Map(
    (listIn(running, "models") || []).map((one) => [asText(one.name), one]),
  );
  const all = await Promise.all(
    models.slice(0, 2 * MOST_MODELS).map(async (model): Promise<Model[]> => {
      const detail = details.get(model.id) || {};
      // It only stands in the list here and runs at Ollama's: the question
      // would leave this computer.
      if (asText(detail.remote_host) || /[:-]cloud$/.test(model.id)) return [];
      const key = `${root} ${model.id} ${asText(detail.digest)}`;
      const about =
        shown.get(key) || (await look(`${root}/api/show`, { model: model.id }));
      if (about) shown.set(key, about);
      const can = about && about.capabilities;
      if (Array.isArray(can) && !can.includes("completion")) return [];
      const contextTokens = asCount(
        (loaded.get(model.id) || {}).context_length,
      );
      return [
        {
          ...model,
          ...(contextTokens ? { contextTokens } : {}),
          ...(Array.isArray(can)
            ? { pictures: can.includes("vision"), tools: can.includes("tools") }
            : {}),
        },
      ];
    }),
  );
  return all.flat();
}

function inStudio(listed: Json[], models: Model[]): Model[] {
  const details = new Map(listed.map((one) => [asText(one.id), one]));
  return models.flatMap((model): Model[] => {
    const detail = details.get(model.id);
    if (!detail) return [model];
    if (detail.type === "embeddings") return [];
    const contextTokens =
      asCount(detail.loaded_context_length) ||
      asCount(detail.max_context_length);
    const can = detail.capabilities;
    return [
      {
        ...model,
        pictures: detail.type === "vlm",
        ...(contextTokens ? { contextTokens } : {}),
        ...(Array.isArray(can) ? { tools: can.includes("tool_use") } : {}),
      },
    ];
  });
}

/** The same. Some listen only on the IPv6 one of this computer's addresses. */
export async function lookAtBoth(address: string): Promise<Found | null> {
  const other = address.replace("//127.0.0.1", "//[::1]");
  // Both at once: one that hangs is slow.
  const both = await Promise.all([
    lookAt(address),
    other === address ? null : lookAt(other),
  ]);
  const withModels = both.find((one) => one && one.models.length > 0);
  return withModels || both[0] || both[1];
}

/** Every one on this computer that answers and has a model. */
export async function findModels(): Promise<Found[]> {
  const ports = new Set([...(await listeningPorts()), ...USUAL_PORTS]);
  const found = await Promise.all(
    [...ports].map((port) => lookAtBoth(`http://127.0.0.1:${port}`)),
  );
  return found
    .flatMap((one) => (one && one.models.length > 0 ? [one] : []))
    .sort((a, b) => portOf(a.address) - portOf(b.address));
}
