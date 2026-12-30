/** What is in a ZIP: folders to open, and files to look at or to download. */
import { memo, useMemo, useState } from "react";
import { closedAtFirst, rowsOf } from "../lib/archive-rows.js";
import { canOpen } from "../lib/file-kinds.js";
import { formatBytes } from "../lib/files.js";
import { count, number } from "../lib/format.js";
import type { Archive, Entry } from "../lib/readers/archive.js";
import {
  ChevronIcon,
  DownloadIcon,
  FileIcon,
  FolderIcon,
  LockIcon,
  SearchIcon,
} from "./icons.js";
import { IconButton } from "./ui.js";

const MOST_ROWS = 1000;
/** From so many files on, one can search for a name. */
const MANY = 12;

const opensEntry = ({ path, size }: Entry): boolean => {
  const fileName = path.slice(path.lastIndexOf("/") + 1);
  return size > 0 && canOpen({ fileName, mimeType: "", sizeBytes: size });
};

export const ArchiveView = memo(function ArchiveView({
  shown: { entries, cut },
  onOpen,
  onDownload,
}: {
  shown: Archive;
  onOpen: (entry: Entry, from: HTMLElement) => void;
  onDownload: (entry: Entry) => void;
}) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(
    () => new Set(closedAtFirst(entries)),
  );
  const [search, setSearch] = useState("");
  const rows = useMemo(
    () => rowsOf(entries, closed, search),
    [entries, closed, search],
  );
  const total = entries.reduce((sum, { size }) => sum + size, 0);
  const toggle = (path: string) => {
    const next = new Set(closed);
    if (!next.delete(path)) next.add(path);
    setClosed(next);
  };
  if (entries.length === 0)
    return (
      <p className="p-8 text-center text-[var(--pc-text-2)]">
        There are no files in this archive.
      </p>
    );
  return (
    <div className="mx-auto max-w-[860px] p-3 pb-8">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-2 pb-3">
        <p className="flex-1 text-[13.5px] whitespace-nowrap text-[var(--pc-text-2)]">
          {count(entries.length, "file")}, {formatBytes(total)} unpacked
        </p>
        {entries.length >= MANY && (
          <label className="flex h-9 min-w-[200px] items-center gap-2 rounded-lg bg-[var(--pc-input)] px-3 max-md:h-11! max-md:w-full!">
            <SearchIcon size={16} className="text-[var(--pc-text-3)]" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Find a file"
              aria-label="Find a file"
              className="w-full bg-transparent text-[14px] outline-none! max-md:text-[16px]!"
            />
          </label>
        )}
      </div>
      <ul>
        {rows.slice(0, MOST_ROWS).map((row) => (
          <li
            key={`${row.is} ${row.path}`}
            className="flex items-center rounded-lg hover:bg-[var(--pc-hover)]"
            style={{ paddingLeft: Math.min(row.depth, 8) * 18 }}
          >
            {row.is === "folder" ? (
              <button
                type="button"
                aria-expanded={row.open}
                onClick={() => toggle(row.path)}
                className="flex h-11 min-w-0 flex-1 items-center gap-2.5 px-2 text-left text-[14.5px]"
              >
                <FolderIcon
                  size={19}
                  className="shrink-0 text-[var(--pc-amber)]"
                />
                <span className="min-w-0 truncate font-medium">{row.name}</span>
                <span className="shrink-0 text-[12.5px] text-[var(--pc-text-3)]">
                  {number.format(row.files)}
                </span>
                <ChevronIcon
                  size={15}
                  className={`shrink-0 text-[var(--pc-text-3)] ${row.open ? "" : "-rotate-90"}`}
                />
              </button>
            ) : (
              <FileRow
                name={row.name}
                entry={row.entry}
                onOpen={onOpen}
                onDownload={onDownload}
              />
            )}
          </li>
        ))}
      </ul>
      {rows.length === 0 && (
        <p className="p-4 text-[14px] text-[var(--pc-text-2)]">
          No file has that in its name.
        </p>
      )}
      {(cut || rows.length > MOST_ROWS) && (
        <p className="p-4 text-[14px] text-[var(--pc-text-2)]">
          {cut === true
            ? "There are more files in it than are listed here."
            : rows.length > MOST_ROWS
              ? `And ${number.format(rows.length - MOST_ROWS)} more. Search for a name to find them.`
              : "There may be more files in it than are listed here."}
        </p>
      )}
    </div>
  );
});

function FileRow({
  name,
  entry,
  onOpen,
  onDownload,
}: {
  name: string;
  entry: Entry;
  onOpen: (entry: Entry, from: HTMLElement) => void;
  onDownload: (entry: Entry) => void;
}) {
  const opens = opensEntry(entry);
  const size = formatBytes(entry.size);
  return (
    <>
      <button
        type="button"
        disabled={entry.locked}
        aria-haspopup={opens ? "dialog" : undefined}
        title={entry.path}
        onClick={(e) =>
          opens ? onOpen(entry, e.currentTarget) : onDownload(entry)
        }
        className="flex h-11 min-w-0 flex-1 items-center gap-2.5 px-2 text-left text-[14.5px] disabled:text-[var(--pc-text-3)]"
      >
        <FileIcon size={19} className="shrink-0 text-[var(--pc-text-3)]" />
        <span
          className={`min-w-0 flex-1 truncate ${opens ? "text-[#8fb8ff]" : ""}`}
        >
          {name}
        </span>
        <span className="shrink-0 text-[12.5px] text-[var(--pc-text-3)]">
          {entry.locked ? "Needs a password" : size}
        </span>
      </button>
      {entry.locked ? (
        <LockIcon size={17} className="mx-3 text-[var(--pc-text-3)]" />
      ) : (
        <IconButton
          label={`Download ${name}`}
          onClick={() => onDownload(entry)}
          className="h-11 w-11 shrink-0"
        >
          <DownloadIcon size={18} />
        </IconButton>
      )}
    </>
  );
}
