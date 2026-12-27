/**
 * A package's files come from another address, which only a worker of our own
 * may import. Connect's rules name that address for scripts, not for workers,
 * and Safari and Firefox count what a worker imports at its start as one.
 */
export function startFrom(url: string, name: string, withinMs: number): Worker {
  const code = `import(${JSON.stringify(url)}).catch((e) => setTimeout(() => { throw e; }));`;
  const start = URL.createObjectURL(
    new Blob([code], { type: "text/javascript" }),
  );
  const worker = new Worker(start, { type: "module", name });
  // It has read the address by the time it says that it is ready.
  setTimeout(() => URL.revokeObjectURL(start), withinMs);
  return worker;
}
