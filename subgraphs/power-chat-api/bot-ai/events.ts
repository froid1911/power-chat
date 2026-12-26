/** Reads an answer while it is being written. */
import { asObject, type Json } from "./providers.js";

/** Neither a word nor a sign of life for too long. */
export class Silence extends Error {}

/**
 * What the work gives, or `Silence` after so long. Whoever wants to stop
 * doesn't wait for a service, or a tool, that doesn't listen.
 */
export async function within<T>(
  work: Promise<T>,
  ms: number,
  stopped: Promise<never>,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Silence()), ms);
  });
  // Whichever loses still ends somehow, and nobody is there for it any more.
  work.catch(() => undefined);
  try {
    return await Promise.race([work, late, stopped]);
  } finally {
    clearTimeout(timer);
  }
}

/** Each event of the stream, or the one answer of a service that sent none. */
export async function* eventsOf(
  response: Response,
  silenceMs: number,
  stopped: Promise<never>,
): AsyncGenerator<Json> {
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const streams = /event-stream/i.test(
    response.headers.get("content-type") ?? "",
  );
  let rest = "";
  try {
    for (;;) {
      const { done, value } = await within(reader.read(), silenceMs, stopped);
      rest += done ? decoder.decode() : decoder.decode(value, { stream: true });
      if (streams) {
        const lines = rest.split(/\r\n|\r|\n/);
        rest = done ? "" : (lines.pop() ?? "");
        for (const line of lines) {
          const event = eventIn(line);
          if (event) yield event;
        }
      }
      if (done) break;
    }
    if (!streams) {
      const whole = parsed(rest);
      if (whole) yield whole;
    }
  } finally {
    // Tells the service to stop writing, if it still is.
    reader.cancel().catch(() => undefined);
  }
}

/** Lines that start with a colon only keep the connection open. */
const eventIn = (line: string) =>
  line.startsWith("data:") ? parsed(line.slice(5)) : null;

function parsed(text: string): Json | null {
  try {
    const value: unknown = JSON.parse(text);
    return asObject(Array.isArray(value) ? value[0] : value);
  } catch {
    return null;
  }
}
