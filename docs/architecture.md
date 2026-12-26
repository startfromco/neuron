# Architecture

How Neuron is built. What it does is in [`spec.md`](spec.md); why the big choices were made is in [`adr/`](adr/); the words with a capital letter (Note, Notebook, Tab, View) are defined in [`GLOSSARY.md`](../GLOSSARY.md).

## The shape

Neuron is an Electron app with three processes' worth of code and one folder of shared types:

```
┌────────────────────────── Electron main process (src/main) ──────────────────────────┐
│  main.ts: windows, menus, IPC handlers, one file watcher per open Notebook           │
│  notebook.ts  rename.ts  trash.ts      → the Notebook folder on disk (the only writer) │
│  notebook-index.ts: search.ts links.ts → per-Notebook indexes, rebuilt from the files  │
│  registry.ts  explorer-state.ts        → ~/Library/Application Support/Neuron/         │
│  settings.ts  themes.ts  watch.ts      → .neuron/ and outside changes                  │
│  onboarding.ts  update.ts                                                             │
└───────────────▲─────────────────────────────────────────────────────┬─────────────────┘
                │ ipcRenderer.invoke (request/response)               │ webContents.send (events)
┌───────────────┴──────── preload (src/preload/preload.ts) ───────────▼─────────────────┐
│  contextBridge exposes one typed object, window.neuron (NeuronApi in src/shared)       │
└───────────────▲─────────────────────────────────────────────────────┬─────────────────┘
                │                                                     │
┌───────────────┴──────────── renderer (src/renderer, React 19) ──────▼─────────────────┐
│  App.tsx: Panes, Views, sidebar, Launchbar      commands.ts: every action is a Command │
│  Editor.tsx + livePreview.ts (CodeMirror 6)     DrawingBoard.tsx (Excalidraw, lazy)    │
│  TaskList.tsx + todos.ts (a Todo's Tasks)                                              │
│  navigation.ts (pure reducer)  autosave.ts  outside.ts  palette.ts  formatting.ts …    │
└───────────────────────────────────────────────────────────────────────────────────────┘
                 src/shared: types and pure rules used on both sides
```

Rules that hold the shape together:

- **Only the main process touches files.** The renderer never sees `fs`; it asks through `window.neuron`. Every IPC handler in `main.ts` checks its arguments (a bad one throws `Bad arguments`) and resolves paths against the window's own Notebook, so a page cannot reach outside it.
- **The preload is a thin bridge.** `src/preload/preload.ts` maps each `NeuronApi` method to one IPC channel. All it does besides is what only it can see: where the traffic lights are, and holding back files chosen for a Task while the page saves for the last time, as main deletes the copies of a page that goes. The `NeuronApi` type in `src/shared/notebook.ts` is the contract both sides compile against.
- **Shared code is pure.** `src/shared` holds rules that both sides need and that must agree: what counts as a Note, a Drawing or a Todo (`notebook.ts`), a Todo's file, its check and every change to its Tasks (`todo.ts`), Due dates, Repeats and the words of a chip (`due.ts`), Frontmatter edits (`frontmatter.ts`), Link reading and writing (`links.ts`), the Link resolver that decides what a Link or Embed opens (`resolver.ts`), the Search query grammar (`search-query.ts`), Settings (`settings.ts`), the list of Theme roles (`themeRoles.ts`, where a new role is added first) and Themes (`theme.ts`, and `themeFile.ts` for changing a colour in one's file). No I/O, so they are tested directly.
- **One window, one Notebook.** Each `BrowserWindow` shows one Notebook (or Onboarding). A Notebook is open in at most one window.

## Main process (`src/main`)

