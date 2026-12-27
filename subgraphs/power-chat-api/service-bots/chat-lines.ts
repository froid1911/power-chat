/**
 * What services write, one after another in each chat: the messages of one
 * chat never wait for those of another.
 */
import { WaitingLine } from "../webhook-intake.js";

const MAX_WAITING = 20;

export class ChatLines {
  private readonly lines = new Map<string, WaitingLine>();

  of(serverId: string): WaitingLine {
    for (const [id, line] of this.lines) {
      if (line.isEmpty) this.lines.delete(id);
    }
    const line = this.lines.get(serverId) ?? new WaitingLine(MAX_WAITING);
    this.lines.set(serverId, line);
    return line;
  }
}
