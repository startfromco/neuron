# Budget harness

Measures the packaged app against the budgets in `docs/spec.md` section 3. It runs before each release on the reference Mac, never on every commit (`pnpm test` runs only its unit tests).

```sh
pnpm bench:notebook         # writes the test Notebook to <OS temp dir>/neuron-test-notebook
pnpm bench                  # packages the app, runs every check, exits 1 if any FAIL
pnpm bench ~/some/notebook  # either command takes another folder
```

The test Notebook (`test-notebook.ts`) is 10,000 Notes in nested Folders, with Links and Tags, a median of about 1 KB and five Notes of about 1 MB, plus 100 Drawings: `Test drawing.excalidraw` at the root, 1,000 elements (shapes, arrows, text in each of Excalidraw's fonts, one image), and 99 small ones. The Drawings come from a PRNG of their own, so the Notes are byte for byte what they were. It is the same on every run. Never commit it.

A check FAILs when its number misses the budget by more than 20%. Anything a check records (a true cold start, raw runs) is printed but never fails the run.

Node runs these files directly, so every module they reach, in `src` too, must load in plain Node: imports with their `.ts` extension, and no JSON file imported as Vite takes it. `budget.test.ts` checks it.

## Launch

The renderer calls `window.neuron.usable()` two frames after it has painted the Explorer. When `NEURON_BENCH=1` is set, main then prints `neuron:usable <ms since process start>` to stdout, and `launch()` in `budget.ts` reads it.

The app runs with `--disable-backgrounding-occluded-windows`, as in the regression net: a window something covers would otherwise stop drawing, and a check waiting for a frame would end the run with "the app did not answer within 30 s".

The run first prints the power source (`pmset -g batt`); the budgets are for battery power. It then prints the app's size on disk, recorded and never judged.

A true cold start needs the disk cache purged with `sudo purge`. The harness tries `sudo -n purge` and otherwise records the first launch, noting that it was not a true cold start.

## Unfold a Folder

`inPage()` launches the app with `--remote-debugging-port=0`, waits for `neuron:usable`, and evaluates a script in the window over the DevTools protocol. Its third argument runs before the app quits, and is handed `ask` to evaluate a second script, for a check that acts outside the window between two steps. The unfold check clicks the top-level Folder with the most items, then times Right from the keydown until React has committed and the new rows are laid out (not painted), 15 times, and reports the median.

## Open a Note, switch Tab, put away

These checks first write the Tabs and selected row the app restores at launch (`tabs.json` in the run's own support folder, through `explorerState`), then drive the window with `inPage()`. The Editor sets `data-note` on its host once a Note's text is in CodeMirror; a check times from the keydown until that holds and layout is done.

- **Open a Note up to 100 KB** and **Open a 1 MB Note**: the largest Note under each size is selected at launch; Enter opens it and Command+W closes it, 11 times. The test Notebook's largest Note under 100 KB is only about 5 KB.
- **Switch Tab** and **Put away**: two Tabs restored; Command+1 (the last restored, at the top of the Tab list) and Command+2 alternate, each followed by Esc to the Explorer focused, 15 times.

## Switch between Explorer, Bookmarks and Search

Every 50th Note of the test Notebook is a Bookmark (200 in all); a test Notebook written before Bookmarks has none, and the check fails asking for a fresh one. Command+Shift+P, Command+Shift+E and Command+Shift+D take turns, 10 times each, each timed from the keydown until Search's field, the Explorer or Bookmarks has focus and, for Bookmarks, its rows are laid out. Bookmarks come from the Search index, which the runner has finished building before the checks start.

## Search

Before the checks, the runner launches the app once and waits for `neuron:settled`, so no check starts while the index is still building (an index from another schema, or a forgotten one, is rebuilt then, Links included) or Notes are still being copied. Main prints `neuron:settled <ms since process start>` once nothing is left reading the Notebook after a rescan: Search synced and every Note's kept copy up to date. Main prints `neuron:indexed <ms since process start>` once the background index sync has finished; `launch(run, 'indexed')` waits for that signal instead of `neuron:usable`. The Search View sets `data-query` on `.search` when results for that query are on screen, and `data-indexing` while the index is still building.

- **Search results per keystroke**: the index is built first, so the timing does not include indexing. Command+Shift+P opens Search, then each prefix of `garden plan` and `quiet "summer market` is typed one character at a time and timed from the input event until its results are laid out. The check reports the median.
- **Filtered Search per keystroke**: the same, typing `#work garden plan` and `summer #home #idea`, so most keystrokes carry a Tag filter and some are Tags alone.
- **Browse Search results**: types `note idea plan meeting draft project review garden`, whose first 50 results hold all five 1 MB Notes, then presses Down 49 times, each timed from the keydown until the Peek shows the newly selected Note laid out (the Peek sets `data-note` on its host once the Note's text is in CodeMirror and scrolled to its first match). It reports the median, and records the max and the runs that landed on a 1 MB Note.
- **First open of a Notebook**: each run first deletes the Notebook's folder under the run's support folder, including its `search.db`. One check times process start to `neuron:usable`, the other process start to `neuron:indexed`.

The keystroke and browse checks measure with the Peek showing, and fail if `.search-peek` is missing. Search always splits the window to show it, so the bench needs no window change.

## Command palette

Command+P opens the palette; the check then types "notes in index" one letter at a time, setting the field and firing `input` as typing does, and times each keystroke until React has committed the results and they are laid out. Each keystroke matches across every Note, so it reports the median keystroke.

## Keystroke in a 100 KB Note

The test Notebook has no Note near 100 KB, so this check writes its own Notebook to the OS temp dir with one Note of about 100 KB that uses every style live preview renders, and restores it as Tab 1. It types with `document.execCommand('insertText')`, the browser's own input path, at the end of the first body line, and times each character until the line holds it and layout is done, 40 times. The **No dropped frames** check then types one character per frame, and scrolls 40 px per frame, 90 frames each, and counts the gaps longer than 1.5 of the display's own frame (the median gap: 8.3 ms on the reference Mac's 120 Hz display). Its budget is 0.

## Search in Note in a 100 KB Note

The same Note. Command+F opens Search in Note, then `e`, `t`, `a` and `o` are typed over each other 5 times: one letter is the most matches a query can have. Each is timed from the input event until its matches are marked and laid out. The check reports the median and records typing `window` letter by letter.

## Type in a 100 KB Note

Writes `Bench typing.md` (100 KB) into the Notebook, restores it as the only Tab, and shows it with Command+1. Each of 15 runs types one character with `document.execCommand('insertText')` and is timed until CodeMirror's state holds it (autosave's update listener included) and layout is done. Then Command+S, and the check fails if the file on disk does not start with the typed characters. The Note is removed afterwards.

## Save the Open note

Writes `Bench save.md` (100 KB) into the Notebook, restores it as the only Tab, and shows it with Command+1. Each save types one character at the start of the Note with `document.execCommand('insertText')`, then presses Command+S. 15 saves run one after another, each timed from the keydown to main's answer (the `neuron:save` User Timing measure, which ends when the write's promise settles), and the check reports their median. Then 30 more saves, each after a pause of 100 to 140 ms, so the change detector (which looks 100 ms after the last file event) is looking while the next save writes, and a last look 1 s later. The check fails if the file on disk does not start with the 45 typed characters, or if main reported any of its own saves as an outside change. The Note is removed afterwards.

## Cursor move or keystroke among Links

Writes `Bench links.md` into the test Notebook: a heading, then 20 lines that each start with a Link, 10 to Notes at the Notebook's root and 10 Broken links. Every Link drawn asks the Link resolver whether it is broken, so this is the check that a Notebook's size does not reach the cursor: before the resolver, each Link scanned every Note and Drawing path. It restores the Note as the only Tab, shows it with Command+1, and fails unless the window shows 20 Links, 10 of them broken. Then, 20 times, it presses Down onto the next Link's line, timed until the cursor is there and layout is done, puts the cursor at the start of that line, and types one character with `document.execCommand('insertText')`, timed until CodeMirror's state holds it and layout is done. It reports the median of all 40 and records each median. Then Command+S, and the check fails unless the file has each typed character at the start of its Link's line. The Note is removed afterwards.

## Change a Setting

Saves Settings that do not affect the listing through `window.neuron.saveSettings`, as the window's own saves do: Show the Left sidebar, Zoom, Font size and the Left sidebar's width, each to another value and back (8 saves). Each is timed from the save until main has settled: its answer, or, when the save set off work in main, the end of that work.

With `NEURON_BENCH=1`, main counts its work over every Notebook: Notes and Drawings the Notebook index read, settings files read for the Right sidebar's rows of Notebooks, walks of the Notebook or one of its Folders, and listings sent to a window (a rescan's answer, an outside change, or a read of the Archive, the Trash or the Attachments), with the time of the last. `window.neuron.benchWork()` answers with those counts once the index has settled; the check takes main as settled once they stay the same over 400 ms, longer than the settings watch's 50 ms and the change detector's 100 ms waits. The check FAILs whatever its time if any save read a Note, walked the Notebook or sent a listing. The settings file is put back as it was afterwards.

## Show the Right sidebar

Clones the test Notebook into the OS temp dir and adds 100 Todos of 10 Scheduled tasks each, over 200 days, far more than a person keeps, and registers two other Notebooks, so all three rows show. After a launch that builds the index, it shows and hides the Left sidebar and then the Right one with their Shortcuts, 15 times each. Each show is timed from the keydown until the panel is in its own column with all it holds laid out, which includes saving the Setting. The check reports the Right one's median and records the Left one's as the baseline. It FAILs whatever its time if main read a file of any of the three, walked the Notebook or sent a listing meanwhile (counted as for the Settings check, so not the settings file each show saves).

Measured in December 2026 over 5 runs of the check: the Left sidebar's median was 12 to 16 ms, and the Right one's, with 1,000 Scheduled tasks, 36 ms (35.7 to 36.4). The budget is 50 ms, as for the window's other switches of what shows.

## Rename

Writes its own Notebook to the OS temp dir: `Plan.md` and 100 Notes that each link to it as `[[Plan#Steps|the plan]]`. With `Plan.md` selected, each of 11 runs presses Command+Shift+R on the Explorer, sets the name field (Goals, then Plan, and so on) and is timed from Enter until the quiet line says "Renamed", which shows once main has renamed the file and rewritten every Link. The check fails if any Note does not end up linking to `Goals`. The Notebook and what the app kept for it are removed afterwards.

## Batch Move

Clones the test Notebook into the OS temp dir (APFS clones, so it is instant and the test Notebook never moves), puts the first 1,000 Notes by path (one per file name) in a `Batch` Folder and adds an empty `Moved` Folder. It launches once to build Search, then launches again and waits 5 s, so the timed move does not include its wait for the Link index (a move waits until a reconcile has brought the Links in, read from the Search database on a launch after the first). Then 3 times, in the Explorer, it unfolds `Batch`, selects its Notes with a click and a Shift-click, runs Move from the palette and chooses `Moved`. The move is timed from the Enter until the quiet line says "Moved 1000 items to Moved", the last Note's row shows in `Moved` and no row is left under `Batch/`: main has moved the files, rewritten the Links, the Link index and Search have followed, and the Explorer is redrawn and laid out. Its Command+Z undo is timed the same way and recorded. The check fails if undo left the Notes moved, and FAILs whatever its time if main walked the Notebook or a Folder, or sent a listing, over the 3 runs (counted as for the Settings check).

## Batch Archive, Trash and Restore

Clones the test Notebook into the OS temp dir as Batch Move does and launches once to build Search. Each of 3 launches waits 5 s for the Link index, then, with the first 1,000 Notes by path, calls in the window `window.neuron.archive` and `window.neuron.undo`, then `window.neuron.trash` and `undo`, then `trash` again, `window.neuron.restore` with their paths in the Trash, `undo`, and `restore` once more, untimed. Each call is timed to main's answer, which comes once the files are moved (and, for Trash and Restore, every Note's `trashed` date written or taken out) and the Link index and Search follow. After each step it counts the Notes in `window.neuron.archiveTree()` and `window.neuron.trashTree()`. The check fails if a step left other than 1,000 Notes in the Archive or the Trash, if an undo left any there, or if the Notebook's checksum after a launch's steps differs from before. The 3 checks (Archive, Trash, Restore) read the same runs; each reports its median and records its undo's. It does not time the renderer redrawing the Explorer.

