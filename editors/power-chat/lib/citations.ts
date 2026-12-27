/**
 * What a bot's answer says of where it comes from: a note, a lead or another
 * document of an app next to the chat. The server writes the links, the app
 * shows them as numbers and as a list; what they look like is agreed here.
 */

/** A document in another drive, as a link in a message names it. */
export type Source = {
  driveId: string;
  documentId: string;
  /** Its document type; only the list at the end says it. */
  kind: string | null;
  /** A page of its app instead: what follows the address of the drive. */
  at?: string;
};

/** What `[1](<?drive=…&document=…>)` leads to; null for any other link. */
export function sourceIn(to: string): Source | null {
  if (!to.startsWith("?drive=")) return null;
  const params = new URLSearchParams(to);
  const driveId = params.get("drive");
  const documentId = params.get("document");
  if (!driveId || !documentId) return null;
  return { driveId, documentId, kind: params.get("kind") };
}

/** The bot that offers a private answer, and the question it is about. */
export type Offer = { botId: string; questionId: string };

/** What `[Ask me privately](<?ask=…&message=…>)` offers; null for any other. */
export function offerIn(to: string): Offer | null {
  if (!to.startsWith("?ask=")) return null;
  const params = new URLSearchParams(to);
  const botId = params.get("ask");
  const questionId = params.get("message");
  return botId && questionId ? { botId, questionId } : null;
}

const KINDS: Record<string, string> = {
  "bai/knowledge-note": "Note",
  "bai/moc": "Map",
  "bai/tension": "Contradiction",
  "bai/research-claim": "Claim",
  "bai/wbs": "Work plan",
  "powerhouse/scopeofwork": "Scope of work",
  "grant-management/call": "Grant call",
  "grant-management/source": "Grant source",
};

/** A document type in words: "Lead", "Investor list". */
export function kindName(type: string): string {
  if (Object.hasOwn(KINDS, type)) return KINDS[type];
  const words = (type.split("/").at(-1) ?? "").replace(/[-_]+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : "Document";
}

/** What a kind is drawn as, where it has a picture of its own. */
export function kindLook(
  type: string | null,
): "note" | "map" | "contradiction" | "deal" | "person" | "document" {
  switch (type) {
    case "bai/knowledge-note":
      return "note";
    case "bai/moc":
      return "map";
    case "bai/tension":
      return "contradiction";
    case "powerbd/lead":
    case "powerbd/opportunity":
      return "deal";
    case "powerbd/contact":
      return "person";
    default:
      return "document";
  }
}