| File | Owns |
|---|---|
| `main.ts` | App start, windows, the Switch Notebook menu, every `ipcMain` handler, the per-Notebook watcher, quit and close flow (waits for the page to save, asks once if a save failed, tells the page if the window stays). |
| `notebook.ts` | Reading the Notebook tree, reading and writing Notes, Drawings and Todos, creating Notes and Folders, atomic writes (write a temp file, then `rename` into place), Conflicted copies, Archive moves, and the copies made of files chosen for a Task. |
| `chosen.ts` | The files chosen for a Task, held until the page says a Task took them. When none did, or the page goes first, the copies made of them are deleted, once the page can say no more: a page whose reload is only starting still runs. |
| `rename.ts` | Rename and move of Notes, Drawings, Todos and Folders, and rewriting every Link to them in other Notes in the background. Asks the Notebook index which Links a move changes; main then tells the index what moved. Returns an undo. A batch that fails part-way and cannot put everything back throws `PartlyDone`, and main tells the index what stayed moved. |
| `notebook-index.ts` | The Notebook index: everything main knows about what one Notebook holds. It keeps the listing, the link index, the Search index and the hashes the change detector compares, and nothing else reaches them. IPC handlers and the watcher tell it what happened through events (`save`, `saved`, `seen`, `moved`, `madeFolder`, `changedOutside`, `reconcile`, `settingsChanged`) and ask through queries (`listing`, `held`, `actions`, `search`, `bookmarks`, `tags`, `linked`, `linksTo`, `changedBy`, `resolver`, `hashOf`, `writing`, `under`, `folder`). A reconcile reads each changed Note once, for Search and Links alike; `linked` resolves once the Links are in, and every rename and move waits for it. It needs no Electron: tests drive it against a temp folder and a real SQLite file, with the file reader injected. |
| `links.ts` | The link index, inside the Notebook index: which Note links where, in memory. It reads nothing: each reconcile fills it from the Links stored in the Search database, and saves, moves and outside changes keep it current. Rename needs it; there is no backlinks panel. |
| `search.ts` | The Search index, inside the Notebook index: SQLite FTS5 through Electron's built-in `node:sqlite`. One database per Notebook, disposable, rebuilt from the files when its schema version changes. Beside each Note's text, Tags and Bookmark Property it stores the Note's Links, and a Todo's Scheduled tasks for the Right sidebar, from the same read and guarded by the same modified time, so launch and reconcile read only the Notes whose file changed. An online-only Todo is taken from Neuron's copy (`keep.ts`). Syncs in batches so main keeps the event loop. |
| `trash.ts` | Trash and restore of a Selection as one batch (`trashAll`, `restoreAll`): every item mirrored, then every `trashed` Property, or `trashed` key in a Drawing's or Todo's JSON, written in one pass. Empty Trash, and the launch review that deletes expired items to the macOS Trash. |
| `watch.ts` | Turns raw `fs.watch` events into a batch of real changes: compares contents by hash (Dropbox fires events with no change), detects moves, notices files that are online-only and never reads them. It looks only once none of Neuron's own actions is under way (`actions` on the index), and again when one began while it looked. |
| `keep.ts` | Keeps the whole Notebook on this Mac: downloads every online-only file in the background, and holds a copy of every Note's, Drawing's and Todo's text (SQLite, per Notebook). `note:read`, `drawing:read` and `todo:read` go through it, so an open never waits on cloud sync. |
| `settings.ts`, `themes.ts` | Read, save and watch `.neuron/settings.json` and `.neuron/themes/*.json`; push changes to the window. `themes.ts` writes two things: one colour of a Theme file the folder lists, and a built-in Theme as a sample where the Save dialog says. Saves of one file wait for each other (`in-turn.ts`). |
| `replace-file.ts` | Writes a file beside itself, then renames it into place. Every file Neuron replaces whole goes through it. |
| `registry.ts` | This Mac's list of Registered Notebooks, which were open at quit, and the order they were last shown in, which gives the Right sidebar's three. |
| `listed.ts` | The Right sidebar's rows of Notebooks, from what was last seen of each folder (is it there, its Avatar), so showing the sidebar reads nothing. It looks again at launch, when a window comes to the front and when the registry changes, each Notebook on its own, so a drive that does not answer holds back only its own row. |
| `explorer-state.ts` | Per-Notebook state kept on this Mac: open Tabs, unfolded Folders, split width, window bounds. |
| `onboarding.ts` | Surveying a chosen folder (Note count, online-only files, Special folders) and adding it as a Notebook. |
| `update.ts` | The launch-time check for a newer GitHub Release. Neuron never updates itself. |

