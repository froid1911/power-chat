/** Where a page of history begins or ends, as text that the app hands back. */
import { GraphQLError } from "graphql";

/** Where a page of history begins or ends. */
export function encodeCursor(row: {
  created_at: string;
  message_id: string;
}): string {
  return `${row.created_at}|${row.message_id}`;
}

export function decodeCursor(cursor: string): [string, string] {
  const at = cursor.indexOf("|");
  if (at < 1) throw new GraphQLError("The cursor is not valid.");
  return [cursor.slice(0, at), cursor.slice(at + 1)];
}
