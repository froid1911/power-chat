/** The files of an archive as rows: folders, and what is in them. */
import type { Entry } from "./readers/archive.js";

export type Row = {
  path: string;
  name: string;
  /** In how many folders it is. */
  depth: number;
} & (
  | { is: "file"; entry: Entry }
  | { is: "folder"; open: boolean; files: number }
);

type Folder = {
  path: string;
  name: string;
  folders: Map<string, Folder>;
  entries: Entry[];
  files: number;
};

const names = new Intl.Collator(undefined, { numeric: true });
const byName = (a: string, b: string) => names.compare(a, b);
const nameIn = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const newFolder = (path: string): Folder => ({
  path,
  name: nameIn(path),
  folders: new Map(),
  entries: [],
  files: 0,
});

function foldersOf(entries: Entry[]): Folder {
  const top = newFolder("");
  for (const entry of entries) {
    let folder = top;
    folder.files++;
    const names = entry.path.split("/").slice(0, -1);
    for (const [i, name] of names.entries()) {
      let next = folder.folders.get(name);
      if (!next) {
        next = newFolder(names.slice(0, i + 1).join("/"));
        folder.folders.set(name, next);
      }
      folder = next;
      folder.files++;
    }
    folder.entries.push(entry);
  }
  return top;
}

/** The folders that are closed at first: all below the top, if there is much in them. */
export function closedAtFirst(entries: Entry[], many = 60): string[] {
  if (entries.length <= many) return [];
  const closed: string[] = [];
  const top = foldersOf(entries);
  // A single folder with everything in it doesn't count as one.
  const only = top.entries.length === 0 && top.folders.size === 1;
  const visit = (folder: Folder) => {
    if (folder !== top) closed.push(folder.path);
    for (const each of folder.folders.values()) visit(each);
  };
  visit(top);
  return only ? closed.slice(1) : closed;
}

/** The rows in the order of a file manager, without what is in `closed` folders. */
export function rowsOf(
  entries: Entry[],
  closed: ReadonlySet<string>,
  search: string,
): Row[] {
  const words = search.trim().toLowerCase();
  if (words)
    return entries
      .filter(({ path }) => path.toLowerCase().includes(words))
      .sort((a, b) => byName(a.path, b.path))
      .map((entry) => ({
        ...{ is: "file", entry, path: entry.path, name: entry.path },
        depth: 0,
      }));
  const rows: Row[] = [];
  const visit = (folder: Folder, depth: number) => {
    const { folders, entries: files } = folder;
    for (const each of [...folders.values()].sort((a, b) =>
      byName(a.name, b.name),
    )) {
      const open = !closed.has(each.path);
      const { path, name } = each;
      rows.push({ is: "folder", path, name, depth, open, files: each.files });
      if (open) visit(each, depth + 1);
    }
    for (const entry of [...files].sort((a, b) => byName(a.path, b.path)))
      rows.push({
        ...{ is: "file", entry, path: entry.path, depth },
        name: nameIn(entry.path),
      });
  };
  visit(foldersOf(entries), 0);
  return rows;
}
