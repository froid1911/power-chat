/** What the two ways to talk to a model have in common. */
import type { Json } from "./providers.js";
import type { BotProvider, BotTool, Part, Turn } from "./types.js";

export type Call = { id: string; name: string; args: string };

export type Usage = {
  in: number;
  out: number;
  cached: number;
  kept: number;
  /** What the service itself says it cost. */
  costUsd: number | null;
};

/** One answer of the model: a text, or tools it wants used. */
export type Said = {
  text: string;
  calls: Call[];
  /** NOTHING: it never said that it was done, so it isn't. */
  end: "DONE" | "CUT" | "REFUSED" | "NOTHING";
  usage: Usage | null;
  /** To be sent along with the next request, as it was. */
  back: Json[];
};

export type Request = {
  provider: BotProvider;
  model: string;
  tools: BotTool[];
  mayUseTools: boolean;
  mostOut: number;
  strictPrivacy: boolean;
  /** The same for all requests of one answer, so they end up in one place. */
  session: string;
  pdfs: Pdfs;
  /** False once it has turned out that nothing is found again. */
  caches: boolean;
};

/** AS_TEXT: OpenRouter turns them into text for a model that can't. */
export type Pdfs = "YES" | "AS_TEXT" | "NO";

export interface Reader {
  /** Characters so far, thoughts included. */
  readonly written: number;
  take(event: Json): void;
  end(): Said;
}

export interface Format {
  begin(system: string, turns: Turn[]): Json[];
  body(messages: Json[], request: Request): Json;
  reader(): Reader;
  /** What the tools gave, in the order they were asked for. */
  results(given: Array<{ call: Call; text: string }>): Json[];
  person(parts: Part[]): Json;
}

const PICTURES = /^image\/(png|jpeg|webp|gif)$/i;

/** Only what a request can carry. The rest is said in words, not dropped. */
export function sendable(parts: Part[], pdfs: Pdfs): Part[] {
  return parts.flatMap((part): Part[] => {
    if (part.type === "text") return part.text.trim() === "" ? [] : [part];
    if (part.type === "picture") {
      return PICTURES.test(part.mimeType)
        ? [part]
        : [{ type: "text", text: "(A picture of a kind you can't read.)" }];
    }
    return pdfs !== "NO" && part.mimeType === "application/pdf"
      ? [part]
      : [{ type: "text", text: `(The file ${part.name}: you can't read it.)` }];
  });
}

export const wordsOf = (parts: Part[]): string =>
  parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n\n");

export const dataUrl = (mimeType: string, bytes: Uint8Array): string =>
  `data:${mimeType.toLowerCase()};base64,${Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64")}`;
