/** Looking into data of unknown shape: from the network, or from a file. */
export type Json = Record<string, unknown>;

export const asObject = (value: unknown): Json | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Json)
    : null;

export const asList = (value: unknown): unknown[] =>
  Array.isArray(value) ? (value as unknown[]) : [];

export const asText = (value: unknown): string =>
  typeof value === "string" ? value : "";

/** A number above zero, or null. */
export const asCount = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : null;

/** Null if it isn't JSON. */
export function parsed(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export function pick(from: Json, fields: readonly string[]): Json {
  const some: Json = {};
  for (const field of fields) {
    if (from[field] !== undefined) some[field] = from[field];
  }
  return some;
}

export class TooLong extends Error {}

/** The whole body, but never more than `most` bytes. */
export async function readText(
  response: Response,
  most: number,
): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const pieces: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(pieces).toString("utf8");
    size += value.length;
    if (size > most) {
      reader.cancel().catch(() => undefined);
      throw new TooLong("The answer is too long.");
    }
    pieces.push(value);
  }
}
