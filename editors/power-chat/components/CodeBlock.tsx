/**
 * Code written into a message. Its colours come when it is near the screen,
 * with the reader of files, which a chat without code never loads. Until then,
 * and where that fails, it is plain: the same letters in the same places. A web
 * page is shown as the page, and its code when asked for.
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
import { drawsItself, isWebPage, pageFile, runsOf } from "../lib/code-block.js";
import { OpenFile } from "../lib/file-bytes.js";
import { formatBytes } from "../lib/files.js";
import { loadAgain } from "../lib/load-part.js";
import { offerPage } from "../lib/page-actions.js";
import { useCopied } from "../lib/use-copied.js";
import { CopyBlock } from "./CopyCode.js";
import { FileControls } from "./FileControls.js";
import {
  CheckIcon,
  CodeIcon,
  CopyIcon,
  DownloadIcon,
  ExpandIcon,
  EyeIcon,
} from "./icons.js";
import { BoxRoom, useBoxes, useDownload, useSeen } from "./MessageFiles.js";

/** Of the last blocks on the screen, so that they don't come up plain again. */
const kept = new Map<string, ReactNode>();
const MOST_KEPT = 100;

const loadColours = () => import("./CodeColours.js");

function useColours(code: string, language: string, seen: boolean): ReactNode {
  const key = `${language}\n${code}`;
  const drawn = kept.get(key);
  const [, setLoaded] = useState(0);
  useEffect(() => {
    if (!seen || !language || kept.has(key)) return;
    let gone = false;
    const colour = async () => {
      const { coloured } = await loadAgain(loadColours);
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
    // Again once newer blocks have pushed its colours out.
  }, [code, language, key, seen, drawn]);
  return drawn;
}

/** Without colours. Long lines wrap, but those of a drawn table. */
function Plain({ code }: { code: string }) {
  const runs = runsOf(code);
  if (runs.every(({ drawn }) => !drawn)) return code;
  return runs.map(({ drawn, lines }, i) => (
    <span
      key={i}
      data-lines={drawn ? "drawn" : "words"}
      className={drawn ? "pc-scroll" : undefined}
    >
      {`${lines.join("\n")}\n`}
    </span>
  ));
}

function Coloured({
  code,
  language,
  seen,
  children = <CopyBlock code={code} />,
}: {
  code: string;
  language: string;
  seen: boolean;
  /** What one can do with it, on top of it. */
  children?: ReactNode;
}) {
  const drawn = useColours(code, language, seen);
  return (
    <div className="pc-code-block">
      <pre>
        <code>{drawn ?? <Plain code={code} />}</code>
      </pre>
      {children}
    </div>
  );
}

/** A web page that was written into a message: the page alone, not as a file. */
function PageBlock({ code, message }: { code: string; message: ChatMessage }) {
  const openLarge = useContext(OpenFile);
  const [ref, seen] = useSeen<HTMLDivElement>();
  /** A few lines to talk about are read, until someone wants to see them. */
  const [asCode, setAsCode] = useState(() => !drawsItself(code));
  const [tries, setTries] = useState(0);
  const { FileBox, failed } = useBoxes(seen && !asCode, tries);
  const { file, bytes } = useMemo(() => pageFile(code), [code]);
  const { download } = useDownload(message, file, bytes);
  const { copied, says, copy } = useCopied(code);
  const written = useMemo(
    () => ({ bytes, onCode: () => setAsCode(true) }),
    [bytes],
  );
  useEffect(() => {
    const { current: box } = ref;
    if (!box) return;
    offerPage(box, () => ({
      html: code,
      others: [
        asCode || failed
          ? {
              label: "Show the page",
              icon: <EyeIcon size={17} />,
              onSelect: () => {
                setAsCode(false);
                setTries((n) => n + 1);
              },
            }
          : {
              label: "Show the code",
              icon: <CodeIcon size={17} />,
              onSelect: written.onCode,
            },
        {
          label: "Open large",
          icon: <ExpandIcon size={17} />,
          onSelect: () => openLarge?.(message, file, box, bytes),
        },
      ],
    }));
  }, [ref, code, asCode, failed, written, openLarge, message, file, bytes]);
  return (
    <div
      ref={ref}
      data-page
      // Where the page, opened large, gives the focus back to.
      tabIndex={-1}
      className="my-1 w-full whitespace-normal outline-none"
    >
      {asCode || failed ? (
        <div className="group/file [&>.pc-code-block]:w-full!">
          <Coloured code={code} language="html" seen={seen}>
            {/* Where the page has them, so that one goes back where one came from. */}
            <FileControls
              name={file.fileName}
              size={formatBytes(file.sizeBytes)}
              said={says || null}
              folded={false}
              controls={[
                {
                  label: "Copy the code",
                  icon: copied ? (
                    <CheckIcon size={17} />
                  ) : (
                    <CopyIcon size={17} />
                  ),
                  quick: true,
                  onSelect: () => void copy(),
                },
                ...(failed
                  ? []
                  : [
                      {
                        label: "Show the page",
                        icon: <EyeIcon size={17} />,
                        quick: true,
                        onSelect: () => setAsCode(false),
                      },
                    ]),
                {
                  label: "Open large",
                  icon: <ExpandIcon size={17} />,
                  quick: true,
                  aria: { "aria-haspopup": "dialog" },
                  onSelect: (from) => openLarge?.(message, file, from, bytes),
                },
                {
                  label: "Download",
                  icon: <DownloadIcon size={17} />,
                  onSelect: () => void download(),
                },
              ]}
            />
          </Coloured>
        </div>
      ) : FileBox ? (
        <FileBox
          {...{ message, file, seen, written }}
          onDownload={() => void download()}
        />
      ) : (
        <BoxRoom file={file} loads={seen} />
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
  if (opensLarge && isWebPage(code, language))
    return <PageBlock code={code} message={message} />;
  return (
    <div ref={ref}>
      <Coloured {...{ code, language, seen }} />
    </div>
  );
});
