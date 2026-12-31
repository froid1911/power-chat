/**
 * The Power Chat drive app. Every drive is one chat server, held in the
 * drive's Chat Server document, which the app sets up on the first visit.
 * History, search and live events come from the power-chat-api subgraph on
 * Switchboard.
 */
import { useSetPHAppConfig } from "@powerhousedao/reactor-browser";
import type { EditorProps } from "document-model";
import { memo } from "react";
import { PowerChatApp } from "./components/App.js";
import { editorConfig } from "./config.js";

/**
 * Connect draws its editor anew with each change in its own copies of the
 * drives, hundreds of times while they arrive. The app reads the server
 * itself, so that is no news to it.
 */
const App = memo(PowerChatApp);

export default function Editor(_props: EditorProps) {
  useSetPHAppConfig(editorConfig);
  return (
    <div className="h-full w-full">
      <App />
    </div>
  );
}