## Outside change to one Note

Clones the test Notebook into the OS temp dir and launches until Search is built, opens Search for `quokka` (no Note holds it), then 11 times writes `0 Outside <n>.md` with an outside quokka in it. When `NEURON_BENCH=1` is set, main prints `neuron:noticed <epoch ms>` as the change detector reports a change, before the Notebook index brings anything in line. Each run is timed from that line to the window showing the new Note's row in the Explorer under Search and its hit in Search's results, laid out; both clocks are epoch time. It reports the median. The `0` puts the Note first among the root's Notes, so its row is drawn without scrolling. The clone is removed afterwards.

## Memory with 10 Open notes

Restores the 10 largest Notes of the test Notebook (the five 1 MB ones among them) and the test Drawing as Tabs, the Drawing restored first so it is the oldest, shows each with Control+Tab from the top of the Tab list, the Drawing last, waits 3 s, then sums `phys_footprint` from `footprint` (the figure Activity Monitor shows as Memory) over the app's process and every process under it (Electron's GPU, renderer and utility helpers). Budget 300 MB, a ceiling. `inPage()` takes an optional third argument that runs with the app's pid before it quits.

The unfold check first saves the Notebook with nothing unfolded and no Tabs, since earlier checks reveal Notes deep in the tree.

## Drawings

