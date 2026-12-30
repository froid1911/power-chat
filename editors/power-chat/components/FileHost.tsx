/**
 * Opens files large, for all of the chat. The dialog and all that reads files
 * is loaded with the first one.
 */
import { type ReactNode, useCallback, useEffect, useState } from "react";
import type { Attachment, ChatMessage } from "../lib/api.js";
import { useBack } from "../lib/back.js";
import { OpenFile } from "../lib/file-bytes.js";
import { loadAgain } from "../lib/load-part.js";
import type { FileDialog } from "./FileDialog.js";
import { Modal } from "./ui.js";

type Opened = {
  message: ChatMessage;
  file: Attachment;
  from: HTMLElement;
  bytes?: Blob;
};

export function FileHost({ children }: { children: ReactNode }) {
  const [opened, setOpened] = useState<Opened | null>(null);
  const [parts, setParts] = useState<{ Dialog: typeof FileDialog } | null>(
    null,
  );
  const [failed, setFailed] = useState(false);
  const isOpen = opened !== null;
  const close = useCallback(() => setOpened(null), []);
  const open = useCallback(
    (
      message: ChatMessage,
      file: Attachment,
      from: HTMLElement,
      bytes?: Blob,
    ) => {
      setFailed(false);
      setOpened({ message, file, from, bytes });
    },
    [],
  );
  useBack(isOpen, close);
  useEffect(() => {
    if (!isOpen || parts) return;
    loadAgain(() => import("./FileDialog.js")).then(
      ({ FileDialog }) => setParts({ Dialog: FileDialog }),
      () => setFailed(true),
    );
  }, [isOpen, parts]);
  return (
    <OpenFile.Provider value={open}>
      {children}
      {/* It stays the same one under the dialog: another would flicker. */}
      {opened && !failed && (
        <div
          className="pc-file-cover fixed inset-0 z-[60] bg-[#0d0a14]/75"
          onClick={close}
        />
      )}
      {opened &&
        (parts ? (
          <parts.Dialog {...opened} onClose={close} />
        ) : (
          failed && (
            <Modal fixed title={opened.file.fileName} onClose={close}>
              <p className="text-[14.5px] text-[var(--pc-text-2)]">
                What shows files couldn't be loaded. Look at your connection,
                and open it again. If that doesn't help, reload the page: there
                may be a new version.
              </p>
            </Modal>
          )
        ))}
    </OpenFile.Provider>
  );
}
