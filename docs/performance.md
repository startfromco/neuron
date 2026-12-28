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

- `namesOf(paths)` grouped paths by lower-cased file name once, so `resolve` looked only at paths that can match. The Link resolver (`src/shared/resolver.ts`, below) has since replaced it everywhere.
- `linkIndex.moved(pairs)` follows a whole batch in one pass over the index, using `through(pairs)`.
- `searchIndex.moved(pairs)` updates paths in place in one transaction and reads only Notes it never had; a move never changes a Note's text. `update(...paths)` and `drop(...paths)` take many Notes in one write, and `main.ts` sends one `search:changed` per batch.

**Still costly:** when the moved Notes' names clash and every Link to them is rewritten, the cost is writing and re-indexing those Notes. 1,000 clashing Notes rewrite 2,874 others in about 2.2 s, linear in the Notes touched.

### Batch Archive, Trash and Restore: one pass, 1.2–1.7 s to 0.35–0.73 s for 1,000 Notes (December 2026)

Measured in the packaged app with the 10,000-Note test Notebook, the first 1,000 Notes by path, the median of 3 (see [`bench/README.md`](../bench/README.md#batch-archive-trash-and-restore)).

| Action, packaged app      | Before  | After   | Undo before | Undo after |
| ------------------------- | ------- | ------- | ----------- | ---------- |
| Archive 1,000 Notes       | 1160 ms | 355 ms  | 500 ms      | 384 ms     |
| Trash 1,000 Notes         | 1747 ms | 529 ms  | 1202 ms     | 795 ms     |
| Restore 1,000 Notes       | 1160 ms | 725 ms  | 2052 ms     | 645 ms     |

A timing loop over the main-process calls split each into the file work and the Notebook index following it. Archive spent 0.27 s on files and 1.2–1.8 s in the index, which now takes 20 ms.

**Cause.** Archive, Trash and Restore ran their whole step once per item: one `linkIndex.gone(path)` per Note that left the Notebook, each a pass over every Note and Drawing (1,000 items × 10,100 paths); one read and write of the `trashed` date per item, one item after another; the Notes that came back read once for Links and again for Search; and up to four Search writes per batch.

**Fixes:**

- `trashAll` and `restoreAll` (`src/main/trash.ts`) mirror every item first, then date or undate every Note and Drawing in one pass, 64 at a time. The texts they write ride on `written`, so the index does not read them again.
- `linkIndex.gone(...paths)` takes every item that left in one pass over the Notebook.
- `notebookIndex.moved` reads the Notes that came back at once, unless Neuron just wrote them, and brings Search in line in one write (`searchIndex.apply`).
- A batch that fails part-way and cannot put everything back throws `PartlyDone`, which says what stayed moved; `main.ts` tells the index, so Search, Links and the listing agree with the files.

**Still costly:** Trash and Restore read and atomically write every Note to change its `trashed` date: about 0.4 s of their 0.5–0.7 s for 1,000 Notes. The undo of a Trash and a Restore costs the same for the same reason.

### Links in view: 15.2 ms to 0.9 ms per cursor move or keystroke (December 2026)

Measured in the packaged app with the 10,000-Note test Notebook, on AC power: a Note with 20 Links in view (10 broken), Down onto each Link's line and one character typed there, the median of 40.

| Phase                                            | Before      | After      |
| ------------------------------------------------ | ----------- | ---------- |
| Resolve one Link (spec measurement, direct call) | 1.14 ms     | 0.0008 ms  |
| Down, to the line laid out                       | 15.1 ms     | 0.8 ms     |
| Keystroke, to the line laid out                  | 15.3 ms     | 1.0 ms     |
| **Cursor move or keystroke, median of both**     | **15.2 ms** | **0.9 ms** |

**Cause.** Live preview redraws a Note's Links on every cursor move and keystroke, and decides for each whether it is a Broken link with `resolve(target, from, paths)`, which scanned and lower-cased all 10,000 Note and Drawing paths, then again the Archive's. That was about 14 ms of the 15.2 ms, the difference the fix made, a hair under the 16 ms frame. Embeds did the same over the Notebook's other files, and the Peek over both.

**Fix.** `resolverOf(paths, { archived, files })` builds a Link resolver once per listing: a map from lower-cased file name to the paths that end in it, built on first use. Callers hold the resolver, never a path array; the array form is gone, so the slow path cannot come back. The renderer makes one per Notebook, Archive and files listing (`src/renderer/listing.ts`) and the Editor, the Peek and following a Link share it; main's Link index keeps one until a path is added, moved or removed.

**Also faster**, against the #174 baseline run: opening a Note 11.7 to 6.8 ms, a 1 MB Note 12.8 to 7.8 ms, Switch Tab 7 to 3.3 ms, and Down through Search results to the Peek 16.8 to 5.2 ms, since each draws Links on open.

### Changing a Setting: 1,672.5 ms to 6 ms, no Note read (December 2026)

Measured in the packaged app with the 10,000-Note test Notebook, on AC power: Show the Left sidebar, Zoom, Font size and the Left sidebar's width, each changed and changed back, from the save to main settled, the median of 8.

| Per change                                   | Before         | After      |
| -------------------------------------------- | -------------- | ---------- |
| Notes read                                   | 10,000         | 0          |
| Notebook walks                               | 3              | 0          |
| Listings sent to the window                  | 2              | 0          |
| **Save to main settled**                     | **1,672.5 ms** | **6 ms**   |

**Cause.** Any change to the settings file was treated as one that could change the listing. The window answered `settings:changed` with a rescan, which reconciled the whole Notebook and rebuilt the Link index from every Note; the Notebook watcher also saw `.neuron/settings.json` change, walked the Notebook and sent the window the whole listing. Separately, the Notebook index read the settings file, and created the Special folders, for every Search keystroke, save and move.

**Fix.** Only the three Special folder names change which Notes are listed. The index loads them once and hears of each change through `settingsChanged`, which says whether one was renamed; main calls it on a save and on a hand edit. The window reads the Explorer, Archive, Trash and Attachments again only for a rename (`specialsDiffer`), and the Notebook watcher leaves `.neuron/` to the Settings and Themes watches. Renaming a Special folder now also brings the Archive, Trash and Attachments views up to date, which before still listed the old folder.

### Launch and reconcile: each Note read once, and none that did not change (December 2026)

Measured with the 10,000-Note test Notebook: Notes read and time for one pass of the Notebook index, by a direct call, and the packaged app on AC power.

| Measure                                                | Before       | After          |
| ------------------------------------------------------ | ------------ | -------------- |
| First open: Notes read                                 | 20,000       | 10,000         |
| First open: pass, direct call                          | 3.2 s        | 2.4 s          |
| Launch or rescan, nothing changed: Notes read          | 10,000       | 0              |
| Launch or rescan, nothing changed: pass, direct call   | 0.95 s       | 80 ms          |
| First open to Search complete, packaged app            | 3,005 ms     | 2,859–3,080 ms |
| First Drawing of a session, Excalidraw loaded included | 458.8 ms     | 196.7 ms       |
| A rename straight after launch                         | missed Links | every Link     |

**Cause.** Search stored each Note's text and skipped Notes whose modified time had not changed, but the Link index kept nothing between launches: every reconcile read all 10,000 Notes again for their Links, beside the Search sync's own read. On a first open each Note was read twice. A rename in the first second after launch used a Link index still being built, so Links not read yet were not rewritten (#177). The First Drawing check opens a Drawing straight after launch, while main was reading those 10,000 Notes.

**Fix.** The Search database stores each Note's Links beside its text, from the same read and under the same modified-time guard (schema 6; an older database is rebuilt). A reconcile syncs Search, then fills the Link index from the stored Links (`search.links()`), so it reads only the Notes whose file changed, once each. A rename or move waits for `linked()`, which resolves once a reconcile has brought the Links in: at once after that, and on a first open once the Notebook has been read.

Search's own read was already the longest part of a first open, so a first open completes in about the same time; what goes is the second read of every Note beside it, and every read on later launches.

**Still costly:** a rename straight after the first open of a large Notebook now waits for that first read, about 0.5 s in the net's 10,000-Note Notebook, where before it finished at once but missed Links.

### Outside change to one Note: 64.3 ms to 17 ms, no Folder walked (December 2026)

Measured in the packaged app with the 10,000-Note test Notebook, on AC power: a new Note written at the root from outside, with Search open, from main noticing it (after the watcher's 100 ms quiet) to the Explorer listing it and Search showing it, the median of 11. The same build measures 10–17 ms from one run to the next, by the state of the Mac; the table gives the higher.

| Per outside change to one Note          | Before         | After              |
| --------------------------------------- | -------------- | ------------------ |
| Reads of the Note                       | 3              | 1                  |
| Notebook walks                          | 1              | 0                  |
| Sent to the window                      | the whole tree | the one Note       |
| **Main noticing it to the screen**      | **64.3 ms**    | **17 ms**          |

**Cause.** Main answered every outside change by walking the whole Notebook and sending the window the whole listing, which the window then compared Folder by Folder with the one it held. The change detector read the Note to hash it, the Notebook index read it again for Links, and Search read it a third time with a stat.

**Fix.** The detector hands the index the text it read. The index stats each changed path once, walks only a Folder that appeared, writes Search in one transaction, keeps its own listing current, and answers with listing changes: the paths removed and the items put (`ListingChanges`, `src/shared/changes.ts`). Main sends only those, and nothing when there are none. The window applies them (`applyChanges`), so every Folder the change leaves alone keeps its identity and nothing derived from it is rebuilt. Online-only Notes now stay known to the index, so one deleted, moved or arriving outside is shown, which before it was not.

**Since fixed (#170):** the window derived the palette rows, paths and online set by walking its whole listing on each change (O(Notes)), and Neuron's own actions sent the whole listing. Both now go by changes; see the finding on Neuron's own actions below.

### Save of the Open note: read nothing back, never taken for an outside change (December 2026)

Measured in the packaged app with the 10,000-Note test Notebook, on AC power: Command+S in a 100 KB Note to main's answer, the median of 15, then 30 more saves while the change detector looks.

| What                                                    | Before           | After         |
| ------------------------------------------------------- | ---------------- | ------------- |
| Files read per save                                     | 2 (clash check, then the whole Note again to reindex) | 1 (clash check) |
| Text sent to main per save                              | the text and the expected text | the text and a hash |
| Saves taken for an outside change, of 45                | 1 in 3 runs of 4 | 0             |
| **Save, Command+S to main's answer**                    | **17.9 ms**      | **17.6 ms**   |

**Cause.** Main wrote the file, answered, and only then read it back to reindex the Note and record its hash. The watcher looks 100 ms after the last file event; a look that landed between the rename and the hash being recorded read Neuron's own save as a change made outside, and the Open note reloaded. It reproduced in the bench (1 of 45 saves in 3 of 4 runs) and in a unit test.

**Fixes:**

- `index.save(path, text, write)` marks the text's hash as Neuron's own (`writing`) before the write, so the change detector's look never reports it, at any point around the save.
- The index takes Links, Tags, the Bookmark, Search and the hash from the text the save already holds; the modified time comes from the temp file's handle before the rename, so a later walk agrees and reads nothing.
- The renderer sends `textHash` of what it last read, not the text, and main hashes the file for the clash check.

**Then slower, and fixed.** With all of that, a save answered in 20.1 ms: the Search write, about 4 ms for a 100 KB Note in FTS5, now ran before the answer instead of after. It waits until just after the answer now, and every call that reads Search writes it first, so nothing finds Search behind.

### Neuron's own actions: answered with what changed, 1,076 ms to 356 ms for a batch Move to the Explorer redrawn (December 2026)

Measured in the packaged app with the 10,000-Note test Notebook: 1,000 Notes moved into one Folder through the window (click, Shift-click, the palette's Move), from Enter to the notice, the last Note's row in the new Folder and no row left in the old one, the median of 3, each followed by its undo.

| Batch Move of 1,000 Notes, through the window           | Before                  | After             |
| ------------------------------------------------------- | ----------------------- | ----------------- |
| Notebook walks over 3 moves and their undos             | 12                      | 0                 |
| Whole listings sent to the window                       | 6                       | 0                 |
| Window applying 1,000 moves (`applyChanges`, 10k Notes) | 26.8 ms                 | 2.1 ms            |
| Outside changes reported in 12 moves and undos          | not measured            | 0 (8 before the watcher fix) |
| **Enter to the Explorer redrawn**                       | **1,076.3 ms (FAIL)**   | **356.3 ms**      |
| Undo                                                    | 967.5–988.1 ms          | 282.8–305.8 ms    |

**Cause.** Every action of Neuron's own (rename, move, archive, trash, restore, Bookmark, undo, a new Note, Folder or Drawing) answered with a bare result, and the window then asked for the whole listing again (`refresh`): a Notebook walk in main, 10,000 items sent, and the window comparing them Folder by Folder and walking its whole listing for the palette rows, paths and online set. Applying a batch of moves one at a time was also O(moves × Notebook).

**Fixes:**

- The index answers each action with what it changed in the Notebook, the Archive and the Trash (`Listings`), looking only at the moved paths and walking only a moved Folder; a new Folder is put with nothing walked. Main answers with that (`Done`, `Made`) and sends it to the other windows; the window applies it (the `listings` action) and reads nothing again. A save answers with the Note's new modified time.
- `applyChanges` applies a whole batch in one pass, keeping every Folder it leaves alone; the window keeps each Folder's flat lists (palette rows, paths, online) and walks again only the Folders a change touched.
- What a batch writes (rewritten Links, `trashed` dates, Bookmarks) is marked as Neuron's own before the write.

**Then spiky, and fixed.** With all of that, the moves measured 350 ms or 1.0–1.3 s and the undos 300 ms or 1.6–1.8 s, at random. The watcher's look at one action's file events ran into the next action, read files it was moving before the index knew of them, and reported Neuron's own moves as outside changes (8 in 12 moves and undos). The detector now looks only once no action of Neuron's own is under way (`actions` on the index, from `ownWrites` to its `end`), and looks again when one began while it compared. Six moves back to back then measured 350–391 ms, and their undos 260–307 ms.

### Search in Note: 3.3 s to 57 ms per letter in a 1 MB Note (December 2026)

Measured in the packaged app on AC power, in a Note of every block and inline style: one letter typed in Search in Note to its matches marked and laid out, the median of 20, or of 8 at 1 MB. At 100 and 300 KB, the slower of two runs.

| Note         | Before     | After     |
| ------------ | ---------- | --------- |
| 100 KB       | 43 ms      | 8 ms      |
| 300 KB       | 319 ms     | 17 ms     |
| **1 MB**     | **3.3 s**  | **57 ms** |

**Cause.** A match inside a hidden mark is left out, and each match was checked against every hidden range in the Note, so the cost grew with the square of the Note's length. The same work ran on every keystroke in the Note while Search in Note was open.

**Fix.** Both lists are walked once, side by side (`visible`, `src/renderer/searchInNote.ts`): the hidden ranges are sorted and joined first, and the matches already come in order.

### First Drawing of a session and Open a Drawing: 460 ms to 128.5 ms, warm 141.1 ms to 29.8 ms (December 2026, [#132](https://github.com/startfromco/neuron/issues/132))

Measured in the packaged app on AC power with the 10,000-Note test Notebook and `Test drawing.excalidraw` (101.6 KB, 1,000 elements + 1 PNG): 5 launches for First Drawing (`Command+1` straight after launch to `[data-drawing]` ready, Excalidraw loaded included) and 11 runs each for warm Open a Drawing (`Enter` to `[data-drawing]`) and Put away (`Esc` to the Explorer focused).

| Measure                                                  | Before                                          | After                                      |
| -------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------ |
| First Drawing of a session (5 launches, median)          | 460.0 ms (bimodal: 241.8–536.8 ms)              | 128.5 ms (128.1–134.5 ms)                  |
| Open a Drawing, warm (11 runs, median)                   | 141.1 ms (FAIL; crept 109.0–183.3 ms)           | 29.8 ms (27.5–37.8 ms)                     |
| Put away a Drawing with Esc (11 runs, median)            | 13.6 ms                                         | 7.6 ms                                     |
| Offscreen `<canvas>` elements created per open           | 2,063–2,463 (1,231 unused `300×150` canvases)   | 1 measurement canvas (+ 2 display canvases) |

**Causes.**

- **React 19 `<Suspense>` 300 ms fallback throttle.** Loading `DrawingBoard` through `React.lazy` inside `<Suspense fallback={null}>` committed a fallback at ~15 ms. Although the `DrawingBoard` chunk (`1.0 MB` JS + `141 KB` CSS) loaded and evaluated in `28.8 ms`, React's `SUSPENSE_FALLBACK_THROTTLE_MS = 300` left the main thread 100% idle for ~265 ms before committing `<DrawingBoard>` — unless a post-launch reconcile IPC event happened to arrive and preempt the retry lane, which caused the 242–537 ms bimodality.
- **Sequential `readDrawing` IPC.** Reading the Drawing waited until `<DrawingBoard>` mounted after the chunk had loaded instead of running in parallel with the import.
- **Throwaway `zoom = 1.0` render.** `<Excalidraw>` rendered at `zoom = 1.0` before `api.onChange` called `scrollToContent({ fitToContent: true })`, throwing away the first pass and running `restore()` twice.
- **Excalidraw 0.18.1 per-element offscreen `<canvas>` allocations.** `generateElementWithCanvas` allocated 2,063–2,463 offscreen canvases on every open — 1,000 element canvases plus 1,231 unused `300×150` `boundTextCanvas`es created unconditionally even when no element had bound text — spending ~86 ms on first open and driving GC and GPU surface pressure that made warm opens creep from 109 ms to 183 ms.

**Fixes:**

- `src/renderer/drawingLoader.ts` (`useDrawingBoard`, `loadColdDrawing`) loads the `DrawingBoard` chunk with a direct `import()` instead of `React.lazy`/`<Suspense>` while running `readDrawing` IPC in parallel with the chunk load, still never loading Excalidraw at launch.
- `prepareDrawingScene` (`src/renderer/drawingLoader.ts`) pre-computes `scrollX`, `scrollY`, `zoom` and the measured host viewport in `initialData.appState` before mounting `<Excalidraw>`, removing the throwaway `zoom = 1.0` pass and marking the scene (`NEURON_RESTORED`) so Excalidraw skips its redundant second `restore()`.
- A build-time Vite transform (`scripts/excalidrawCanvas.ts`) draws elements directly onto the static canvas from `ShapeCache` (falling back to `elementWithCanvasCache` only for arrows with bound text and images actively being cropped), creates `boundTextCanvas` only when bound text exists, and zeroes evicted and unmounted offscreen and display canvases (`width = 0; height = 0`) on unmount.

**Trade-off:** direct-drawing elements with `opacity < 100` paints overlapping stroke and fill directly instead of compositing through an offscreen canvas first, matching Excalidraw's own PNG export path.

### Memory with 10 Open notes and a Drawing: 568 MB to 249–258 MB (December 2026, [#131](https://github.com/startfromco/neuron/issues/131))

Measured in the packaged app on AC power with the 10,000-Note test Notebook: the 10 largest Notes (five of ~1 MB and five of ~4.7 KB) shown in turn, then `Test drawing.excalidraw` (1,000 elements + 1 PNG), settled 3 s; `phys_footprint` summed across all 4 Electron processes (`footprint -p <pid> -f bytes`). Budget: `300 MB`.

**Split by process**

| Process          | Before (`e8b9728`) | After (3 standalone runs, `085be56`) |
| ---------------- | ------------------ | ------------------------------------ |
| Main             | 106.4 MB           | 60.3–63.4 MB                         |
| GPU              | 264.0 MB (peak 373 MB) | 96.9–104.9 MB (peak 139.4–140.7 MB) |
| Network          | 6.9 MB             | 6.8 MB                               |
| Renderer         | 191.0 MB           | 82.5–83.9 MB                         |
| **Total (4 processes)** | **568 MB** (median 567 MB) | **249–258 MB** (median 255 MB; 256 MB in full `pnpm bench`) |

**Split by cause**

| Component                                    | Before     | After                                 |
| -------------------------------------------- | ---------- | ------------------------------------- |
| Explorer only (0 Tabs, 10,000 Notes)         | 220 MB     | 184 MB                                |
| 10 Open notes (five ~1 MB + five ~4.7 KB)    | +110 MB    | +35 MB (~10 MB after idle trim)       |
| Drawing (`Test drawing.excalidraw`, 1,000 elements) | +242 MB | ~65 MB                                |

**Causes and fixes:**

1. **Excalidraw GPU surfaces, dark-canvas CSS filter and fonts (`scripts/excalidrawCanvas.ts`, `scripts/excalidrawDarkColor.ts`, `scripts/excalidrawInteractive.ts`, `scripts/excalidrawXiaolai.ts`, `src/renderer/drawingBoard.css`, `src/renderer/DrawingBoard.tsx`).**
   - Direct-drawing from `ShapeCache` and dropping unused `300×150` `boundTextCanvas`es cut GPU `IOSurface`s from 1,271 regions (187 MB) to ~30.
   - Excalidraw's dark-Appearance CSS `filter: invert(93%) hue-rotate(180deg)` on `<canvas>` prevented Chromium's Viz compositor from promoting canvas `IOSurface`s directly to CoreAnimation overlays, allocating filtered `1728×1472` render-pass surfaces and Metal unmapped backing (+35–51 MB, +85 MB GPU peak). Replaced with a pure-JS W3C 3×3 RGB color matrix (`scripts/excalidrawDarkColor.ts`) — never `ctx.filter`, which crashes Skia Graphite in Electron 45 — with `filter: none` gated on `html[data-neuron-dark-canvas]` in `src/renderer/drawingBoard.css` so unpatched `pnpm dev` keeps Excalidraw's native filter.
   - Excalidraw's `interactive` canvas held a full triple-buffered GPU swapchain (`3 × 9.19 MB`) even when blank. Keeping its pixel buffer at `0×0` while idle (keeping CSS `width`/`height` for pointer hit-testing) and restoring on demand saved 21–35 MB in GPU.
   - Excalidraw registered all 209 `Xiaolai` CJK `FontFace`s (12.08 MB on disk) on first open even for Latin drawings; registration is now deferred until a Drawing or edit contains CJK characters, and pre-sizing initial `appState` from the host viewport avoids transient `2200×1500` canvas allocations before layout settles.
2. **Clean inactive Note state retention and idle trim (`src/renderer/noteStates.ts`, `src/renderer/autosave.ts`, `src/renderer/idleTrim.ts`, `src/preload/preload.ts`).**
   - Holding full CodeMirror `EditorState`s (Lezer Markdown trees, live-preview/link/search fields) and `autosave.onDisk` baselines for all 10 Open notes added +110 MB. `noteStates.ts` now evicts clean inactive Notes past `CLEAN_CHARS = 262,144` chars (`256 * 1024`, dropping their `autosave.onDisk` baselines), while always preserving active, dirty and undo/redo-history Notes and keeping cursor, scroll, Read mode and Search in Note state so switching back restores them seamlessly.
   - `idleTrim.ts` schedules a debounced `window.neuron.trimMemory()` (`webFrame.clearCache()`) through `requestIdleCallback` once at least `262,144` chars have been evicted and the window has been quiet for `1500 ms`, postponing immediately on any user interaction (0 dropped frames).
3. **V8 and Main index sizing (`src/main/main.ts`, `src/main/links.ts`, `src/main/keep.ts`).**
   - Main runs V8 with `--optimize-for-size` and the Renderer runs with `--max-semi-space-size=2 --memory-reducer`. Chromium's GPU compositor tile cache is left uncapped: an earlier `--force-gpu-mem-available-mb=48` switch starved `cc::TileManager` on Retina displays and was unnecessary once the Excalidraw canvas and dark-filter fixes landed.
   - `LinkIndex` (`src/main/links.ts`) is now sparse (storing only Notes that have Links rather than empty arrays for all 10,000 Notes), and `copies.db` (`src/main/keep.ts`) sets `PRAGMA cache_size = -500` (500 KiB, sufficient for primary-key lookups).

## Rules of thumb

- **No per-item loop over the whole Notebook.** Anything run for each Link, Note or moved item must not walk all 10,000 paths. Build a `Map` or `Set` once, outside the loop. To resolve a Link, hold a Link resolver.
- **Batch actions update indexes once.** One pass over the Link index, one SQLite transaction, one message to the renderer, not one per item.
- **Don't re-read what didn't change.** Keep what a read found (text, Tags, Links) beside the modified time that guards it. A move changes paths, not text; a Setting changes no Note, and only a Special folder name changes the listing. A save already holds its text.
- **Answer first, index after, never stale.** Work the user is not waiting for runs after main answers, as long as every query takes it in first.
- **Derived values keep their identity.** A listing read again equal to the last must leave every derived value the same object, or everything that holds one redraws. Derive from the listing in `listing.ts`, never in a component, and test identity there.
- **Undo should cost what the action cost.** Measure it alongside.
- **Answer an action with what it changed.** Never follow Neuron's own action with a rescan; and time actions back to back, since the watcher's look at one can land in the next.