The Drawing board sets `data-drawing` on `.drawing-board` once Excalidraw has loaded the scene and fitted it to the window: the canvas drawn and ready. `DrawingBoard`'s module sets `window.EXCALIDRAW_ASSET_PATH` as it loads, so its absence means launch loaded none of Excalidraw. The budgets are first guesses (spec section 3), to be tuned after their first run.

- **First Drawing of a session**: `Test drawing.excalidraw` is restored as Tab 1. Each of 5 launches fails if Excalidraw is already loaded, then times Command+1 until the canvas is ready, Excalidraw's code included.
- **Open a Drawing** and **Put away a Drawing**: the test Drawing is selected at launch; Enter opens it once to load Excalidraw, then 11 times Enter is timed to the canvas ready and Esc to the Explorer focused.
- **Memory** shows the test Drawing last, after the 10 largest Notes.

## Editor keys

`editor-e2e.ts` presses real keys in the packaged app (Enter, Backspace, Tab, Shift+Tab, Down in lists, quotes and code blocks) and prints each case's result, the cursor shown as `|`. It also screenshots a Note that holds every markdown style. Run it after `pnpm package`; it exits 1 if any case fails:

```sh
node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON bench/editor-e2e.ts <shots folder>
```

## UI screenshots

`ui-shots.ts` launches the packaged app with a throwaway profile and photographs Onboarding, an empty Notebook, and the Explorer, a Note, the Command palette (Notes, Commands and Themes), Search, Settings, the Themes screen and a Drawing in each built-in Theme (48 PNGs). Run it after `pnpm package` and look at the PNGs:

```sh
node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON bench/ui-shots.ts <shots folder>
```

## Regression net

`net.ts` drives the packaged app through what a person does and checks the result on disk and on screen. It checks behaviour, not timing. The Mac's Open dialog cannot be driven from outside: with `NEURON_BENCH=1` and `NEURON_BENCH_CHOOSE` naming a file, Add Attachment takes the paths in that file, a JSON array, as if they had been picked. Nor can the sheet that asks before leaving with a failed save be pressed reliably: with `NEURON_BENCH_ANSWER` naming a file, the button that file names is taken as pressed, and main prints `neuron:asked <the question>`. With `NEURON_BENCH=1` a window also ignores the Mac's own pointer, which would otherwise call up a sidebar, or keep one from leaving, wherever it rests over a window; the mouse events the harness sends reach it. Each scenario gets its own Notebook and support folder in the OS temp dir, which are removed at exit:

- **Save**: typing, Search, Tags, the Bookmark Property, no Conflicted copy.
- **Paste**: a web address pasted over a selection and its Undo, Paste as plain text, an image pasted with an address, and files dropped, shown in the Note and in Attachments, one refused, a Note among them, and one named like a file deleted in Finder.
- **Drawing board colours**: Excalidraw's hint text, key hints and zoom buttons in the Theme's own colours, only picked options filled, and its words in the Interface font, in Carbon, Neon and Paper.
- **Links**: Broken links, archived targets (shown and followed), Drawings, shared Titles, Conflicted copies, Embeds, and the Peek drawing Links and an image Embed as the Editor does.
- **Clicks**: clicks made as a hand makes them, the pointer moving 3 px while the button is down. Each leaves the cursor on the character clicked: below an image, a table, a Note Embed or a heading whose line holds the cursor, and in a line with a long link. Then a drag across lines whose marks are hidden, a double-click, a triple-click, a drag after a double-click and after a Shift double-click, a second click in the same place, a click that follows a Link, and a click on an image.
- **Code blocks**: the copy icon on a block under the pointer (at its top right, moving no line), a click copying the code without fences or a list's or quote's indentation while the text, selection, scroll and focus stay as they were, a block of an embedded Note, an indented block in a scrolled Note, a Note scrolled under a still pointer, a tall block scrolled part-way out, Read mode, an archived Note, and Copy Code block offered in the palette only with the cursor in a block.
- **Rename field**: a double-click, a triple-click and a ⇧-click in the name of a Note, Drawing, Todo or Folder being renamed, and in a new one's, acting on its text alone; a drag from a Folder's name out onto its row leaving the Folder as it is; a click on that row's icon still folding it; and a double-click on any other row still opening it.
- **Rename and move**: every Link form rewritten, a Folder renamed by case only listed once, the Tab and Bookmark following, undo byte for byte.
- **Archive, trash, restore**: several items and a Drawing, each with its undo, the Drawing byte for byte; a trash that fails part-way on a locked Folder.
- **Own actions**: a new Note, Folder and Drawing, a rename, a move of a Note and a Folder, Bookmarks on several Notes, archive, unarchive, trash and restore, each undo, and a move that stops part-way on a locked Folder. After each, the Explorer, the Archive, the Trash and Bookmarks list what is on disk, while main sent no listing and walked no Folder but one that moved.
- **Outside changes**: a file written, changed, renamed, moved or removed from outside, a Drawing written outside and then renamed in Neuron, an outside change over unsaved typing, Folders made, renamed and removed outside (an empty one included), and no outside change sending the window the whole listing.
- **Settings**: Zoom, Font size, the Theme, what is wrong in a Theme file, the shown Left sidebar, a value typed when a Shortcut or quitting leaves Settings or the file changes, a refused value corrected, a hand edit, a renamed Special folder, every dropdown's list as wide as its field and closed alone by Esc, and the font search clear of its icon over rows of one height.
- **Themes**: the Themes screen opened from the palette, a colour shown while it is dragged and saved once, when it rests, with everything else in the Theme file kept, a hex value typed, a change by another app shown, a refused save said and the file’s colour back, a colour picked just before Esc or quitting saved, a value that is no colour refused, a role taken out, a faint colour named under its row, plain names and no code name on screen, the list on screen named where a file has both, a newer, broken or missing file with no colour rows, and each built-in Theme’s colours, locked.
- **Vibrant colours**: the Setting from Settings, the Themes screen and the palette, each built-in Theme off and on, a Theme with none (the checkbox off limits and saying why, the Command not offered, the Setting kept), a vibrant colour of a Theme file added, changed beside the Theme's own of the same role, changed by another app and cleared, and the Setting after a launch.
- **Theme samples**: a built-in Theme saved from the Themes screen in a Notebook with no themes folder yet, through the Mac's Save dialog (the Mac unlocked): cancelled, refused under a built-in Theme's name, and saved with all twelve colours that can be vibrant, offered at once, also where the themes folder is a link, and a colour of it changed; and nothing but a built-in Theme saved.
- **Launch**: a rename straight after a first open, Tabs, unfolded Folders and the Selection, a Note changed while closed, a rename straight after launch, and a Link added while closed rewritten by it.
- **Notebooks**: the Right sidebar's rows from a registry file an earlier Neuron wrote, the one showing lit and each with its Avatar; a switch from a row, by a double-click once, and by the keyboard; the lit row doing nothing; a missing folder left out and back; the order kept over a relaunch; Open Notebook by its button and by a Shortcut set for Add Notebook; two of the same name told apart; and one open in another window left there.
- **Two windows**: two Notebooks in two windows, switching Notebook from a row of the Right sidebar, and both windows switching to one Notebook at once, which opens in one.
- **Switch Notebook with a failed save**: a click on a row asks first; Cancel stays with the text as typed, and Switch Anyway switches.
- **Command palette**: its footer inside the smallest window with the last row still reached, and Command+Enter on a Note opening it in place of a Drawing.
- **Tooltips**: each icon's name and Shortcut as rebound, a disabled icon's too, no macOS hover label left, one Esc putting a Note away under a tooltip, and none during a drag.
- **Quick capture**: New Note from the Launchbar, its Shortcut and the palette at the root whatever is selected or showing, and from above the list in the selected Folder; the lit icon; a Launchbar order saved before New Note was in it; a new Note opening with its Title selected, and leaving the Explorer when deleted outside.
- **New Drawing**: from the Launchbar, its Shortcut and the palette at the root with no panel; no file from hover, scroll, zoom, leaving or quitting, and one right after the first change; Rename, Move and Copy Path writing it, Archive and Trash closing it; a name taken meanwhile; a first write that fails, then succeeds.
- **Todos**: New Todo from the Launchbar, its Shortcut and the palette at the root, with no file while it is empty; a typed Title naming its file, and the first Task writing an unnamed one; New Todo from the Row menu; an existing one opened in Read mode, its web addresses, a Task completed and undone there, and the switch from Edit mode keeping what "Add a task" holds and dropping no dragged row, and another Todo shown instead leaving it in the one it was typed in; Tasks reordered by the handle and the keyboard, completed, deleted (from the Task menu too) and reopened, with undo and redo; typing in a Task saved with the cursor still in it, and undo in the "Add a task" row and the tag field; a Bookmark and a Tag in the file; Search by a Task and its Peek; an Embed following its Todo; an outside change reloaded, and kept beside unsaved changes, typing still in its field among them, as a Conflicted copy; one deleted outside while typed in, put back; one Todo in both Panes; Archive, Trash and Restore; its Tab back after a relaunch, and what "Add a task" held on quitting a Task; the Task menu from its dots and by a right-click, and the picker it opens; Subtasks added one after another, ticked, moved, dragged, deleted and undone, one being added kept or dropped, saved a second after the last key, by Save now and into the Archive with nothing left where it was, and a repeating Task coming back with them unticked; a mouse click on a checkbox below the current Task, whose empty lines fold away, and a real right-click, whose menu keeps the rows still; Subtasks left as they are by completing their Task, and out of an Embed; Attachments copied from outside, used where they are, refused, missing and removed (from the palette too), with the file on disk, added to a Todo moved while the dialog was open, their copies gone when no Task took them, the page reloads or Neuron quits, and kept when a Task took them as a reload was under way; Search and the Peek by a Subtask and an Attachment, and both read-only in the Archive; and one from a later Neuron or not readable never written.
- **Explorer header**: New Note over the first row's icon with scrollbars that take room and ones that do not, and the one icon that expands or collapses all.
- **Tab list heading**: "Nothing open" under it until a Tab opens and again once the last closes, both on one whole line in the smallest window at a high Zoom, still while the Tabs scroll, and a click on it leaving the cursor in the Note.
- **Left sidebar**: hidden from its icon, the palette and the settings file, each with the pointer over it, its left border included; two quick clicks on the icon; its Shortcut in the Explorer, in a Note and on the Drawing board; its icon and the Launchbar's never over one another at any Zoom in the narrowest window; the ⌘ hold showing hints and never the Left sidebar; and the left edge calling it up.
- **Right sidebar**: hidden in an existing Notebook; shown and hidden by its icon, its Shortcut (rebound too) and the palette, in its own column beside the Panes and the Drawing board, the corner on the same pixels throughout; floating from the right edge with its 300 ms linger, and not for a drag; its width dragged, held to its limits and reset; the narrow window where the Left one narrows and then it floats, its Setting kept; no Launchbar icon covered by a shown sidebar; the Avatar taking no click; its Settings row; and both Settings kept over a relaunch.
- **Scheduled tasks**: the list's order, words, semibold and dots; a day picked, clicked again and forgotten, every month at one height, the cursor staying in the Note; a circle completing a Task on disk in a Todo not open, in one open with typing still in its field, undone there, and in one with an unsaved change in the other Pane; a Repeat moving on; a locked Todo's circle off and its file as it was; a row opening its Todo with that Task focused; an outside change, an archive undone and a deleted Todo followed; Tab, the arrows and the focus after completing; midnight; and the list alone scrolling, with all in reach in the shortest window.
- **Double-clicks on a circle**: one Task completed, not the next that slides under the pointer, and a repeating one once, in the Right sidebar and in the Task list.
- **Notices, Tags and images**: two notices at once kept apart on the window's colour, a long one wrapped in a narrow window with clicks beside a notice let through, an image's right edge inside the column, a Tag removed from the keyboard, and its cross a 24px target.
- **Traffic lights**: photographs the window's top-left corner as the screen shows it (`corner.ts`, with `screencapture`, so the terminal needs Screen Recording) and checks that the sidebar icon sits a light's gap past the green light, level with the lights, and that the Tab list's heading starts below them, at every Zoom step, at two window widths, after a reload and after a launch at 190% Zoom.