### Where state lives

| What | Where | Synced |
|---|---|---|
| Notes, Drawings, Todos, Attachments | the Notebook folder | yes, with the folder |
| Settings and Themes | `<Notebook>/.neuron/` | yes |
| Archive, Trash, Attachments | `.archive/`, `.trash/`, `.attachment/` (names are Settings) | yes |
| Registered Notebooks | `~/Library/Application Support/Neuron/` | no |
| Tabs, unfolded Folders, split width, window bounds | the same, per Notebook | no |
| Search index (SQLite) | the same, per Notebook | no; disposable |
| Copies of every Note's, Drawing's and Todo's text (SQLite) | the same, per Notebook | no; disposable, read again from the files |

## Renderer (`src/renderer`)

- **`App.tsx`** holds the window: the Launchbar, one or two Panes, the two sidebars (their shared rules in `sidebar.ts` and `SidebarPanel.tsx`, the Right one in `RightSidebar.tsx`, its Notebooks and the Avatar in `Notebooks.tsx`, its calendar and Scheduled tasks in `SidebarSchedule.tsx`), the Command palette and every View (Explorer, Bookmarks, Search, Editor, Settings, Archive, Trash, Attachments, Onboarding, Drawing board).
- **`listing.ts`** holds the window's listing as a pure reducer: the Notebook tree, the Archive, Trash and Attachments trees, the Notebook's other files and the Bookmarked paths, and everything derived from them: palette entries, paths, online-only paths, Bookmarks rows and the link context (the Link resolver and the Notebook root). A value comes back as the same object while its inputs are equal: a listing read again returns the same Listing, an unchanged subtree the same Folder, and the resolver is rebuilt only when a path, the Archive or the files changed. So the Editor redraws its Links only when the resolver changed, the Peek reads its Note again only when that Note's modified time changed, and the Explorer keeps its scroll position. `App.tsx` dispatches what it read (`notebook`, `archive`, `trash`, `attachments`, `files`, `bookmarks`) or what Neuron did (`listings`, main's answer to an action; `attached`, its answer to an Attachment added or deleted; `saved`; `bookmarked`) and derives none of it. The palette entries, paths and online-only paths are kept per Folder, so a change derives them again only for the Folders it touched.
- **`navigation.ts`** is the navigation model as a pure reducer, ported from `prototypes/navigation-model.html`: which View each Pane shows, what Esc returns to, how Split behaves. The window renders whatever it returns.
- **The Themes screen** (`ThemesView.tsx`) shows in place of Settings (`settings` in the navigation model says which of the two) and changes the colours of a Theme file, one role a save. `themeEdits.ts` holds the changed ones over the files the window last heard of until main has saved them, so a drag shows at once and is saved once it rests; closing the screen or the window waits for them, and a window that is closing takes no more. A built-in Theme's colours show locked, and main saves it as a sample Theme file where a person chooses (`themes:sample`). Settings and it share their rows, their keys (`fieldKeys.ts`) and how a typed field is saved or follows the file (`typedField.ts`).
- **`commands.ts`** is the Command registry. Each entry has a name, an optional default Shortcut, a `when` condition and a `run`. The window binds Shortcuts with TanStack Hotkeys and the palette lists every Command whose `when` holds. To add an action, add one entry; it gets its Shortcut and palette row for free. Shortcuts can be rebound in Settings (`shortcuts`).
- **The Editor** is CodeMirror 6 with a hand-built live-preview layer (`livePreview.ts`): markdown marks show only on the cursor's line, tables render as grids, Embeds render in place. Decorations that change line heights come from a state field, not a view plugin. `editingKeys.ts` handles list, quote, task and fence keys; `formatting.ts` the Formatting Commands; `links.ts` Link following and `[[` completion; `searchInNote.ts` Search in Note.
- **Saving** (`autosave.ts`) writes one second after typing stops and at once on switching Tab, Esc, blur or quit, and only when the text changed. Each write carries the hash of the contents it expects on disk (`textHash`, `src/shared/hash.ts`), so main can refuse a write that would clobber an outside change without the text crossing twice. A new Drawing has no file until its first real change: `App.tsx` keeps its path in `unwritten`, and the saver's own write makes the file (`createDrawing`), answering with the path it got, so nothing can write to the Drawing before its file is there.
- **Outside changes** (`outside.ts`) decide what an Open note does when its file changes on disk: reload in place when nothing is unsaved, otherwise save the unsaved text as a Conflicted copy beside it.
- **The Drawing board** (`DrawingBoard.tsx`) is the only file that imports Excalidraw, through `React.lazy`, so launch loads none of it. `boardKeys.ts` splits keys between Neuron and Excalidraw, and `boardLook.ts` shows a Drawing's plain white background as the Theme's canvas while its file keeps its own.
- **The Task list** (`TaskList.tsx`) shows a Todo and edits its Tasks; `TaskField.tsx` (a title or the Details edited in place, and the Subtask being added), `rowDrag.ts` (a row dragged by its handle), `DuePicker.tsx`, `TaskMenu.tsx` and `AttachmentChips.tsx` are its parts. `TaskPeek.tsx` holds the read-only Tasks, for the Completed ones, an archived or trashed Todo and the Peek, and `taskRow.ts` the row layout both share. `todos.ts` holds the Open todos: one object each, read by both Panes, with the changes made since it was opened, to undo. Each change is a pure function from `src/shared/todo.ts`, and hands the saver the whole file to write. `todoFiles.ts` is the one way a Todo's file is read to be changed: it never puts an older text over changes still to be saved, and holds up no other save while it reads. Through it the Right sidebar completes a Task and Toggle Bookmark changes a Todo, open or not. With no text at hand, as in an online-only Todo Neuron has no copy of, it changes nothing and the window says so. `scheduledTasks.ts` holds the list the Right sidebar shows, the Notebook index's with each Open todo as it shows laid over it, and whether every Todo has been read, and `scheduled.ts` its order and words. A Bookmark main writes for a Selection goes into it without becoming a step to undo.
- **Controls** are shadcn/ui components in `components/ui`, restyled to [`DESIGN.md`](../DESIGN.md). Colours come from the Theme as CSS variables (`theme.css`, `look.ts`).

