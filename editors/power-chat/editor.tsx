/**
 * The Power Chat drive app. Every drive is one chat server, held in the
 * drive's Chat Server document, which the app sets up on the first visit.
 * History, search and live events come from the power-chat-api subgraph on
 * Switchboard.
 */
import { useSetPHAppConfig } from "@powerhousedao/reactor-browser";
import type { EditorProps } from "document-model";
import { PowerChatApp } from "./components/App.js";
import { editorConfig } from "./config.js";

export default function Editor(_props: EditorProps) {
  useSetPHAppConfig(editorConfig);
  return (
    <div className="h-full w-full">
      <PowerChatApp />
    </div>
  );
}
