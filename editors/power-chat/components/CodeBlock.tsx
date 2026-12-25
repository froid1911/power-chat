/**
 * Code written into a message. Its colours come when it is near the screen,
 * with the reader of files, which a chat without code never loads. Until then,
 * and where that fails, it is plain: the same letters in the same places. A web
 * page is shown as the page, and its code on a press.
 */
import {
  memo,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { ChatMessage } from "../lib/api.js";
import { drawsItself, isWebPage, pageFile } from "../lib/code-block.js";
import { OpenFile } from "../lib/file-bytes.js";
import { BoxFrame, useBoxes, useDownload, useSeen } from "./MessageFiles.js";

/** Of the last blocks on the screen, so that they don't come up plain again. */
const kept = new Map<string, ReactNode>();
const MOST_KEPT = 100;

function useColours(code: string, language: string, seen: boolean): ReactNode {
  const key = `${language}\n${code}`;
  const [, setLoaded] = useState(0);
  useEffect(() => {
    if (!seen || !language || kept.has(key)) return;
    let gone = false;
    const colour = async () => {
      const { coloured } = await import("./CodeColours.js");
      kept.set(key, await coloured(code, language));
      const [oldest] = kept.keys();
      if (kept.size > MOST_KEPT) kept.delete(oldest);
      if (!gone) setLoaded((n) => n + 1);
    };
    // It can be read as it is.
    colour().catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [code, language, key, seen]);
  return kept.get(key) ?? code;
}

/** A web page that was written into a message, in the box that files have. */
function PageBlock({ code, message }: { code: string; message: ChatMessage }) {
  const [ref, seen] = useSeen<HTMLDivElement>();
  const { FileBox, failed } = useBoxes(seen);
  const { file, bytes } = useMemo(() => pageFile(code), [code]);
  const { error, download } = useDownload(message, file, bytes);
  return (
    <div ref={ref} className="my-1 max-w-full whitespace-normal">
      {FileBox ? (
        <FileBox
          {...{ message, file, bytes, seen }}
          codeFirst={!drawsItself(code)}
          note={error}
          onDownload={() => void download()}
        />
      ) : failed ? (
        <pre>
          <code>{code}</code>
        </pre>
      ) : (
        <BoxFrame file={file} loads={seen} />
      )}
    </div>
  );
}

export const CodeBlock = memo(function CodeBlock({
  code,
  language,
  message,
}: {
  code: string;
  /** As its author called it, or nothing. */
  language: string;
  message: ChatMessage;
}) {
  const opensLarge = useContext(OpenFile) !== null;
  const [ref, seen] = useSeen<HTMLDivElement>();
  const isPage = opensLarge && isWebPage(code, language);
  const drawn = useColours(code, language, seen && !isPage);
  if (isPage) return <PageBlock code={code} message={message} />;
  return (
    <div ref={ref}>
      <pre>
        <code>{drawn}</code>
      </pre>
    </div>
  );
});