```sh
pnpm net                    # packages the app, runs every scenario, exits 1 if any check FAILs
node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON bench/net.ts launch "two windows"  # these scenarios only, already packaged
```

Each check prints one of these:

- `pass`.
- `FAIL` with the reason.
- `known` with an open issue: a bug the app has today. It is listed but not counted. If it passes, it turns into a FAIL, so its mark gets removed.
- `skip` with the reason: the check cannot run where the net runs, as when Accessibility cannot reach a native dialog. It is never counted as a pass.

The times the app takes to show an outside change are printed under their checks. A check fails at 2 s; the promise is about a second. The net launches its own instances, each with its own support folder, and quits each one; a Neuron already running is left alone.

To add a scenario, append a `Scenario` to `scenarios` in `net.ts`. Its `run(t)` calls `t.check(name, async () => …)` for each check, and its last step quits the app. Mark a check that fails because of an open bug with `{ known: '#<issue>' }`.

## Adding a check

Append one entry to `checks` in `budget.ts`:

```ts
{ name: 'Open a 1 MB Note', budgetMs: 200, async measure({ app, notebook }) { return { ms } } },
```

A check whose action did what it must not (read a Note it had no need to) returns `wrong`, the reason, and FAILs whatever its time.

A check that counts something other than ms sets `unit` (`'MB'`, `'frames'`); `budgetMs` and the returned `ms` are then in that unit.

`measure` launches the app however it needs (reuse `launch()`, drive the window with `inPage()`, or add a signal next to `neuron:usable`) and returns the measured ms.

## Open an online-only Note

`pnpm bench:online <Notebook> [Note]` is not part of `pnpm bench`: it needs a Notebook inside a real cloud sync folder (Dropbox), which the test Notebook is not. Use a test Notebook there, never your own notes: the check takes a Note's download away, as Finder's Remove Download does (`evictUbiquitousItem`, through `osascript`). The Note's contents stay in the cloud and Neuron downloads it again.

It launches once so Neuron has seen the Note, takes its download away, then launches with the Note selected, waits for the page's first idle moment (no one presses Enter in the frame the window appears), and times Enter until the Note's text is in the Editor. Then, with the app still running, it takes the download away again and times a second open. It fails if either takes more than 50 ms, or if a "Fetching…" line was ever in the page. Each line says whether the file was still online-only when the page answered: then the text can only have come from Neuron's kept copy.