## Data flow, by example

**Typing in a Note.** CodeMirror updates its state on the keystroke; nothing else runs. After a second of quiet `autosave.ts` calls `window.neuron.writeNote(path, text, expected)`. Main hands the write to the Notebook index (`save`), which marks the text's hash as Neuron's own before anything touches the file (the change detector asks `writing`, so it never reports the save). The write hashes the file on disk against `expected`, writes a temp file and renames it into place, and returns the modified time; the index then updates the link index from the text it holds, reading nothing back, and main answers. The Search write for that Note (about 4 ms for 100 KB) waits until just after the answer: every call that reads Search writes it first, so nothing ever finds Search behind. Then the window is told Search changed.

**An agent edits a Note.** The recursive `fs.watch` on the Notebook fires. `watch.ts` waits for the events to go quiet (100 ms), reads the changed files (Neuron's own `.neuron` files are left to the Settings and Themes watches), compares hashes with the Notebook index's (`hashOf`, `under`, `folder`, and `writing` for saves still in flight), and produces `{ changed, removed, moved, online, folders }` with the text it read of each changed Note. Main passes both to the index (`changedOutside`), which brings Search, the link index and its listing in line path by path, reading nothing twice and walking only a Folder that appeared, and answers with the listing changes: `{ removed, put }`, paths taken out and items (a whole Folder for one that appeared) put in, and with `updated`: the changed Notes Neuron had before whose text is different now, which the quiet line says. Main sends them in `notebook:changed`, never the whole listing; the renderer applies them to its listing (`applyChanges` in `src/shared/changes.ts`, the `changes` action in `listing.ts`), which keeps every Folder and derived value that did not change, and lets each affected Open note reload or keep a Conflicted copy. A whole read of the listing still out (`wholeReads`) gets the changes heard meanwhile applied to it, so it never puts an older listing back.

**Cloud sync takes a Note's download away.** The file is still listed, with its date and size, but reading it would wait on the network. Nothing in main reads such a file: `watch.ts` reports it as `online`, and the Notebook index keeps what Search and the link index hold of it. `keep.ts` downloads it again in a process of its own (`cat` to nowhere), because a read that waits on the cloud holds one of the four threads Node has for all of main's file work. Opened meanwhile, the Note comes from its kept copy. When the download arrives, `keep.ts` copies it and hands the path to `watch.ts` as a file event, so a version changed on another Mac reaches Search, the Links and the Open note the same way an agent's edit does.

**Launch.** Main opens the windows open at quit. Each window shows the Explorer from the saved tree and Tabs at once, then rescans (`explorer:rescan`): the Notebook index walks the Notebook (`reconcile`) and brings Links and Search in line in the background, one pass at a time; a pass that finds the same files as the last does nothing, and one read before a move walks again. Then `keep.ts` queues every online-only file for download and, once the pass is done, copies the Notes and Drawings changed since the last time. It never waits for a rescan, and never loads Excalidraw.

**A Setting changes.** The window saves through `settings:save`, or a hand edit reaches `settings.ts`'s watch. Main tells the Notebook index (`settingsChanged`), which loaded the Special folder names once and keeps them: any other Setting does nothing there, and the window only applies it. A renamed Special folder makes the index walk again when next asked and drop a pass walked with the old names; the window then rescans and reads the Archive, Trash and Attachments again.

**Rename.** `rename.ts` renames the file, shows the result at once, then rewrites up to every linking Note in the background, asking the Notebook index (`changedBy`) to find them. Each Note it rewrites is marked as Neuron's own (`ownWrites`) before the write, so the change detector never reports it; the action is under way from those marks until they end, and the detector waits for that before it looks at the files the action touched. Main then tells the index what moved (`moved`), which answers with what that changed in the Notebook, the Archive and the Trash (`Listings`), looking only at the moved paths and walking only a moved Folder. Main answers the window with that (`Done`), and sends it to the other windows on the Notebook; the window applies it (the `listings` action) and reads no listing again. Move, archive, trash, restore, Bookmarks and every undo go the same way; a new Note, Folder or Drawing answers with `Made`, and a save with the new modified time.

## Build, packaging and release

- **Build.** Electron Forge with its Vite plugin: `vite.main.config.mts`, `vite.preload.config.mts`, `vite.renderer.config.mts`, wired in `forge.config.mts`. Tailwind CSS 4 through `@tailwindcss/vite`.
- **Hardening.** Electron Fuses in `forge.config.mts`: no `RunAsNode`, no `NODE_OPTIONS`, no inspector flags, ASAR integrity validation, app loaded only from the ASAR. A content security policy in `index.html`; Excalidraw needs only `data:` images added, never `'unsafe-eval'`.
- **Packaging.** `pnpm package` builds `out/Neuron-darwin-arm64/Neuron.app` for Apple silicon. Icon in `packaging/`.
- **Versioning.** A `post-merge` hook in `.githooks` runs `scripts/bump.ts` on `main`, bumping `package.json` by Conventional Commits.
- **Release.** `scripts/release.ts` zips the app, makes a GitHub Release and updates the Homebrew cask in the tap. See [`release.md`](release.md).

## Testing and budgets

- **Unit tests** sit beside the code as `*.test.ts` and run with Vitest (`pnpm test`). Pure modules (`navigation.ts`, `palette.ts`, `formatting.ts`, everything in `src/shared`) are tested directly; main-process modules are tested against temp folders.
- **Performance budgets** (spec section 3) are release gates, not per-commit checks. `bench/` generates a 10,000-Note test Notebook and drives the packaged app to time launch, open, typing, Search, rename, memory and the Drawing board. A check fails when it misses its budget by more than 20%. See [`bench/README.md`](../bench/README.md) and [`release-checks.md`](release-checks.md). What past slow paths taught us, and how to find the next one: [`performance.md`](performance.md).
- **CI** runs CodeQL (`.github/workflows/codeql.yml`).
