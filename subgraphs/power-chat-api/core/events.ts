/** Telling the open apps that a server or a conversation changed. */
import { type ChatEvent, publish } from "../bus.js";
import { cache } from "./cache.js";
import { now } from "./time.js";

/** Tells of a change to a server or conversation, which is then read anew. */
export function changed(event: ChatEvent): void {
  cache().glances?.delete(event.serverId);
  publish(event);
}

/** Tells open clients to read the server document again. */
export function serverUpdated(serverId: string): void {
  changed({ kind: "SERVER_UPDATED", serverId, at: now() });
}
