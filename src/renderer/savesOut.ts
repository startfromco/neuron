/**
 * The saves main has not answered, for a window about to close to wait for. Each save resolves
 * false when it was refused.
 */
export function savesOut() {
  const out = new Set<Promise<void>>();
  let refused = 0;
  return {
    add(save: Promise<boolean>) {
      const answered = save.then((ok) => {
        if (!ok) refused++;
        out.delete(answered);
      });
      out.add(answered);
    },
    /** Whether a save is out now. */
    any: () => out.size > 0,
    /** How many saves were ever refused: more than before means one was refused since. */
    refused: () => refused,
    /** Resolves once no save is out, those that start meanwhile included. */
    async settled() {
      while (out.size) await Promise.all(out);
    },
  };
}
