/** Copies code out of a message: a whole block, or a few words of it in a line. */
import { createContext, type ReactNode, useContext } from "react";
import { isHandheld } from "../lib/active.js";
import { useCopied } from "../lib/use-copied.js";
import { CheckIcon, CopyIcon } from "./icons.js";

/** Whether code in a line can be copied there: not in a link or a preview. */
export const CopiesCode = createContext(false);

/** At the top right of a block, over the lines that pass under it. */
export function CopyBlock({ code }: { code: string }) {
  const { copied, says, copy } = useCopied(code);
  return (
    <button
      type="button"
      className="pc-copy-block"
      aria-label="Copy the code"
      title="Copy"
      data-copied={copied ?? undefined}
      onClick={() => void copy()}
    >
      {copied ? <CheckIcon size={15} /> : <CopyIcon size={15} />}
      <span role="status" className="empty:hidden">
        {says}
      </span>
    </button>
  );
}

/** Code in a line. Its button comes with the mouse; a finger taps the code. */
export function Snippet({ children: code }: { children: string }): ReactNode {
  const copies = useContext(CopiesCode);
  return copies ? <Copied code={code} /> : <code>{code}</code>;
}

function Copied({ code }: { code: string }) {
  const { copied, says, copy } = useCopied(code);
  return (
    <span className="pc-snippet" data-copied={copied ?? undefined}>
      <code
        onClick={() => {
          if (isHandheld() && !window.getSelection()?.toString()) void copy();
        }}
      >
        {code}
      </code>
      {/* Where the code ends, which may be on the next line. */}
      <span className="pc-snippet-end">
        <button
          type="button"
          // A line may hold many, and Tab would stop at each.
          tabIndex={-1}
          aria-label={`Copy ${code}`}
          title={says || "Copy"}
          onClick={() => void copy()}
        >
          {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
        </button>
      </span>
      <span role="status" className="sr-only select-none">
        {says}
      </span>
    </span>
  );
}
