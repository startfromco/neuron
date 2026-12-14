# Performance notes

What we learned making Neuron fast, so the next slow path is found and fixed the same way. The budgets themselves are in [spec section 3](spec.md#3-performance-budgets); how each is measured is in [`bench/README.md`](../bench/README.md).

## How to find a slow path

1. **Build a timing loop first, then read code.** A throwaway Vitest file that clones the test Notebook, calls the main-process function directly and prints the time gives a 5-second loop instead of a 2-minute packaged-app run. Clone with `cp -cR` (APFS clones are instant), so every run starts from the same Notebook.
2. **Time each phase before guessing.** Tag temporary timers (`[DEBUG-xxxx]`) so one grep removes them. The first suspect is often wrong: for batch Move it was the file renames, which took 0.26 s of 36 s.
3. **Check the whole answer, not just the function.** The user waits until main answers the IPC call, so the Search re-index and anything else `main.ts` does afterwards counts.
4. **Prove nothing changed.** For anything that writes files, checksum the Notebook before an action and after its undo; they must match.
5. **Lock it in with a bench check** in `bench/budget.ts` and a row in spec section 3.

## Findings

### Batch Move: 36 s to 0.35 s for 1,000 Notes (December 2026)

Measured in the 10,000-Note test Notebook, moving 1,000 Notes into one Folder.

| Phase                                                  | Before   | After   |
| ------------------------------------------------------ | -------- | ------- |
| Link-change check and Link rewrite (`resolve`)         | ~30 s    | ~0.1 s  |
| Link index update, once per item                       | 1.6 s    | one pass |
| Notes each item held, one Notebook scan per item       | 0.5 s    | one pass |
| Search re-index, one read, write and message per Note  | 1.3 s    | ~10 ms  |
| File renames                                           | 0.26 s   | same    |
| **Whole Move, packaged app**                           | **36 s** | **0.35 s** |
| Undo                                                   | 2.4 s    | 0.2 s   |

**Cause.** `resolve()` (`src/shared/links.ts`) scanned and lower-cased every path in the Notebook for each Link. A batch calls it for every Link of every moved Note, so the cost grew as moved Notes × Links × Notebook size.

**Fixes:**

- `namesOf(paths)` groups paths by lower-cased file name once; `resolve` and `resolveFile` accept it and look only at paths that can match. Pass it whenever you resolve many Links against the same paths.
- `linkIndex.moved(pairs)` follows a whole batch in one pass over the index, using `through(pairs)`.
- `searchIndex.moved(pairs)` updates paths in place in one transaction and reads only Notes it never had; a move never changes a Note's text. `update(...paths)` and `drop(...paths)` take many Notes in one write, and `main.ts` sends one `search:changed` per batch.

**Still costly:** when the moved Notes' names clash and every Link to them is rewritten, the cost is writing and re-indexing those Notes. 1,000 clashing Notes rewrite 2,874 others in about 2.2 s, linear in the Notes touched.

## Rules of thumb

- **No per-item loop over the whole Notebook.** Anything run for each Link, Note or moved item must not walk all 10,000 paths. Build a `Map` or `Set` once, outside the loop.
- **Batch actions update indexes once.** One pass over the Link index, one SQLite transaction, one message to the renderer, not one per item.
- **Don't re-read what didn't change.** A move changes paths, not text.
- **Undo should cost what the action cost.** Measure it alongside.
