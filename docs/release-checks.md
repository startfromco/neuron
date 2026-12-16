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
| Switch between Explorer, Favourites and Search | 2.7 ms | 50 ms |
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

## Section 24

### Shell and performance

| Check | Status |
|---|---|
| `node:sqlite` still experimental, and its speed against 50 ms | **done** [#45](https://github.com/startfromco/neuron/issues/45): Stability 1.2 (release candidate), no flag needed in Electron. Search per keystroke 13.5 ms median (#64). |
| True cold start | **open**: needs the user (see above). |
| Launch on battery | **open**: needs the user (see above). |
| Launch of a signed and notarised build | **open**: [#63](https://github.com/startfromco/neuron/issues/63) is skipped until there is an Apple Developer ID. |
| Memory with 10 Open notes in the real Editor | **done** [#64](https://github.com/startfromco/neuron/issues/64): 355 MB over all four app processes, the 10 largest Notes (five of 1 MB) shown in turn. Now a bench check. |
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
| Opening an online-only Note: the wait behind "Fetching your note from your cloud sync…" | **done in part** [#60](https://github.com/startfromco/neuron/issues/60): reading a 2 KB online-only Note took 850 ms. **Open**: seen in the app on a real Dropbox folder (script below). |
| An outside rename or delete told apart from Dropbox's file swaps | **done** [#59](https://github.com/startfromco/neuron/issues/59): not from events alone; the detector reads what is at the path. |
| Two Macs offline; deletes and renames from the other device; a conflict on a Note open in the Editor | **open**: two Macs, script below. |
| Attachments in `.attachment` and Obsidian | **done** [#43](https://github.com/startfromco/neuron/issues/43). |
| A Settings or Theme file with a newer `version` | **done** [#49](https://github.com/startfromco/neuron/issues/49): read, never written, with a quiet line. |

### Distribution

| Check | Status |
|---|---|
| Quarantine-stripping cask on the user's Mac; unsigned casks in a personal tap | **open** [#62](https://github.com/startfromco/neuron/issues/62): code merged, Homebrew docs checked. Needs the user to create the tap repo and install once. |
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
5. **Online-only Note.** In Finder on A, make *Eight* online-only (Remove Download), then open it in Neuron. Expect: "Fetching your note from your cloud sync…" shows, then the Note; note how long it took.
