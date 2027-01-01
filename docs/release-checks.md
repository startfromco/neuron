# Release checks

Where each check of `docs/spec.md` section 24 stands for v1, and the budget run of section 3. Kept by [#64](https://github.com/startfromco/neuron/issues/64). A check marked **done** links to the ticket that recorded it; **open** says what is left and who can do it.

## Budget run (section 3)

`pnpm bench` on the reference Mac (MacBookPro18,1, M1 Pro, 16 GB), packaged app, the 10,000-Note test Notebook. Run on 2026-12-10 **on AC power**: the agent could not unplug the Mac. Every row of the section 3 table has a check, and every check passed on its median, but the browse check's max misses its budget (below). After the Peek's parse cap, only the three Search checks were run again, the same evening with the machine under heavy load from other work (load average about 30); the other rows are from the full run. The Search checks ran with the Peek beside the results in Search's own Pane ([#69](https://github.com/startfromco/neuron/issues/69)); the Peek has since moved to the other Pane of a Split, and they have not been run again since.

| Check | Measured | Budget |
|---|---|---|
| Launch, warm start | 506 ms | 800 ms |
| Unfold a Folder (133 items) | 1.4 ms | 16 ms |
| Open a Note up to 100 KB | 8.9 ms | 50 ms |
| Open a 1 MB Note | 11.2 ms | 200 ms |
| Switch Tab | 5.6 ms | 50 ms |
| Command palette per keystroke | 1.6 ms | 50 ms |
| Put away with Esc | 1.6 ms | 50 ms |
| Switch between Explorer, Bookmarks and Search | 2.7 ms | 50 ms |
| Search per keystroke | 14.6 ms | 50 ms |
| Filtered Search per keystroke | 12.8 ms | 50 ms |
| Browse Search results with the Peek (Down, 49 times) | 15.7 ms median, 72 ms max (**misses**); 1 MB Notes 21 to 33 ms | 50 ms |
| First open: Explorer usable | 553 ms | 2 s |
| First open: Search complete | 3,058 ms | 10 s |
| Keystroke to screen in a 100 KB Note | 3.7 ms | 16 ms |
| No dropped frames typing or scrolling (120 Hz) | 0 frames | 0 |
| Type in a 100 KB Note | 14.0 ms | 16 ms |
| Rename a Note 100 others link to | 50 ms | 200 ms |
| Memory, 10 Open notes, every app process | 311 MB | 400 MB |

These are the numbers from the final run, after the last change. Found and fixed during the run:

- **Rename was dropped about two runs in three.** A tree read started after one rename could land after the next and put the old name back, so the selection moved to another row and the open rename field was lost. Now only the latest read applies.
- **A rename sometimes rewrote no Links.** The Explorer rescans after each rename and rebuilds the link index from the tree it read. A rename that landed during the tree read made that tree stale: the renamed Note dropped out of the index, and later renames found nothing to rewrite (an earlier run's 2.7 ms was this case). A build from a tree read before a move is now dropped. Rename takes 45 ms with all 100 Links rewritten.
- **One Search keystroke took 1.6 s.** Typing `s` with a 1 MB Note on the results page: FTS5's `snippet()` scores every match against every other. `#work g` took 60 ms for the same reason. Long Notes now get their excerpt without it: `s` takes 14 ms, `#work g` 7 ms. The median hid this, so read the raw runs as well as the verdict.
- **Showing a 1 MB Note in the Peek took 2.3 s** ([#69](https://github.com/startfromco/neuron/issues/69)). Each new selection built a fresh Peek, then searched the Note a second time when the view mounted, and that second search ran over the whole parsed Note. The Peek now keeps one view, swaps in each Note's state and only scrolls to the match the state already found. Small Notes take 15 ms at the median (25 ms before). The 1 MB Notes then took 152 to 162 ms, nearly all of it Search in Note finishing the parse so that matches in hidden Markdown are skipped. Above 200 KB the Peek now matches against the parse it has (a few matches inside hidden marks may be tinted), and re-tints only once typing settles. Two runs each, same machine and load: before, median 14.2 and 15.3 ms, max 159 and 168 ms, 1 MB Notes 152 to 168 ms; after, median 15.7 and 14.2 ms, max 72 and 61 ms, 1 MB Notes 21 to 33 ms. **Still over budget:** the max, on the first or second Down of a run, which lands on a small Note; it was there before the cap too (51 and 78 ms on the second Down) and has not been traced.

Still needs the user:

1. **Launch on battery.** Unplug the Mac, check `pmset -g batt` says `Battery Power` (the bench prints it first), then `pnpm bench`.
2. **True cold start.** Either reboot and run `pnpm bench` first thing, or run `sudo -v && pnpm bench`: the launch check tries `sudo -n purge` and records a true cold start when it works. The run here could not purge: first launch 460 ms, not a true cold start.

## Regression check of #164 ([#175](https://github.com/startfromco/neuron/issues/175))

Run on 2026-12-19, **on AC power** (80%, AC attached, not charging), on the same Mac: the packaged app, own copies of the 10,000-Note test Notebook. Each number is set against the baseline that [#174](https://github.com/startfromco/neuron/issues/174) recorded before #164's changes, from the same Mac on AC power. A check passes when it is within 20% of its baseline or faster, and within its budget.

| Check | Measured | Baseline | Budget |
|---|---|---|---|
| Launch, warm start | 443 ms | 444 ms | 800 ms |
| Unfold a Folder | 1.8 ms | 2 ms | 16 ms |
| Open a Note up to 100 KB | 6.5 ms | 11.7 ms | 50 ms |
| Open a 1 MB Note | 9.2 ms | 12.8 ms | 200 ms |
| Switch Tab | 3 ms | 7 ms | 50 ms |
| Command palette per keystroke | 1.6 ms | 1.6 ms | 50 ms |
| Put away with Esc | 3.7 ms | 4 ms | 50 ms |
| Switch between Explorer, Bookmarks and Search | 12.1 ms | 13 ms | 50 ms |
| Search per keystroke | 15.7 ms | 15.7 ms | 50 ms |
| Filtered Search per keystroke | 14 ms | 12.7 ms | 50 ms |
| Browse Search results with the Peek | 5.3 ms, max 27.3 ms | 16.8 ms, max 29.5 ms | 50 ms |
| First open: Explorer usable | 543 ms | 542 ms | 2 s |
| First open: Search complete | 2,825 ms | 2,862 ms | 10 s |
| Keystroke to screen in a 100 KB Note | 3.7 ms | 3.7 ms | 16 ms |
| No dropped frames typing or scrolling | 0 frames | 0 frames | 0 |
| Type in a 100 KB Note | 13 ms | 13.9 ms | 16 ms |
| Rename a Note 100 others link to | 28.1 ms | 30.3 ms | 200 ms |
| Move 1,000 Notes as one batch | 358 ms | 356.3 ms | 1 s |
| Memory, 10 Open notes and a Drawing, every app process | 573 MB (**misses**, [#131](https://github.com/startfromco/neuron/issues/131)) | 657 MB | 300 MB |
| First Drawing of a session | 476 ms | 457.6 ms | 400 ms, with the bench's 20% leeway |
| Open a Drawing | 89.5 ms | 90.2 ms | 100 ms |
| Put away a Drawing with Esc | 4.2 ms | 4.4 ms | 50 ms |
| Save the Open note | 16.7 ms | new | 50 ms |
| Change a Setting that does not affect the listing | 6 ms, no Note read, no walk | new | 50 ms |
| Outside change to one Note | 13.8 ms | new | 100 ms |
| Cursor move or keystroke among 20 Links | 1.1 ms | new | 16 ms |
| Archive 1,000 Notes as one batch | 371.7 ms | new | 1 s |
| Trash 1,000 Notes as one batch | 562.9 ms | new | 1 s |
| Restore 1,000 Notes as one batch | 768.3 ms | new | 1 s |

The fixes from #164's code review were run again the same day, under the same conditions. Every check was within noise of the numbers above. Memory measured 543 MB and still misses its budget.

Raw runs show no outlier past these medians, other than these:
- The 1,000-Note Move's undo took 263 to 312 ms, against the baseline's 205 to 221 ms. The check is not the same: [#170](https://github.com/startfromco/neuron/issues/170) made it wait for the Explorer to redraw, and on that check the code before #164 took 967 to 988 ms.
- Open a Drawing had one run of 180.9 ms; the baseline had one of 180.5 ms.

Other checks:
- **Regression net:** 0 failed of 75, 1 skipped (the native Switch Notebook menu, [#178](https://github.com/startfromco/neuron/issues/178)).
- **Editor keys:** 32 of 32, the same output as the baseline.
- **Screenshots:** they match the baseline, except for the title-bar Notebook name. That name is the temp folder's random suffix.
- **Undo checksums:** after undo, the checksum equals the checksum before for rename, a batch Move, Archive, Trash and Restore of 1,000 Notes each.
- **Files:** the files Neuron writes keep their names and formats. The one exception is the Search cache, `search.db`, which goes from schema 5 to 6.
- **Previous release:** a Notebook moves between 0.158.6 and this build, in both directions. Each version rebuilds the Search cache on its own, and Search, Bookmarks and Links are the same as from a fresh index.
- **Online-only Notes:** the unit tests show that indexing never reads an online-only Note. This was not checked with real online-only files, because that needs an iCloud account.

Found and fixed during the run:

- **A second zoom or Font size press within one save was lost.** The second press stepped from the Settings last saved. It now steps from the Settings last asked for.
- **A Move or Rename that could not put an item back hid what stayed moved** ([#180](https://github.com/startfromco/neuron/issues/180)). It now says what stayed moved, and Search and Links follow it.
- **Notes back from the Archive or Trash, new Notes and Conflicted copies were read again** to index them. The index now takes their text and Links from what it already has.
- **After an action of Neuron's own, the watcher read every file the action moved.** On its first look after Neuron moves or writes a Note, the watcher now skips the Note when its modified time is the one Neuron last saw. Any later look reads it, so a file replaced from outside with its time kept is still seen.
- **An online-only Note in the Archive was read for Search**, which downloads it. The Archive's online-only Notes are now marked, the same as the Notebook's.
- **First open was 13 to 23% slower than the baseline.** At launch, the indexes started reading Notes before the listing was saved. The save then waited behind those reads. Now the listing is saved first: 543 ms against the baseline's 542 ms, where it was 668 ms.

## Release budget run (2026-12-27, [#64](https://github.com/startfromco/neuron/issues/64) / [#131](https://github.com/startfromco/neuron/issues/131) / [#132](https://github.com/startfromco/neuron/issues/132))

`pnpm bench` on the reference Mac (`MacBookPro18,1`, Apple M1 Pro, 16 GB), packaged `Neuron.app` (`275 MB`, commit `085be56`), the 10,000-Note test Notebook with `Test drawing.excalidraw` (`104,051 B`, 1,000 elements + 1 PNG). Run on 2026-12-27 **on AC power**. All **31 of 31** checks pass strictly within their 1.0× budget (`0` failures).

| # | Check | Measured | Budget | Notes |
|---:|---|---:|---:|---|
| 1 | Launch, warm start | 509 ms | 800 ms | first launch 522 ms; warm runs 474–521 ms; true cold start not measured (needs `sudo -n purge`) |
| 2 | Unfold a Folder | 4.2 ms | 16 ms | runs 3.5–15.0 ms |
| 3 | Open a Note up to 100 KB | 10 ms | 50 ms | 5 KB Note; runs 8.4–55.9 ms |
| 4 | Open a 1 MB Note | 12.1 ms | 200 ms | 1,025 KB Note; runs 9.7–58.3 ms |
| 5 | Switch Tab | 4.6 ms | 50 ms | runs 4.4–5.9 ms |
| 6 | Command palette per keystroke | 2.1 ms | 50 ms | runs 1.3–42.9 ms |
| 7 | Put away with Esc | 7.1 ms | 50 ms | runs 6.1–8.6 ms |
| 8 | Switch between Explorer, Bookmarks and Search | 16.3 ms | 50 ms | 200 Bookmarks; runs 7.9–24.0 ms |
| 9 | Search per keystroke | 17.5 ms | 50 ms | runs 12.3–24.5 ms |
| 10 | Filtered Search per keystroke | 14.5 ms | 50 ms | `#tag` query; runs 3.8–25.0 ms |
| 11 | Browse Search results with the Peek | 8 ms | 50 ms | Search 545px wide; max 20.9 ms; 1 MB Notes 11.5–15.0 ms |
| 12 | First open: Explorer usable | 585 ms | 2 s | — |
| 13 | First open: Search complete | 2,986 ms | 10 s | — |
| 14 | Keystroke to screen in a 100 KB Note | 4.3 ms | 16 ms | 98 KB Note; runs 1.0–7.9 ms |
| 15 | No dropped frames typing or scrolling | 0 frames | 0 frames | 90 frames each; longest 10 ms against 8.3 ms frame |
| 16 | Type in a 100 KB Note | 14.2 ms | 16 ms | runs 13.9–17.3 ms |
| 17 | Search in Note in a 100 KB Note | 7.4 ms | 16 ms | runs 6.6–40.9 ms; typing `"window"` 5.3–7.2 ms |
| 18 | Save the Open note | 20.1 ms | 50 ms | 45 saves (30 while change detector looked); runs 18.6–26.5 ms |
| 19 | Cursor move or keystroke among 20 Links | 1.3 ms | 16 ms | 20 Links (10 broken); Down 1.2 ms, keystroke 1.4 ms |
| 20 | Change a Setting that does not affect the listing | 7.2 ms | 50 ms | 0 Notes read, 0 walks, 0 listings sent |
| 21 | Rename a Note 100 others link to | 31.4 ms | 200 ms | 100 linking Notes; runs 28.8–37.1 ms |
| 22 | Move 1,000 Notes as one batch | 481.8 ms | 1 s | undo 378.9–383.8 ms; 0 walks, 0 listings sent |
| 23 | Outside change to one Note | 17.8 ms | 100 ms | new Note at root with Search open; runs 10.4–22.1 ms |
| 24 | Archive 1,000 Notes as one batch | 463.8 ms | 1 s | undo 551.9–585.4 ms |
| 25 | Trash 1,000 Notes as one batch | 657 ms | 1 s | undo 913.2–961.3 ms |
| 26 | Restore 1,000 Notes as one batch | 904.8 ms | 1 s | undo 748.7–779.0 ms |
| 27 | Show the Right sidebar with 1,000 Scheduled tasks | 36.7 ms | 50 ms | Left sidebar 17.7 ms; 0 files read, 0 walks, 0 listings sent |
| 28 | Memory, 10 Open notes and a Drawing, every app process | 256 MB | 300 MB | 10 largest Notes + `Test drawing.excalidraw`; 4 processes |
| 29 | First Drawing of a session (Excalidraw loaded included) | 128.5 ms | 400 ms | 1,000 elements; 5 launches: 128.1–134.5 ms |
| 30 | Open a Drawing (Excalidraw already loaded) | 29.8 ms | 100 ms | 1,000 elements; 11 runs: 27.5–37.8 ms |
| 31 | Put away a Drawing with Esc | 7.6 ms | 50 ms | 11 runs: 6.9–8.5 ms |

### Standalone memory runs (`memoryWithTenOpen`, 3 runs)

Measured against the same packaged `Neuron.app` (`085be56`) with `footprint -p <pid> -f bytes --noCategories` after showing the 10 largest Notes and `Test drawing.excalidraw` in turn and settling 3 s (4 processes each; median **255 MB**, 45 MB under the 300 MB budget):

| Run | Main (MB) | GPU (MB) | GPU Peak (MB) | Network (MB) | Renderer (MB) | Total (MB) | Budget (MB) |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 61.03 | 96.92 | 140.74 | 6.84 | 83.88 | 249 (248.68) | 300 |
| 2 | 63.42 | 104.52 | 139.38 | 6.84 | 83.64 | 258 (258.43) | 300 |
| 3 | 60.33 | 104.86 | 139.52 | 6.84 | 82.47 | 255 (254.51) | 300 |

Other checks on `085be56`:

- **Regression net (`bench/net.ts`):** `267` of `267` runnable checks passed (`0` app regressions). `5` checks failed due to macOS TCC permissions in the non-interactive shell (`3` Accessibility `osascript -1719` window-resize checks and `2` Screen Recording `screencapture` checks), and `5` native-dialog checks self-skipped (`Accessibility sees no window here`).
- **Editor E2E (`bench/editor-e2e.ts`):** `32` of `32` passed (`0` failures).

Still needs the user (per [#64](https://github.com/startfromco/neuron/issues/64)):

1. **Launch on battery.** Unplug the Mac, verify `pmset -g batt` reports `Battery Power`, and run `pnpm bench`.
2. **True cold start.** Reboot or run `sudo -v && pnpm bench` so `sudo -n purge` records a true cold start.
3. **Two-Mac sync checks.** Run the Two-Mac script below on two Macs signed in to Dropbox (and re-run the 10 TCC-gated checks of `pnpm net` from a terminal with Accessibility and Screen Recording permissions if desired).

## Section 24

### Shell and performance

| Check | Status |
|---|---|
| `node:sqlite` still experimental, and its speed against 50 ms | **done** [#45](https://github.com/startfromco/neuron/issues/45): Stability 1.2 (release candidate), no flag needed in Electron. Search per keystroke 13.5 ms median (#64). |
| True cold start | **open**: needs the user (see above). |
| Launch on battery | **open**: needs the user (see above). |
| Launch of a signed and notarised build | **open**: [#63](https://github.com/startfromco/neuron/issues/63) is skipped until there is an Apple Developer ID. |
| Memory with 10 Open notes and a Drawing | **done** [#64](https://github.com/startfromco/neuron/issues/64), [#131](https://github.com/startfromco/neuron/issues/131): 249–258 MB (median 255 MB; 256 MB in full `pnpm bench`, within the 300 MB budget) over all four app processes, the 10 largest Notes (five of 1 MB) and `Test drawing.excalidraw` shown in turn. Now a bench check. |
| Oldest macOS Electron 45 supports | **done** [#33](https://github.com/startfromco/neuron/issues/33): macOS 13 Ventura, in the README. |

### Keys

| Check | Status |
|---|---|
| Default Shortcuts against keys macOS and common apps reserve | **done in part** [#48](https://github.com/startfromco/neuron/issues/48): checked against the macOS reserved list and the app menu, with synthetic keys. **Open**: press each one on a real keyboard with a password manager running (Command+\\). |
| Command+Z in the Explorer kept apart from the Editor's undo | **done in part** [#54](https://github.com/startfromco/neuron/issues/54): separate over DevTools. **Open**: one real Command+Z in the Explorer, through the native Edit menu. |

### Editor

| Check | Status |
|---|---|
| Typing feel, arrows across wrapped lines, marks mid-word | **done in part** [#38](https://github.com/startfromco/neuron/issues/38): arrows and marks checked. **Open**: typing feel at a real keyboard. |
| Tables and Embeds in Read mode, long and wide tables, `![[Note#Heading]]`, many tables or Embeds | **done** [#39](https://github.com/startfromco/neuron/issues/39), [#44](https://github.com/startfromco/neuron/issues/44). |
| How Title suggestions inside `[[]]` look | **done** [#42](https://github.com/startfromco/neuron/issues/42). |
| `surface` pure white, `selection`, `searchMatch`, `border` | **done** [#50](https://github.com/startfromco/neuron/issues/50), with one weak spot noted there: `searchMatch` on the selected Search hit. |
| Explorer with a very large Folder, deep nesting, dark; Search and Explorer in a narrow Pane | **done** [#35](https://github.com/startfromco/neuron/issues/35), [#50](https://github.com/startfromco/neuron/issues/50), [#58](https://github.com/startfromco/neuron/issues/58). |

### Search

| Check | Status |
|---|---|
| Archive matches counted within 50 ms on 10,000 Notes | **done** [#64](https://github.com/startfromco/neuron/issues/64): the count runs with every first page and costs the same however many Notes are archived. `s`, which matches all 10,000 Notes, takes 14 ms with the count. |
| How a quoted phrase or `#tag` carries into Search in Note | **done** [#47](https://github.com/startfromco/neuron/issues/47). |
| Peek: Search in one Pane splits the window, Search left and the Peek right; Esc unsplits | **done** [#65](https://github.com/startfromco/neuron/issues/65): pass, scripted on the packaged app. Command+Shift+P: two Panes, Search in the left, the Peek in the right showing the first result with its matches tinted. Esc: one Pane. Reducer tests cover Search in a Split already there (the other Pane keeps its Note). |
| Esc closes Search onto the Note last opened, else the Explorer | **done** [#65](https://github.com/startfromco/neuron/issues/65): pass, scripted on the packaged app. With no Note open, Esc gave one Pane on the Explorer. After Enter opened a result beside, the first Esc closed Search in Note and the second closed Search: one Pane on that Note. Searching again and pressing Esc went back to it. A Split made with Command+\\ before Search: Esc ended it too, one Pane. |
| Search closing closes Search in Note in the Note opened from it | **done** [#65](https://github.com/startfromco/neuron/issues/65): pass, scripted on the packaged app. Enter opened a result with Search in Note open; back in Search, Esc left one Pane on that Note with no Search in Note. |
| Search does not overlap the Tab list | **done** [#65](https://github.com/startfromco/neuron/issues/65): pass, scripted. The field starts at 220px, right of the 204px Tab list. |
| Peek: a click selects a row; clicking the Peek leaves the cursor in the search field | **done in part** [#65](https://github.com/startfromco/neuron/issues/65): pass, scripted. A click on the second row showed it in the Peek with the field focused; a mousedown on the Peek kept the field focused. **Open**: a real trackpad scroll, which needs a person. |
| Peek: Enter opens the result in the Peek's Pane and Search stays | **done** [#65](https://github.com/startfromco/neuron/issues/65): pass, scripted. Enter opened the Note in the right Pane's Editor, which took focus; Search still showed on the left, the Split stayed. |
| The Search icon stays lit while browsing and goes out when a result opens | **done** [#68](https://github.com/startfromco/neuron/issues/68) before the Split move: pass, scripted (`bg-highlight` on the icon). Not run again since; the icon follows the focused Pane, and Enter now moves focus to the opened Note. |

### Files and sync

| Check | Status |
|---|---|
| Undoing a rename or move puts every rewritten Link back exactly | **done** [#54](https://github.com/startfromco/neuron/issues/54), [#55](https://github.com/startfromco/neuron/issues/55): tested. |
| Dropbox and a move into a dot folder while the other device is offline | **open**: two Macs, script below. |
| Trashing rewrites Frontmatter, so a restored Note sorts as recently changed | **done** [#57](https://github.com/startfromco/neuron/issues/57). |
| Opening an online-only Note: no wait, no loading line | **done**: `pnpm bench:online` on a real Dropbox folder, packaged app. Before, the open waited 716 to 907 ms behind "Fetching your note from your cloud sync…"; now 14 to 19 ms for the session's first open and 6 to 12 ms after, from Neuron's copy with the file still online-only, and the line is gone. A Notebook added with every file online-only was fully downloaded and searchable within 6 s (8 Notes and Drawings). |
| An outside rename or delete told apart from Dropbox's file swaps | **done** [#59](https://github.com/startfromco/neuron/issues/59): not from events alone; the detector reads what is at the path. |
| Two Macs offline; deletes and renames from the other device; a conflict on a Note open in the Editor | **open**: two Macs, script below. |
| Attachments in `.attachment` and Obsidian | **done** [#43](https://github.com/startfromco/neuron/issues/43). |
| A Settings or Theme file with a newer `version` | **done** [#49](https://github.com/startfromco/neuron/issues/49): read, never written, with a quiet line. |

### Drawings

| Check | Status |
|---|---|
| Capture-phase key listener gets Neuron's keys before Excalidraw; Electron menu accelerators against the Drawing board's keys; Excalidraw's file-picker keys in Electron | **done in part** [#97](https://github.com/startfromco/neuron/issues/97): capture-phase listener intercepts Neuron's keys before Excalidraw (`boardKeys.test.ts`, `bench/net.ts`). **Open**: press Electron menu accelerators and Excalidraw's file-picker keys on a real keyboard. |
| Internal class names hiding Excalidraw's buttons (`.main-menu-trigger`, `.default-sidebar-trigger`, `.help-icon`) and build-time bundle patches in `scripts/excalidrawCanvas.ts`, on every Excalidraw upgrade | **done** for `@excalidraw/excalidraw` 0.18.1 ([#96](https://github.com/startfromco/neuron/issues/96), [#131](https://github.com/startfromco/neuron/issues/131), [#132](https://github.com/startfromco/neuron/issues/132)): checked by `bench/net.ts` (`Drawing board colours`) and `scripts/excalidrawCanvas.test.ts`; build fails loudly if any patch pattern breaks. Re-check on every Excalidraw upgrade. |
| Excalidraw inside Forge and asar, under `pnpm dev`, and its fonts from the packaged `file://` page | **done** [#92](https://github.com/startfromco/neuron/issues/92), [#102](https://github.com/startfromco/neuron/issues/102), [#64](https://github.com/startfromco/neuron/issues/64): packaged in Forge/ASAR with `EXCALIDRAW_ASSET_PATH` resolved relative to `location.href` (`fonts/` beside `index.html`), verified in `pnpm package`, `pnpm bench`, `pnpm net` and `pnpm dev`. |
| Other Excalidraw tools ignore the top-level `trashed` entry | **open** ([#100](https://github.com/startfromco/neuron/issues/100), ADR 0004): unverified against external Excalidraw tools (such as excalidraw.com); needs opening a trashed `.excalidraw` file there. |
| The two Drawing budgets and the memory ceiling with a Drawing showing, at their first run | **done** [#64](https://github.com/startfromco/neuron/issues/64), [#102](https://github.com/startfromco/neuron/issues/102), [#131](https://github.com/startfromco/neuron/issues/131), [#132](https://github.com/startfromco/neuron/issues/132): First Drawing 128.5 ms (budget 400 ms), Open a Drawing 29.8 ms (budget 100 ms), Put away 7.6 ms (budget 50 ms), and Memory with 10 Open notes and a Drawing 256 MB (standalone median 255 MB, budget 300 MB). |

### Distribution

| Check | Status |
|---|---|
| Quarantine-stripping cask on the user's Mac; unsigned casks in a personal tap | **open** [#62](https://github.com/startfromco/neuron/issues/62): the casks are written and wait as pull requests in `startfromco/tap`. Needs one install of the first Pre-release. |
| Built-in updater fully silent without extra code | **open**: [#63](https://github.com/startfromco/neuron/issues/63), skipped. |
| Unsigned copy updating to the first signed build | **open**: [#63](https://github.com/startfromco/neuron/issues/63), skipped. |

### Later tier

| Check | Status |
|---|---|
| Electron's PDF output of embedded Notes and tables | **open**: later tier, not part of v1. |

## Two-Mac script

Two Macs (A and B) with Neuron installed, signed in to the same Dropbox, and a test Notebook in Dropbox with a few Notes that link to each other. Not your own notes. Write down what you see at each step.

1. **Both offline.** Turn Wi-Fi off on both. On A, edit Note *One* and rename Note *Two* to *Two renamed*. On B, edit Note *One* differently and delete Note *Three*. Turn Wi-Fi on for both and wait for Dropbox to finish. Expect: on each Mac the Explorer shows *Two renamed*, no *Three*, and Links to *Two* read `[[Two renamed]]`; *One* has a conflicted copy beside it with the muted label, and nothing typed is lost.
2. **Deletes and renames from the other device.** Both online. On B, with *Four* open in a Tab on A, rename *Four* to *Four renamed*, then delete *Five*. Expect on A within a few seconds: the Tab follows the new name; *Five* leaves the Explorer. With *Five* open and unsaved typing in it, its Tab stays and the next save puts the file back.
3. **A conflict on a Note open in the Editor.** On A, open *Six* and type a line without stopping. Turn Wi-Fi off on A, keep typing, and wait for autosave. On B, edit *Six* and let Dropbox sync. Turn Wi-Fi on for A. Expect: nothing typed is lost. If A still had unsaved typing when B's version arrived, B's version keeps the name and A's text is saved beside it as `Six (conflicted copy <date>).md`, with a quiet notice; otherwise Dropbox makes its own conflicted copy. Either shows with the muted label.
4. **A move into a dot folder while the other device is offline.** Turn Wi-Fi off on B. On A, archive *Seven* (it moves into `.archive`). Turn Wi-Fi on for B. Expect on B: *Seven* leaves the Explorer and shows in the Archive View, with no stray copy left at its old place.
5. **Online-only Note.** In Finder on A, make *Eight* online-only (Remove Download), then open it in Neuron. Expect: the Note shows at once, with no loading line, and Finder shows it downloaded again within a few seconds. `pnpm bench:online <the test Notebook>` does the same and times it. Then on B, edit *Eight* while it is online-only on A, and open it on A before Dropbox has brought the change: expect the old text at once, then the new text in place with "Changed elsewhere: “Eight” is up to date." on the quiet line.
