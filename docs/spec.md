# Neuron v1 spec

Neuron is a macOS, local-first markdown notes app for people and AI. A Notebook is a plain folder of markdown files. A person works in it through Neuron; an outside agent works in it by reading and writing the same files. There is no AI inside the app.

This document is assembled from the closed tickets of [Map: Neuron v1 spec and stack](https://github.com/startfromco/neuron/issues/1) and [Map: Drawing board](https://github.com/startfromco/neuron/issues/76). It decides nothing new. Each section names the tickets that hold the detail and the reasoning. Words with a capital letter (Note, Notebook, Tab, View) are defined in [`GLOSSARY.md`](../GLOSSARY.md).

Sections 1 to 19 are the **v1 core**; section 26 adds Drawings to it and section 27 adds Todos. Section 20 is the **later tier**. Section 21 lists what is left out of both.

## 1. Principles

Every build decision is judged against these.

- **Instant.** Every action meets a numeric budget on a 10,000-Note Notebook (section 3).
- **Calm and monochrome.** Greys only, unless a person turns Vibrant colours on (section 18). No sidebar but the Left and the Right one, both hidden until asked for, no toolbar, no banners, and only three right-click menus: the Row menu, the Task menu with its Subtask's and Attachment's (section 27), and the Editor's spelling suggestions; no prompts except Empty Trash and quitting with a failed save.
- **Keyboard native.** Every action is a Command in the Command palette. Most have a Shortcut.
- **One centred column.** The Explorer, the Editor and Search share it. One shows at a time. The Explorer's column is as wide as the Editor's, so the two line up in a split. The Drawing board is the one exception: it fills the window (section 26).
- **Plain files.** Everything the user owns is a file in the Notebook folder. Neuron changes only the lines it owns.
- **Config first.** All Settings are JSON inside the Notebook, editable by hand or by an agent, and they sync with the folder.

Fixed limits: macOS only, Apple silicon only. No accounts, no server, no sync engine. Sync is whatever Dropbox does to the folder. iCloud Drive is untested and not supported in v1.

## 2. Stack

From [Confirm the stack](https://github.com/startfromco/neuron/issues/13); reasons in `docs/adr/0001-electron-over-tauri.md` and `docs/adr/0002-codemirror-over-rich-text-editors.md`.

| Area | Choice |
|---|---|
| Desktop shell | Electron 45.x |
| Editor engine | CodeMirror 6, with the live-preview layer built by hand |
| Search index | SQLite FTS5 through Electron's built-in SQLite (`node:sqlite`). Fallback: `better-sqlite3` with the same schema and queries |
| UI | React 19 on Vite |
| Libraries | TanStack Virtual; TanStack Hotkeys (beta, pinned to an exact version) |
| Left out until needed | TanStack Query, Router, Store, DB, Form |
| Tooling | TypeScript 7, Oxlint, Oxfmt (beta), Vitest |
| Packaging | Electron Forge |

## 3. Performance budgets

From [Performance budgets at 10,000 notes](https://github.com/startfromco/neuron/issues/17), amended by [Confirm the stack](https://github.com/startfromco/neuron/issues/13).

| What | Budget |
|---|---|
| Launch, warm start, from process start to an Explorer you can type in, Tab list restored | 800 ms |
| Open a Note up to 100 KB, rendered and ready to type | 50 ms |
| Open a 1 MB Note | 200 ms |
| Open a Note cloud sync has made online-only | 50 ms |
| Keystroke to screen in a 100 KB Note; no dropped frames typing or scrolling | 16 ms |
| Cursor move or keystroke in a Note with 20 Links in view | 16 ms |
| Search in Note in a 100 KB Note: one letter typed to its matches marked | 16 ms |
| Save of the Open note, to main's answer | 50 ms |
| Search and Command palette results per keystroke, across all 10,000 Notes | 50 ms |
| Switch Tab, put away with Esc, switch between Explorer, Bookmarks and Search | 50 ms |
| Unfold a Folder | 16 ms |
| First open of a Notebook: Explorer usable | 2 s |
| First open of a Notebook: Search complete | 10 s |
| Rename: shown at once; up to 100 linking Notes rewritten in the background | 200 ms |
| Move a Selection of 1,000 Notes as one batch, every Link and Search result following, to the Explorer redrawn | 1 s |
| Archive, Trash or Restore a Selection of 1,000 Notes as one batch, every Link and Search result following | 1 s each |
| Change a Setting that does not affect the listing, from the save to main settled; no Note read | 50 ms |
| Show the Right sidebar in the test Notebook with 1,000 Scheduled tasks, from the keydown to its list laid out; no file read | 50 ms |
| Memory with the test Notebook, 10 Open notes and one Drawing showing, as Activity Monitor shows it (a ceiling) | 300 MB |
| First Drawing of a session: keydown to the canvas drawn and ready, Excalidraw's code loaded included | 400 ms |
| Open a Drawing, or switch to its Tab, with Excalidraw already loaded | 100 ms |
| Put away a Drawing with Esc | 50 ms |
| Outside change to one Note: from main noticing it to the Explorer and Search showing it | 100 ms |

How it is measured:

- **Test Notebook**: generated, 10,000 Notes, shaped like the user's own (Folder depth, Link and Tag density), median Note about 1 KB, a few up to 1 MB, plus 100 Drawings: one test Drawing of 1,000 elements (shapes, arrows, text in every font) and one image, the rest small.
- **Online-only Note**: a real cloud sync folder is needed, so `pnpm bench:online <Notebook in Dropbox>` measures it apart from the other checks: a Note's download is taken away as Finder's Remove Download does, then the Note is opened.
- **Drawing budgets** (from [Bench budgets with the Drawing board](https://github.com/startfromco/neuron/issues/89)) are first guesses, confirmed or adjusted at their first run on the reference Mac before they block a release.
- **App size** is recorded on each run and never fails it.
- **Reference Mac**: MacBookPro18,1, Apple M1 Pro, 16 GB, on battery, packaged app.
- **Enforcement**: automated checks that fail when a number is missed by more than 20%, run on the reference Mac before each release. Not on every commit. A true cold start is recorded but does not block a release.

Rules that follow:

- Launch shows the Explorer from a saved list and corrects it in the background. It never waits for a rescan.
- Launch never loads Excalidraw, even with Drawings among the restored Tabs.
- Opening a Note or Drawing never waits on cloud sync: Neuron keeps the Notebook downloaded and a copy of each one's text (section 16).
- Saving, indexing and link tracking never hold up a keystroke.
- A save writes the file once and reads nothing back: the Search index, Link index and hashes take the text the save already holds. The hash of what Neuron writes is known before the write, so the watcher never takes Neuron's own save for an outside change.
- What a Link or Embed opens, and whether it is a Broken link, is looked up by file name in a Link resolver built once from the Notebook's paths. Nothing resolves a Link by scanning every path, so a Notebook's size never reaches the cursor.
- Each Note's Links are stored beside the Search index, keyed by Note and guarded by its modified time. A first open reads each Note once, for its text, Tags, Bookmark Property and Links; later launches and reconciles read only the Notes whose file changed. A stored index of another schema version is rebuilt.
- A rename or move waits until the Link index holds every Note's Links, so one straight after launch rewrites every Link. After a first open, that is once the Notebook has been read.
- Only a renamed Special folder changes which Notes Neuron lists. Any other Setting reads no Note, walks no Folder and sends no listing, and Neuron's own `.neuron` files are never Notebook changes.
- During first-time indexing the app is never blocked: a quiet progress line shows and Search returns what it has so far.
- After load the window is sent only what changed in the listing, never the whole listing. One Note changed outside reads that one file and walks no Folder; a Folder that appears outside is walked alone.
- Neuron's own actions (rename, move, archive, trash, restore, Bookmark, undo, new Note, Folder or Drawing) answer with what they changed in the Notebook, the Archive and the Trash, and the window applies that alone. None walks the Notebook or sends a listing, so none is followed by a rescan; only a moved Folder is walked, alone. A save answers with the Note's new modified time. Other windows on the Notebook are sent the same changes.
- What Neuron writes in a batch (Links rewritten by a rename or move, `trashed` dates, Bookmarks) is marked as its own before the write, as a save is, so the watcher never takes it for an outside change. The watcher looks only once none of Neuron's own actions is under way, and looks again when one began while it looked, so a file an action is moving is never reported either.

## 4. Notebook on disk

From [Notebook registry, settings and avatars](https://github.com/startfromco/neuron/issues/19) and [Notebook layout on disk](https://github.com/startfromco/neuron/issues/15).

Adding a folder as a Notebook creates whichever of these are missing and changes nothing else (`.obsidian` is left alone):

| Path | Holds | Name |
|---|---|---|
| `.neuron/` | `settings.json` and `themes/` | fixed |
| `.attachment/` | Attachments | can be changed in Settings |
| `.archive/` | archived Notes and Drawings, mirroring their Folder path | can be changed in Settings |
| `.trash/` | trashed Notes and Drawings, mirroring their Folder path | can be changed in Settings |

- Every other dot folder (`.git`, `.obsidian`, system folders) is ignored and never indexed, at every depth. The app enforces this; there is no Setting for it.
- A renamed special folder (for example `_attachments_`) is hidden from the Explorer too.
- Changing a folder name in Settings points Neuron at a different folder and creates it if missing. Neuron never moves the old folder's contents.

Kept on each Mac under `~/Library/Application Support/Neuron/`, never synced:

- The list of Registered Notebooks.
- Per Notebook: open Tabs, the selected Note, unfolded Folders, split width, window size and position.
- Per Notebook: one Search index database, which stores each Note's Links too. It is disposable; Neuron rebuilds it from the files.

## 5. Note file format

From [Note file format](https://github.com/startfromco/neuron/issues/14), amended by [Notebook layout on disk](https://github.com/startfromco/neuron/issues/15).

**What is a Note.** Only `.md` files are Notes. `.excalidraw` files are Drawings (section 26) and `.todo` files are Todos (section 27). Everything else is an Attachment or is ignored.

**Title.**

- The Title is the filename without `.md`. Neuron never reads a Title from a first heading or a `title` Property.
- Editing the Title renames the file on Enter or blur.
- `/ : # ^ [ ] |` cannot be typed in a Title. Existing files that contain them still open. A pasted line break becomes a space; a long Title wraps on screen.
- The same Title may exist in different Folders. A clash inside one Folder gets " 2" appended. New Notes are named "Untitled", then "Untitled 2".

**Properties Neuron owns**: `created`, `tags`, `bookmark`, `trashed`. It writes nothing else.

- `created`: written when Neuron creates a Note, as date, time and timezone offset (ISO 8601). Existing date-only values are read as they are and never rewritten. A Note with no `created` shows the file's creation date.
- Modified is not stored; it is the file's date on disk.
- `bookmark: true` marks a Bookmark; the line is removed when the Bookmark is. A `favourite: true` line from before Bookmarks is an unknown Property: kept as written and not read ([ADR 0006](adr/0006-bookmark-property-hard-break.md)).
- `trashed`: written only while a Note is in the Trash (section 14).
- `author` is never written; if present it is kept and shown.

**Frontmatter is added lazily.** Opening a Note or editing its body never adds Frontmatter. It is added only when the user adds a Tag or bookmarks the Note, or when the Note is trashed.

**Unknown Properties** are kept exactly as written. Neuron changes only the lines it owns and never reorders or reformats the block. Unknown Properties are hidden; there is no property editor.

**Tags.**

- The tag row under the Title reads and writes the Frontmatter `tags` list.
- A `#tag` typed in the body stays as body text, is shown as a Tag, and counts as one for Search.
- `work/hiring` is one plain Tag; no hierarchy.
- Reading accepts a block list, an inline list and a single string. Writing keeps the shape the Note already has; a Note with no `tags` gets a block list.

## 6. Links, Embeds and Attachments

From [Links and Obsidian compatibility](https://github.com/startfromco/neuron/issues/16), [Notebook layout on disk](https://github.com/startfromco/neuron/issues/15) and [Tables and note embeds in live preview](https://github.com/startfromco/neuron/issues/24).

**Writing Links.** Neuron writes `[[Title]]`, never standard markdown links, though it reads `[text](note.md)`. It writes `[[Folder/Title|Title]]` only when the Title is shared.

**Resolving.**

- `[[Title]]` opens the Note with that Title anywhere in the Notebook, ignoring case. `[[Folder/Title]]` opens that exact Note.
- When a Title is shared and the Link has no path: the Note in the same Folder as the linking Note wins, then the shortest path.
- `[[Title|shown text]]` shows only the text after the bar. `[[Title#Heading]]` scrolls to the heading. `[[Title#^id]]` opens the Note at the top.
- Links never resolve to a Conflicted copy.

**Rename and move.**

- Renaming or moving a Note or Folder inside Neuron rewrites every Link to it, in all other Notes, with no prompt.
- A rename made outside Neuron is not repaired; those Links become Broken links.
- Neuron tracks which Notes link where, because rename needs it. There is no backlinks panel.

**Broken links** are dashed and muted. Click or Enter creates the Note in the same Folder as the current Note and opens it.

**Links to Drawings** carry the extension, `[[Plan.excalidraw]]`, and open the Drawing board (section 26).

**Web addresses** ([#194](https://github.com/startfromco/neuron/issues/194)).

- A web address shows underlined like a Link and opens in the default browser, or the mail app for `mailto:`. It is not a Link: Rename and Move leave it alone, and it is never a Broken link.
- Three forms are read: `[text](https://...)`, which shows its text; `<https://...>`, whose angle brackets hide off the cursor line and are faint on it; and an address written on its own, `https://example.com/page`. One inside the text of a `[text](address)` belongs to that link.
- Only http, https and mailto addresses open. Any other stays plain text, and so does an address in inline code or a code block.
- An address written on its own starts at `http://`, `https://` or `mailto:` and needs a dot in its host name, so `https://localhost:3000` is one only inside `<...>`. Punctuation that ends the sentence after it (a full stop, a comma, a closing bracket, a closing quote, a semicolon) is not part of it, and an address in square brackets or quotes is one all the same.
- It is followed the way a Link is: a click off the cursor line, Command-click on the cursor line, Enter with the cursor in it, a plain click in Read mode. With the cursor at its end, Enter starts a new line.
- The text on disk is never changed: an address is not rewritten into `[text](address)`.

**Archived and trashed targets.** Links stay untouched in the text. A Link to an archived Note opens it in the Archive, read-only. A Link to a trashed Note shows as a Broken link and works again once the Note is restored.

**Embeds.**

- `![[image.png]]` shows inline; `![[image.png|300]]` sets the width.
- `![[file.pdf]]` shows as a link that opens the PDF in Preview.
- `![[Title]]` on its own line shows the whole Note in place, behind a thin line on the left, with its Title above as a Link. The embedded text is read-only. Clicking the Title opens that Note in a Tab. Clicking anywhere else, or arrowing onto it, shows the `![[Title]]` line for editing.
- Embeds go one level deep: an embedded Note's own Embeds show as plain Links.
- An Embed whose Note does not exist shows a dashed, muted "No Note called ..." line.

**Attachments.**

- An Embed's file is found by filename anywhere in the Notebook. Standard image links with a relative path are read as written. No existing file is moved.
- A pasted image is saved flat into the attachment folder as `Pasted image 20261206143015.png` and written as `![[filename.png]]`. A dropped file keeps its name, with a number added on a clash; one that cannot be an Attachment, such as a Folder or a Note, is named in a notice, and the others still go in. No subfolders per Note.
- The attachment folder is read from Obsidian's setting when present.
- Attachments stay where they are when their Note is archived or trashed. Unused Attachments are not cleaned up.

## 7. Window and navigation

From [Navigation model](https://github.com/startfromco/neuron/issues/9), amended by [Search experience](https://github.com/startfromco/neuron/issues/26).

**Launchbar.** Traffic lights on the left. Centred, the View icons (Explorer, Bookmarks, Search), a divider, and the Action icons (New Note, New Drawing with its "shapes" icon, section 26, and New Todo with its "list-todo" icon, section 27), with the active one lit. On the right the Right sidebar's icon, then the Notebook's Avatar: a mark, not a button, that names the Notebook in its tooltip and to VoiceOver. The icons stay centred in the window; where a shown sidebar would cover them they move over, and close up when they no longer fit.

**Launchbar order** ([#189](https://github.com/startfromco/neuron/issues/189)).

- A person can move each icon among the icons of its own kind; none crosses the divider, and the divider and the Avatar stay put. The default is Explorer, Bookmarks, Search, then New Note, New Drawing, New Todo.
- Dragging an icon starts once the pointer moves a few pixels with the button down; a press that does not move is a click. The other icons take their new places at once as the pointer passes each one's middle, the dragged icon in ink, with no ghost and no motion. Release saves the order shown; Escape puts it back and does not also Put away.
- An icon's Shortcut, Shortcut hint, tooltip and lit bar move with it.
- The Settings View's Launchbar section gives each icon a place select, and Reset Launchbar order puts the default back.
- The Notebook's Settings hold the order as two lists of Command names (`viewIcons`, `actionIcons`). A name Neuron does not know, or a repeat, is skipped; an icon a list leaves out, as one newer than the file is, takes its default place: before the first icon that comes after it by default, else last; a value that is not a list shows the default and is reported. A change to the file from sync or by hand applies at once; during a drag, the drop wins.

**Views.** Each Pane shows one View at a time in one centred column: the Explorer, Bookmarks, the Editor, Search, Settings, the Archive or the Trash. The Drawing board is a View too, but fills the window below the Launchbar instead of a Pane (section 26).

- The Explorer is the base and the default. Bookmarks takes its place when chosen.
- The Editor opens on top of it. Search opens on top of either.
- With a Note showing, New Note is lit, as New Drawing is with a Drawing and New Todo with a Todo; the active Tab shows which.

**Left sidebar.** A panel at the window's left edge. Every opened Note or Drawing becomes a Tab in its vertical Tab list, under the heading "Tabs", which stays while the Tabs scroll; with no Tab open, "Nothing open" stands under it; Attachments, Archive and Trash sit below.

- Hidden, the pointer at the window's left edge floats it over the Panes. It stays while the pointer is over it, and hides 300 ms after the pointer leaves or when a Tab is clicked.
- It never takes focus, and floating it never moves the Panes. It shows even with no Open notes.
- The sidebar icon beside the traffic lights, or the Show / hide Left sidebar Command (Option+Command+Left), shows it until hidden the same way; hiding is at once, even with the pointer over it or the icon. The Notebook's Settings remember it (`pinTabs`, a name from when showing it was pinning the Tab list; off by default).
- Under a rule at its bottom are Attachments, Archive and Trash. Clicking one shows that View in the focused Pane, and the row of the showing View is on the highlight; Esc returns to the Explorer. They have no Shortcuts; the palette has Show Attachments, Show Archive and Show Trash.
- Attachments lists the files in the attachment folder (the Setting, default `.attachment`), Folders unfolding. Opening one opens a PDF in Preview, an image, text, audio or video file in its default app, and shows anything else in Finder. It is view-only. With no attachment folder it says "No Attachments. Paste or drop a file into a Note to add one." and nothing is made on disk.
- An empty or missing Archive or Trash says "Nothing in the Archive" or "The Trash is empty" the same way, centred at the top of the column.
- A sheet box, 240px wide by default: number, the icon of the file's kind, then Title in dim text. The active Tab is in full ink on the highlight. The close control shows on hover only.
- Dragging its right edge sets its width, from 180px to 400px, floating and shown alike; a double-click on the edge resets it to 240px. A floating one stays shown until the drag ends. The Notebook's Settings remember the width (`tabListWidth`), and the Settings View edits it ([#154](https://github.com/startfromco/neuron/issues/154)).
- Shown, the Panes, the Split and the Drawing board start right of it at whatever width it has. In a window too narrow for that, it shows narrower so the Panes keep at least 360px, and grows back as the window widens; the Setting is unchanged. Beside a shown Right sidebar it narrows to 180px, and then the Right one gives way.
- The newest opened Tab is at the top, as Tab 1, and the numbers run down the list. Showing a Tab already in the list does not move it. Tabs close up when one is closed, and a Note reopened after its Tab closed gets a new Tab at the top. Next Tab (⌃Tab) moves down the list, toward older Tabs, and Previous Tab up; both wrap round.
- Past the most Tabs kept open (`maxTabs`, default 20), the bottom Tab, the oldest opened, closes, however recently it was shown ([#153](https://github.com/startfromco/neuron/issues/153)). A Tab showing in either Pane and a new Note not yet written are never closed this way: the next one up closes instead. Lowering the Setting closes from the bottom at once.

**Right sidebar** ([#233](https://github.com/startfromco/neuron/issues/233)). The Left sidebar's mirror at the window's right edge, on the same rules: the same panel, the same pointer edge and 300 ms linger, and a click in it never takes focus. From the top it holds the Notebooks, a calendar and the Notebook's Scheduled tasks (section 27); Settings sits at its bottom under a rule.

- The sidebar icon just before the Avatar, or the Show / hide Right sidebar Command (Option+Command+Right), shows it until hidden the same way. The icon and the Avatar stay on the same pixels whether it is hidden, floating or shown. The Notebook's Settings remember it (`showRightSidebar`, off by default).
- Hidden, the pointer at the window's right edge floats it over the Panes; not while the mouse button is held, as when text is selected toward that edge.
- Shown, it takes its own column: the Panes, the Split and the Drawing board end where it starts.
- Dragging its left edge sets its width, from 240px to 400px, floating and shown alike, and in its column no wider than leaves the Panes 360px; a double-click on the edge resets it to 240px. The Notebook's Settings remember the width (`rightSidebarWidth`), and the Settings View edits it.
- In its column it never shows narrower than its width. In a window too narrow for both sidebars and 360px of Panes, the Left one narrows to 180px first; then the Right one floats, its Setting unchanged, and takes its column again when there is room. While it has no column its Command, when it is not on screen, floats it in, until the pointer has been over it and left or the Command hides it. Floating, it shows narrower only where the window itself has less room than its width, as at a high Zoom.
- Its Notebooks are the one showing, on the highlight, then the two shown last before it, each with its Avatar and name. One whose folder is missing is left out and the next takes its place. Notebooks not seen shown since Neuron began to keep the order come last, in the order they were added. Those that share a name with another Registered Notebook show their folders too. Neuron looks at the folders and their Avatars at launch, when the window comes to the front and when the list of Notebooks changes, never as the sidebar shows; one whose drive does not answer is left out until it does, and holds back no other.
- A click on one does what picking it in Switch Notebook does (section 17); on the one showing it does nothing. "Open Notebook" under them runs that Command. Tab reaches them while the Right sidebar is on screen.
- **Calendar.** The Due picker's calendar: weeks from Monday, always six of them, so it keeps one height. Today is filled, and a dot marks each day of the month with a Scheduled task; the days of the months either side show no dot. A click on a day lists only what is due that day, under its date ("Monday 28 December"), and a click on it again brings the whole list back under "Upcoming". The day and month picked live in the window only: they are forgotten when the sidebar hides, the Notebook changes or the window closes.
- **Scheduled tasks.** Every Scheduled task outside the Archive and the Trash, by day, then by time, those without a time last in their day, then by their Todo's Title and its order. A row shows the Task title, when it is due ("Yesterday", "Today, 16:00", "Mon 28 Dec", with the year when it is another one) and its Todo's Title; in a picked day's list the time only. An Overdue one, by the Task list's rule, has its day in semibold. "Nothing due" stands in for an empty list, once every Todo has been read; until then the list shows what is known so far, with no loading line. An online-only Todo counts as Neuron's copy of it has it, and one Neuron has no copy of yet as not read.
- A click on a row's circle completes the Task as its Task list does, a Repeat included, whether its Todo is open or not. In an Open todo it is one more change to it, to undo there, and what is being typed is kept first; one not open is read, changed and saved. A file that changed meanwhile is never written over (section 16). One whose text is not at hand, as an online-only Todo Neuron has no current copy of, is left as it is, and a notice says the Task could not be completed; no other save waits for it. A Todo that failed the check has its circles faded, and they do nothing.
- A double-click completes one Task: its second click does nothing, whatever is under the pointer by then, here and in the Task list.
- A click anywhere else on a row opens the Todo in the focused Pane with that Task focused.
- The list, the dots and today follow every edit in the window at once, before it is saved, and outside changes, archive and restore, a Due time passing and midnight.
- Only the list scrolls; in a window too short to show a row of it, all above Settings scrolls. Tab goes from the months' arrows to the calendar, where the arrow keys move from day to day, then to each circle and row. VoiceOver hears each day with how many Scheduled tasks it has, and each row with its full date and whether it is Overdue.
- Settings opens Settings in the focused Pane, and its row is on the highlight while Settings shows there. Tab reaches it while the Right sidebar is on screen.

**Tooltips.** Every icon-only button of the window (the Launchbar, the Explorer header, the Toolbar, a code block's copy icon, the two sidebar icons, the reset icons in Settings) names itself in a tooltip, with its Shortcut as bound in the Notebook's Settings when that works right now. The Avatar's says the Notebook's name. A tooltip never takes focus, and any key puts it away and still does what it does: one Esc puts a Note away with a tooltip showing.

**Shortcut hints.** Holding ⌘ alone for 300 ms shows the Shortcut of everything on screen that has one, and letting go hides them. Another key or a mouse press first calls it off, so a Shortcut or a ⌘-click never flashes them; Go to Tab 1 to 9 still works while they show. The hold does not call up a hidden Left sidebar.

- With the Left sidebar on screen, Tabs 1 to 9 show ⌘1 to ⌘9 in place of their number. The Launchbar's icons each show a key cap below them.
- With a Row menu open, the hold shows the Shortcuts of that menu's entries only: the Launchbar icons and the Tabs show no caps. A hold already showing when the menu opens shows its caps at once. Closing the menu calls the hold off until ⌘ is let go and held again.
- A hint shows the Shortcut as bound in the Notebook's Settings, and only when it works right now.
- The crosses on Tabs get none.
- VoiceOver reads each Shortcut from its button at any time, without the hold.

**Esc.**

- Esc peels one layer per press: the Command palette, then Search (back to what was under it), then the Editor. On the Explorer it does nothing.
- Esc from the Editor puts the Note away and returns to the View it was opened from, with that Note's row selected and focused. From the Explorer, its Folders are unfolded as needed. From Bookmarks, the Archive or the Trash, that list shows. From Search, the results show as they were left. The Tab stays. Focus is never lost.
- A Note opened from the Command palette, the Tab list or a Link returns to the Explorer or Bookmarks, whichever the Pane was last on.
- Close is separate: Command+W, or the control on the Tab. Closing the Note that is showing lands where Esc would, minus the Tab.

**Icons.**

- Explorer icon with a Note showing: puts the Note away to the Explorer, with its row selected. On the Explorer: back to the Notebook root.
- Search icon: opens Search, and closes it if it is open.

## 8. Explorer and Bookmarks

From [Explorer layout](https://github.com/startfromco/neuron/issues/10) and [Command palette and keyboard map](https://github.com/startfromco/neuron/issues/20).

- One centred list of the whole Notebook in which Folders unfold in place. Each level of nesting is indented and marked with a Sideline.
- **Header**: three icons above the list run New Note, New Folder, and one that expands or collapses: Collapse all Folders while any Folder in the list is unfolded, else Expand all Folders. Its icon and tooltip name what the next click does. The palette and the Row menu keep both Commands. Collapse all Folders moves a selection inside a Folder to its top-level Folder. Bookmarks and the Places have no header.
- **Row**: Title on the left, one dim detail on the right: modified date for a Note, item count for a Folder. A small chevron on Folders; a small icon on each Note and Drawing (one for each), and on each Attachment by kind: image, PDF, other. No preview text, no Tags.
- **Order**: Folders first, then Notes and Drawings together, both A to Z. No sort control.
- **Drawings** carry the Drawing icon in place of a label (section 26).
- **Keys**: Up and Down move. Right unfolds a Folder, or steps to its first child if already unfolded. Left folds an unfolded Folder, otherwise jumps to the parent Folder. Enter opens a Note and toggles a Folder.
- **Selection**: as in Finder, in the Explorer, Archive, Trash and Attachments Views. A plain click or arrow key selects one row. ⌘-click adds or removes a row, ⇧-click and ⇧ with Up or Down select every visible row from the anchor, ⌘A selects every visible row. Enter and double-click open only the current row, the one last moved to. Move sends the whole Selection to the Folder picked as one batch: a selected Folder covers what is inside it, a failure puts everything back, one line such as "Moved 5 items" reports it, and one Undo or ⌘Z undoes it all, rewritten Links included. Archive, Unarchive, Trash, Restore and Bookmark act on the whole Selection the same way; Trash asks nothing. Bookmark takes the Notes in the Selection, skipping Drawings: it bookmarks all of them if any is not yet a Bookmark, else removes every Bookmark. It is offered only when the Selection holds a Note, a Folder counting by the Notes in it, and the Row menu names it Bookmark or Remove Bookmark by the same rule. Rename and Open in other Pane need a Selection of one. Only the current row is saved.
- **Row menu**: a right-click on a row, or on the space below the rows in the Explorer, opens a menu of the Commands that apply to what was clicked. Each entry shows its Shortcut as rebound only on the ⌘ hold (section 7), in room kept for it so the menu never changes width; VoiceOver reads it at any time. While the menu is open an entry's Shortcut picks that entry, any other Shortcut does nothing, and ⌘Enter never picks the highlighted entry. On a Note or Drawing: Open, Open in other Pane, Rename, Move, Bookmark (Notes only), Archive, Trash, Reveal in Finder. On a Folder: New Note, New Drawing, New Folder (all inside that Folder), Rename, Move, Archive, Trash, Reveal in Finder. On the space below the rows: New Note, New Drawing, New Folder, Expand all Folders, Collapse all Folders. In the Archive and Trash: Open, Unarchive or Restore, Reveal in Finder. In Attachments: Open, Reveal in Finder. In Bookmarks: Open, Open in other Pane, Remove Bookmark, Reveal in Finder. A right-click outside the Selection selects that row; inside a Selection of several it keeps the Selection. Commands that do not apply to the Selection are left out, not greyed. Every entry is a Command in the palette. Arrows, Enter and Esc work it, and focus goes back to the list when it closes.
- **Typing**: letters jump the selection to the next visible row whose Title starts with them. No filtering.
- **Empty Folder**: the dim words "Empty folder" under it when unfolded.
- **Conflicted copies** sit beside their original with a muted "conflicted copy" label.
- **Online-only Notes** are listed like any other; Neuron downloads them in the background (section 16).
- Unfolded Folders are remembered between launches, on each Mac.
- **Bookmarks**: a flat list of bookmarked Notes, A to Z, each with its Folder path in dim text. Same column, same keys, no Folders. A Note whose Bookmark is removed leaves the list at once.

## 9. Editor

From [Editor look and feel](https://github.com/startfromco/neuron/issues/12), [Tables and note embeds in live preview](https://github.com/startfromco/neuron/issues/24), [Formatting Commands](https://github.com/startfromco/neuron/issues/30) and [Toolbar: keep the mode and Bookmark icons, remove the copy icons](https://github.com/startfromco/neuron/issues/138).

**Layout (the Page variant).**

- A 680 px column, 15 px body text at 1.65 line height, in the system font. Width, Font size and Text font are Settings; these are the defaults.
- The Title sits on its own line at 30 px, bold.
- The tag row is directly under it: each Tag as a plain `#tag` word in muted grey, then a faint "+ tag".
- The Toolbar is a column of two icons at the top right, just outside the text column: the mode (a pencil in Edit mode, an open book in Read mode) and Bookmark (a bookmark, filled when the Note is one). Each runs its Command and names it in a tooltip with its Shortcut. It stays put while the Note scrolls, and a Pane narrower than the column pads its sides so the text never runs under it. Copy Markdown and Copy Path have no icon: they are reached by their Shortcuts and the palette, and say "Copied Markdown" or "Copied path" on the quiet line. The mode icon is dimmed on a Note that opens in Read mode only. A new Note has no Toolbar until it is written.
- Headings are sized by level (1.5, 1.22 and 1 times body size), all at the same weight.

**Rendering.**

- Links are underlined in the text colour. A `#tag` in the body is muted grey.
- Tables are hairline rows with a heavier line under the header, no outer box and no stripes.
- Task boxes are grey outlines; a done task is filled, struck through and muted. A click ticks the box in Edit mode and does nothing in Read mode.
- Inline code and code blocks sit on `codeBackground` in the system monospace font. A code block whose fence names a language is highlighted: keywords bold, comments italic and muted, strings and numbers muted, and in a Theme that sets code roles (section 18) each kind of token in its role's colour. The fence names the language by its name, an alias or a file extension: `python` and `py` are the same.
- A code block shows a copy icon at its top right while the pointer is over the block, in Edit mode and Read mode, on an archived or trashed Note and on a block of an embedded Note. Its tooltip names its Command, Copy Code block. A click puts the block's code on the clipboard and says "Copied code" on the quiet line: the code comes without the fences and the language name, and without the indentation or quote marks of a list or quote the block sits in. The icon is drawn over the block and takes no room, so no line moves when it shows, and a click on it does not move the cursor, change the selection or scroll the Note. On a block scrolled part-way out of the Pane it stays at the top of the part that shows. The Peek has no icon: it takes no clicks.
- Quotes are italic and muted with a thin line on the left.
- Highlight (`==text==`) is a grey tint.
- Images fill the column width with a hairline border.
- A Callout shows as a Quote and a Footnote as its plain text. The file is never changed.

**Edit mode and Read mode.**

- In Edit mode, markdown marks show only on the line the cursor is in, in the faint grey. Every other line is rendered.
- A click leaves the cursor on the character clicked. While the mouse button is down the marks stay on the lines that showed them at the press, so nothing moves under the pointer; they follow the cursor on release. A pointer that moves less than 4 px during a press is not dragging. A double-click selects the word and a triple-click the line of its first click, though that click moved the marks.
- Read mode renders the same, never shows marks or a cursor, and hides the "+ tag".
- Command+E switches between them. Notes in the Archive and Trash open in Read mode only.

**Tables.**

- A table shows as a rendered grid. While the cursor is inside it, it shows as its raw pipe text. Leaving it renders the grid again.
- Clicking a cell puts the cursor in that cell's text. Arrow keys walk into the table from the line above or below.
- Neuron never rewrites or lines up pipe text the user did not touch.

**Search in Note.** A small floating field at the top right of the Pane, showing "2 of 9" or "No matches". Enter goes to the next match, Shift+Enter to the previous, Esc closes it. Matches are tinted with `searchMatch`, their words in `text` whatever they sit in (a link, a mark, code), and the current one is ringed.

**Build notes from the prototype.** Decorations that change line heights (tables, Embeds) must come from a CodeMirror state field, not a view plugin. Arrow keys skip rendered blocks by default; walking in must count wrapped screen lines, not file lines.

## 10. Formatting Commands

From [Formatting Commands](https://github.com/startfromco/neuron/issues/30) and [Pasting a web address over selected text makes it a link](https://github.com/startfromco/neuron/issues/195). Shortcuts are in section 12.

| Group | Commands |
|---|---|
| Format | Bold, Italic, Strikethrough, Highlight, Code, Clear formatting |
| Paragraph | Bullet list, Numbered list, Task list, Heading 1 to 6, Body, Quote |
| Insert | Table, Horizontal rule, Code block, Link, External link |
| Editing | Select all, Copy, Cut, Paste, Paste as plain text, Undo, Redo |

- Palette names carry the group first: "Format: Bold", "Paragraph: Heading 2", "Insert: Table". They appear only when a Note is open in Edit mode.
- **Format** Commands are toggles. With a selection they wrap it, and again removes the marks. With no selection they write empty marks with the cursor between.
- **Clear formatting** strips bold, italic, strikethrough, highlight and code marks from the selection. Links and the paragraph type stay.
- **Paragraph** Commands change every line the selection touches, or the cursor's line. The same Command again returns the lines to Body. A new Heading level replaces the old one.
- **Table**: two columns, two rows, cursor in the first header cell.
- **Horizontal rule**: `---` on its own line.
- **Code block**: an empty fenced block with the cursor inside, or the selection wrapped.
- **Link**: `[[]]` with the cursor inside and Note Titles suggested while typing.
- **External link**: `[selection]()` with the cursor in the brackets for the address.
- **Paste** of exactly one web address (http, https or mailto) over selected text makes the selection a link to it, `[selection](address)`, with the cursor after it; one Undo puts the text back. The selection is replaced, not linked, when it spans more than one line, is in inline code or a code block, is itself a web address, or could not be a link's text: a Link, an External link, an image or HTML, half of a pair of marks, a `[` or `]` without its pair, text across table cells, or the marks that start a heading, list item or quote. A `\`, or a `(` or `)` without its pair, in the address is written percent-encoded, so the link stays whole. With nothing selected, or anything else on the clipboard, Paste is as it was; a pasted image is saved as an Attachment (section 6). **Paste as plain text** always replaces the selection.

## 11. Search

From [Search experience](https://github.com/startfromco/neuron/issues/26) and [Search index for instant vault search](https://github.com/startfromco/neuron/issues/4).

**What matches.**

- Every word typed must be in the Note, in any order. The last word matches as a beginning (`proj` finds "project"). Quotes match an exact phrase. Case and accents are ignored.
- No typo tolerance, no word stemming, no mid-word matching.
- Searched: Title, body and Tags. Unknown Properties and Attachment filenames are not.
- Not searched: trashed Notes (never indexed), Notes not yet downloaded for the first time (section 16), and Drawings, which Search never lists.

**Ranking.** Notes with the words in the Title come first, then Notes ranked by how well the body matches. The more recently modified Note wins a tie. No sort switch.

**Filters.** `#work` anywhere in the query limits results to Notes with that Tag; two Tags mean both. `#work` alone lists every Note with that Tag, newest first. No Folder or date filter.

**Archived Notes.** Indexed, but shown only on request: when the Archive has matches, the last row reads "Show 12 matches in Archive". Choosing it adds them below, each marked "Archive".

**Result list.**

- One row per Note. First line: Title, with the Folder path in dim text. Second line: a one-line excerpt around the best match. Matched words carry the `searchMatch` tint. No date, no match count.
- The cursor stays in the field. The first result is selected; Up and Down move the selection; Enter opens it. The list shows the best 50 and loads more on scroll.
- Empty query: the field and one dim hint line (`#tag` to filter, quotes for a phrase).
- No results: one line, "No matches", plus the Archive row if the Archive has any. Search does not offer to create a Note.

**Peek.** Search always shows in a Split (section 15): Search in its Pane, the selected Note in the other.

- Command+Shift+P in one Pane splits the window: Search takes the left Pane, the Peek the right. In a Split, the focused Pane first fills the window, then the same happens.
- The Peek is the Note in Read mode, scrolled to its first match, with every match tinted. It follows the selection. It opens no Tab.
- It scrolls with the mouse and takes nothing else: no cursor, no Links to follow, no stepping between matches. Clicking it leaves the cursor in the field.
- A click selects a row; a double-click or Enter opens it.
- With no query or no results the Peek is blank.
- The Search icon stays lit while Search has focus and goes out when a result opens.
- Esc closes Search and goes back to the Note last opened: one opened from Search, else the one showing before Search, else the Explorer. The Split goes away with Search.

**Opening a result.**

- The Note opens in a Tab in the Peek's Pane, which takes focus, scrolled to its first match, with Search in Note open and filled with the query. Search stays in its Pane; Esc in either Pane closes Search and keeps that Note, with Search in Note closed.
- Opening a result does not close Search. Only Esc inside Search clears the query.

## 12. Command palette and Shortcuts

From [Command palette and keyboard map](https://github.com/startfromco/neuron/issues/20), with the Commands and Shortcuts added by later tickets folded in ([Toolbar: keep the mode and Bookmark icons, remove the copy icons](https://github.com/startfromco/neuron/issues/138) gave the copy Commands theirs).

**Palette.**

- Command+P opens it. It matches Note and Drawing Titles and Commands, fuzzily.
- One list: Notes first with their Folder path in dim text, then Commands with their Shortcut on the right. Every row starts with an icon: the Explorer's for a Note or Drawing, the Command's own for a Command. Typing `>` first shows Commands only.
- With nothing typed, the list shows recently opened Notes.
- The last row is always "Search Notes for '…'", which hands the typed text to Search. If no Note matches, a row offers "Create Note '…'".
- Archived and trashed Notes do not appear.
- A footer names the keys: the arrows, what Enter does to the selected row, Command+Enter on a Note, and Esc.
- The page behind it is blurred, except while Switch theme previews a Theme and when the Mac reduces transparency.
- Esc closes it and returns focus to exactly where it was. Running a Command or opening a Note closes it. Command+P while open closes it.

**Commands with a default Shortcut.**

| Command | Shortcut |
|---|---|
| Command palette | Command+P |
| Search | Command+Shift+P |
| Explorer | Command+Shift+E |
| Bookmarks | Command+Shift+D |
| Settings | Command+, |
| Switch Notebook | Command+O |
| New Note | Command+N |
| New Drawing | Option+Command+N |
| New Todo | Control+Command+N |
| New Folder | Command+Shift+N |
| Expand all Folders | none |
| Collapse all Folders | none |
| Put away | Esc |
| Close | Command+W |
| Go to Tab 1 to 9 | Command+1 to 9 |
| Next / previous Tab | Control+Tab / Control+Shift+Tab |
| Switch Read mode and Edit mode | Command+E |
| Toggle Bookmark | Command+D |
| Rename | Command+Shift+R |
| Archive; Unarchive in the Archive View | Command+Shift+A |
| Trash | Command+Backspace (Explorer only) |
| Undo the last rename, move, archive or trash | Command+Z (Explorer only) |
| Search in Note | Command+F |
| Copy Path (the absolute path of the Note, Drawing or Todo) | Option+Command+C |
| Copy Markdown (the Note's body, without Frontmatter) | Option+Shift+Command+C |
| Reveal in Finder (the selected row's file or Folder) | none |
| Save now | Command+S |
| Split (add or close a Pane) | Command+\ |
| Switch Pane | Command+Shift+\ |
| Show / hide Left sidebar | Option+Command+Left |
| Show / hide Right sidebar | Option+Command+Right |
| Open (the selected row, as Enter does; used by the Row menu) | none |
| Open in other Pane | Command+Enter (Explorer, Search, palette) |
| Complete Task | none (Command+Enter in the Task list, a key of the list, section 27) |
| Set Due date, Add Subtask, Add Attachment (the Task menu) | none |
| Remove Attachment (the Attachment with the focus) | none (Backspace on it, section 27) |
| Delete Task | Shift+Command+Backspace (Task list only) |
| Move Task up / Move Task down | Option+Up / Option+Down (Task list only) |
| Format: Bold | Command+B |
| Format: Italic | Command+I |
| Format: Strikethrough | Command+Shift+X |
| Format: Highlight | Command+Shift+H |
| Format: Code | Command+Shift+C |
| Paragraph: Heading 1 to 6 | Command+Option+1 to 6 |
| Paragraph: Body | Command+Option+0 |
| Paragraph: Numbered list | Command+Shift+7 |
| Paragraph: Bullet list | Command+Shift+8 |
| Paragraph: Task list | Command+Shift+9 |
| Insert: Link | Command+K |
| Editing: Paste as plain text | Command+Shift+V |
| Editing: Select all, Copy, Cut, Paste, Undo, Redo | the standard Mac keys |

**Palette only, no Shortcut.**

- Notes: Move, Restore, Close other Tabs, Copy Code block.
- Views: Show Archive, Show Trash, Empty Trash, the Command that lists every Conflicted copy.
- Formatting: Format: Clear formatting; Paragraph: Quote; Insert: Table, Horizontal rule, Code block, External link.
- Notebook: Open Notebook (once Add Notebook; a Shortcut set under that name still works), Remove Notebook, Open Notebook in new window.
- Look: Switch theme, Toggle vibrant colours, Themes. Toggle vibrant colours is offered only while the Theme has a vibrant colour to show.
- App: Check for updates.

**Rules.**

- Copy Code block copies the code of the block the cursor is in, as that block's copy icon does, and says "Copied code" on the quiet line. The palette offers it only while the cursor is in a code block, in Edit mode or Read mode.
- Command+number shows that Tab in the focused Pane. Command+9 is the ninth Tab, not the last.
- Trash has no Shortcut inside the Editor, because Command+Backspace there deletes to the start of the line.
- Every Command has a fixed name. `.neuron/settings.json` takes a `shortcuts` entry mapping Command names to keys, and v1 honours it when edited by hand.
- Esc, arrows and Enter are fixed. If two Commands land on one key, the override wins and the other loses its key.
- "Put away Note" and "Close Note" were renamed "Put away" and "Close" when Drawings arrived, and "Favourites" and "Favourite / unfavourite" became "Bookmarks" and "Toggle Bookmark", and "Pin / unpin Tab list" became "Show / hide Left sidebar", and "Add Notebook" became "Open Notebook"; a `shortcuts` entry under an old name still applies. An entry under the name now wins over one under the old name, unless it is one the Shortcut rules ignore. Changing or clearing that Shortcut in Settings drops the old-name entry; nothing else rewrites it.
- On the Drawing board, which keys are Neuron's and which Excalidraw's, and which Commands apply, are in section 26.

## 13. Everyday flows

From [Everyday flows](https://github.com/startfromco/neuron/issues/27). One Note or Folder at a time.

**New Note.**

- The Launchbar icon, Command+N and the palette make it at the Notebook root, whatever is selected or showing: quick capture, filed later with Move.
- The New Note icon above the Explorer's list makes it in the selected Folder, or beside the selected Note, and its tooltip then says "New Note in" and the Folder's name, without the Shortcut.
- It opens at once in the Editor with "Untitled" selected. Typing replaces it and Enter moves to the body. The body starts empty.
- The file is written only once a Title or any body text is typed. A new Note left without typing vanishes.

**New Drawing.** At the Notebook root as well, blank on the Drawing board at once, with no save panel; its file comes with the first real change (section 26).

**New Note, New Drawing and New Todo from the Row menu.** A row appears first in the selected Folder, or the selected Note's, in the Explorer, its name filled in as New Note would name it ("Untitled", "Untitled 2") and selected, so typing replaces it. Enter creates the Note, Drawing or Todo with that name and opens it in the Editor, on the Drawing board or in the Task list; Esc or leaving the row cancels and nothing is created before Enter. A name that can't be used (a Drawing's or Todo's that is taken, a character New Note refuses) keeps the row, with the name, and says why. Named by hand, the Note, Drawing or Todo is written at once.

**New Folder.** A row appears in the same place with its name ready to type. Enter creates it; Esc cancels and nothing is created.

**Rename.** In the Explorer the selected row's Title becomes editable in place; Enter confirms, Esc cancels, and clicks in it act on its text alone: a double-click selects a word and opens nothing. In the Editor the cursor goes to the Title with all of it selected. Folders rename the same way.

**Move.** A Folder picker that looks like the Command palette: type to narrow, Enter moves. "Notebook root" is always the first row; "Create Folder '…'" appears when nothing matches. It moves a Folder as well as a Note.

**Drag to move.** In the Explorer, selected rows can be dragged; dragging one of several selected rows carries the whole Selection, and a row outside it is selected first. A drop on a Folder moves into it, on a Note or Drawing into that row's Folder, and on the empty space below the rows to the Notebook root. The Folder that would take the drop is highlighted; a folded Folder unfolds after the pointer rests on it for about 600 ms and stays unfolded. A Folder cannot be dropped into itself or anything under it, and a drop onto the Folder an item is already in does nothing. Esc cancels. With two Panes, a drag from one Pane's Explorer can drop on the other's. A drop is a Move: Links are rewritten, and the quiet line and Command+Z behave the same. Only the Explorer starts or takes drags, not the Archive, Trash, Attachments or Bookmarks; rows are never reordered, and files dropped in from Finder and rows dragged into the Editor are not handled.

**Bookmark.** Command+D toggles. Explorer rows show no mark.

**Feedback and undo.**

- After a rename, move, archive or trash, a quiet line at the bottom of the column says what happened for five seconds, for example "Trashed Plan · Undo".
- Command+Z in the Explorer undoes the last such action, one step only.
- If an action fails (file not downloaded, or locked by another app), nothing changes and the quiet line says why.

**Selection and Tabs.**

- After an archive or trash, the next row is selected, or the previous one if it was last.
- After a rename or move, the same Note stays selected at its new place, with its Folders unfolded.
- An Open note that is renamed or moved keeps its Tab with the new Title. One that is archived or trashed loses its Tab, and the Pane lands on the Explorer with the next row selected.

## 14. Archive and Trash

From [Notebook layout on disk](https://github.com/startfromco/neuron/issues/15) and [Everyday flows](https://github.com/startfromco/neuron/issues/27).

**Archive.**

- A straight mirror: `Projects/Plan.md` archives to `.archive/Projects/Plan.md`. Unarchiving moves it back and recreates `Projects` if it has gone.
- If a Note with that name is already at the destination, the incoming one gets a number added (`Plan 2.md`). Nothing is overwritten.

**Trash.**

- The same mirror into `.trash/`.
- Trashing writes a `trashed:` Property into the Note's Frontmatter, so the retention clock survives sync. Restoring removes it.
- At launch Neuron reviews the Trash and deletes Notes trashed longer ago than the Setting `trashRetentionDays` (default 30; 0 means never).
- Deleted Notes go to the macOS Trash, as one last way back.
- Empty Trash asks once before it runs. A single Note cannot be deleted from the Trash.

**Drawings** are archived and trashed the same way; their `trashed` date lives in the Drawing's own JSON (section 26).

**Whole Folders.** A Folder can be archived, trashed and restored as one unit, non-markdown files included. A Folder left empty because its last Note was archived stays in place.

**No confirmation.** A Note or a whole Folder leaves at once. Only Empty Trash asks.

**The Archive and Trash Views.**

- Two more Views in the centred column, reached from the Command palette, with the Explorer's list layout and no icon in the Launchbar.
- Notes there open in Read mode only.
- The selected row shows a quiet "Unarchive" or "Restore" label on the right. After the action the row leaves, the next is selected, and the quiet line says where it went ("Restored to Projects").
- Archived and trashed Notes do not appear in the Explorer, Bookmarks, the tag lists or the Command palette's Note results.

## 15. Split view

From [Split view](https://github.com/startfromco/neuron/issues/11).

- A split is two Panes side by side, at most. Each Pane runs the whole navigation model by itself: its own Explorer, Editor and Search.
- **Opening**: Split adds a second Pane, which starts on the Explorer and takes focus.
- **Closing**: Split closes the focused Pane; the other fills the window. Going to Search or Bookmarks also ends the split: the focused Pane fills the window and shows that View, and the other Pane's Note stays in the Tab list.
- **Focus**: keys act on the focused Pane only. Esc puts away the focused Pane's Note to the View it was opened from in that Pane. A short bar, centred at the top of the focused Pane, marks it; neither Pane is dimmed, and neither has a border or header. Switch Pane or a click moves focus.
- **Tab list**: one list for the window. Both visible Notes are in full ink, the focused one in bold.
- **Widths**: drag the line between Panes. Each keeps at least a quarter of the window. Double-click resets to half. The width is remembered per Notebook, on each Mac.
- **Same Note twice**: allowed, as two views of one Tab. Edits appear in both.

## 16. Saving, outside changes and conflicts

From [External changes, autosave and sync conflicts](https://github.com/startfromco/neuron/issues/18) and [Test a notebook folder on iCloud Drive and Dropbox across two devices](https://github.com/startfromco/neuron/issues/23).

**Autosave.**

- Neuron saves one second after typing stops, and at once on switching Tab, pressing Esc, leaving the window or quitting. Command+S saves immediately and shows nothing.
- No save step and no unsaved marker. No recovery file.
- Neuron writes only when the text has really changed. Opening or reading a Note never alters its file or date.
- Each save replaces the file in one step, so sync or an agent never sees a half-written Note.

**Detecting a change.**

- A Note counts as changed when its contents differ, not because a file event fired. Dropbox fires several events per file with no change, and delivers incoming changes as `rename` events with a swapped-in file.
- Notes that sync or an agent adds, changes or removes show in the Explorer and Search within about a second, with no refresh action. Settings and Theme files are re-read the same way.

**An Open note changes on disk.**

- No unsaved typing: the Note reloads in place, silently, keeping cursor and scroll position as near as possible.
- Unsaved typing: the version on disk keeps the Note's name. The unsaved text is saved beside it as `Note (conflicted copy 2026-12-06).md`, with a quiet one-line notice. Nothing is merged and nothing is lost.

**Conflicted copies.**

- A Conflicted copy, whether made by Dropbox or by Neuron, is an ordinary Note beside its original with a muted "conflicted copy" label. Dropbox's form is `<name> (<account>'s conflicted copy <date>).<ext>`.
- No merge tool: read both, keep what you want, trash the other. A Command lists every Conflicted copy in the Notebook.

**An Open note is renamed, moved or deleted outside Neuron.**

- The Tab follows a rename or move when Neuron can tell it is the same Note, and closes when the Note is deleted.
- If there was unsaved typing when it was deleted, the Tab stays and the next save puts the file back.

**Notes that are not downloaded.** Opening a Note never waits on the cloud and never shows a loading line.

- Neuron keeps the whole Notebook on this Mac. Once a Notebook is added, and at every launch, every online-only file in it is downloaded in the background: Notes and Drawings first, the latest changed first, then Attachments. Cloud sync takes downloads away again when it likes; Neuron fetches each one back as soon as it sees it gone. Dropbox marks an online-only file with the macOS `dataless` flag, which can be read without triggering a download.
- Neuron keeps its own copy of every Note's and Drawing's text on this Mac, beside the Search index and never synced. A Note or Drawing that is online-only when opened shows from that copy at once, while its download is fetched again. It stays in Search, and its Links stay tracked, as last read.
- If what arrives differs from the copy, it is a change made elsewhere: the Open note follows by the rule above.
- A Note or Drawing changed outside Neuron says so on the quiet line: "Changed elsewhere: “Plan” is up to date.", or how many when several. One that is new says nothing.
- The one open that waits is a Note whose text Neuron has never had: new from another Mac, or opened in the first minute after its Notebook was added. Its download goes ahead of every other, and its Pane shows the Title over an empty page until it arrives, through any try that fails: only a Note that is gone ends the wait. Still no loading line.
- While ten or more files are being downloaded, the quiet line counts them: "Downloading your Notebook: 312 of 756". A few files fetched again say nothing.
- A download that fails (offline) is tried again every minute. One that takes too long is given up as stuck and tried again: after two minutes, and a second more for every 64 KB of the file, so a large Attachment on a slow link is not cut off. A file fetched three times in ten minutes is left online-only until it is opened: a Mac short of room takes downloads away as fast as they arrive.
- The downloads run outside Neuron's own file reading, so a Notebook still arriving never slows opening a Note that is here.
- Saving a Note or Drawing opened from its copy does not wait either. While the file is online-only with the date and size it had when the copy was taken, the copy is what it holds, and the save compares with that. If they differ, another Mac changed it: the save waits for the download and follows the rule above, and fails, keeping the text, when the download cannot be had.

**Drawings** follow this section too, with the differences in section 26.

**A save that fails.** The text stays in the Tab with a quiet notice until a retry succeeds. Neuron retries on the next edit and never discards the text. Quitting, closing the window or switching Notebook in that state asks once, as it does for a Setting or a Theme colour that could not be saved then; Cancel keeps what was not saved in the window.

## 17. Notebooks, Onboarding and Settings

From [Notebook registry, settings and avatars](https://github.com/startfromco/neuron/issues/19).

**Onboarding.** Adding a Notebook is one overlay of two steps, the same on first run and after, with the steps shown as a numbered stepper at its top. On first run it opens by itself. Nothing is written until Add Notebook; Esc or Cancel leaves the folder untouched.

1. **Notebook.** A short welcome (one sentence and three highlights, never more), then choose a folder: one with Notes, or an empty one to start a new Notebook. Once chosen, Neuron shows how many Notes it found, and says it will download them when some are online-only. When another Registered Notebook exists, its Settings can be copied: that fills the folders and the next step, which stay editable, and brings every other Setting with it, its Theme file too. Copied Settings win over Settings the folder already has. A Registered folder just opens. Below the result, a closed "Customize folders" section names the three Special folders, for Attachments, the Archive and the Trash. They default to `.attachment`, `.archive` and `.trash`, or to what the folder's own Settings say. Each is one folder name at the Notebook root, and the three differ. Under each name Neuron says whether the folder exists already, and how many Notes it holds, or will be added. It opens by itself when a name has a problem.
2. **Theme.** Carbon, Pencil, Sapphire, Neon or Paper, with Carbon chosen to begin with; a folder (or a Notebook copied from) whose Theme is a Theme file offers that too, already chosen. The window shows the choice at once, in its vibrant colours where the folder's or the copied Settings have them on, and goes back if Onboarding is cancelled.

Then the Explorer opens. No tour, no sample Notes. The Avatar is left to Settings.

**Removing.** Removing a Notebook takes it off this Mac's list and forgets its remembered state. The folder and its files are untouched.

**Switching and windows.**

- One Notebook per window. Switch Notebook replaces the Notebook in the current window; a separate Command opens it in a new window.
- A Notebook is open in at most one window, so picking an open one brings its window forward.
- This Mac keeps the order Notebooks were last shown in, over restarts, for the Right sidebar's three (section 7). Switch Notebook lists every Registered Notebook, in the order they were added.
- Launch reopens the windows open at quit.
- A Notebook whose folder is missing stays listed, marked missing. Picking it offers locate or remove. Locating keeps its remembered state.

**Name and Avatar.**

- The Notebook's name is its folder's name. Notebooks with the same name show their paths in the menu.
- The Avatar defaults to the first letter of the name in a monochrome circle, and can be changed to one or two characters or an emoji. No image avatars.

**Settings.**

- Every Setting is per Notebook. There are no app-wide Settings. A new Notebook starts from Neuron's defaults.
- The Settings: `theme`, `vibrantColours`, the Interface font, Text font and Monospace font, Font size, quick font size adjustment, Zoom, editor width, Avatar, whether each sidebar is shown and its width, the attachment, archive and trash folder names, `trashRetentionDays`, `shortcuts`, and a `version` number reserved for later changes to the file's shape. Key names not written here in code form are left to the build.
- `vibrantColours`, off by default, shows the Theme's vibrant colours over its own (section 18). Its checkbox is right under Theme. It is off limits while the Theme has none to show, and says so; the Setting keeps its value for the next Theme.
- The three fonts are picked from the fonts installed on the Mac, or typed. Unset, the Interface font and the Monospace font are the Mac's own, and the Text font follows the Interface font. A font the Mac does not have stays in the file; Neuron shows the default in its place and marks the row "not installed".
- Font size is 10 to 30 px on its slider (the file takes 8 to 48). Quick font size adjustment, off by default, lets Ctrl+scroll and pinch over a Note change it.
- Zoom draws the whole window larger or smaller, 50% to 200% in steps of 10: Zoom in (Command+=), Zoom out (Command+-) and Reset zoom (Command+0). On the Drawing board those keys stay Excalidraw's.
- `.neuron/settings.json` is the source of truth, meant to be edited by hand or by an agent. Neuron applies a change when the file is saved. Unknown keys are kept.
- If the file is not valid JSON, Neuron runs on defaults, says so quietly and never overwrites it.
- When two Macs change Settings at once, the last save wins. Conflicted copies in `.neuron` are ignored; Settings are never merged.
- A typed value is saved on Enter or on leaving the field, and also when a Shortcut leaves Settings, the window closes, the Notebook is switched or Neuron quits; Esc puts the field back. A change to the file by another app shows at once, but never in a field being typed in.
- Settings is a View in the centred column; Esc returns to where you were. It also shows the quiet "update available" line (section 19).

## 18. Themes

From [Theming model](https://github.com/startfromco/neuron/issues/21), [Editor look and feel](https://github.com/startfromco/neuron/issues/12) and [Built-in Themes](https://github.com/startfromco/neuron/issues/182).

**A Theme is colours only**: thirteen named roles, and eight optional ones: `fieldBorder` for the edges of fields, `chipBackground` for chips, and six code roles for the code in a code block. It can also have vibrant colours, which show over some of those when a person asks for them. Font, text size and editor width stay separate Settings.

**Names.** A role has two. Its key, such as `textFaint`, is what a Theme file has. Its name on screen, such as Faint text, is what the Themes screen and Settings say: they never show a key, except to quote a name in the file that is no role. The tables below give both.

**Five built-in Themes.** Carbon is the default; a Notebook that has not chosen a Theme shows it. Each has one colour list, so it shows the same whatever the Mac shows. The `theme` Setting holds `carbon`, `pencil`, `sapphire`, `neon`, `paper`, or the name of a Theme file. A window is its Notebook's canvas colour from its first frame, before the page has read the Settings: a Notebook in Paper never opens dark.

| Role | On screen | Used for | Carbon (dark) | Pencil (dark) | Sapphire (dark) | Neon (dark) | Paper (light) |
|---|---|---|---|---|---|---|---|
| `canvas` | Window background | the window and Launchbar: one flat colour, no translucency | `#000000` | `#1b1b1a` | `#1e1f35` | `#111927` | `#fafaf8` |
| `surface` | Panel background | the Command palette and menus | `#111111` | `#232322` | `#2a2b40` | `#1a2332` | `#ffffff` |
| `text` | Text | body text | `#f5f5f5` | `#e4e4df` | `#f8f8f2` | `#d7e4ff` | `#1c1c1a` |
| `textMuted` | Secondary text | dates, counts, Tags | `#a1a1a1` | `#b4b4ae` | `#b9bbc9` | `#a4b1cd` | `#52524c` |
| `textFaint` | Faint text | placeholders, markdown marks, quiet labels and the edges of fields; never body text | `#8a8a8a` | `#989892` | `#a3a5b6` | `#8e9bb8` | `#666660` |
| `border` | Dividers | Sidelines and dividers | `#242424` | `#30302e` | `#bfa1f3` | `#9fef00` | `#e2e2de` |
| `noteBorder` | Lines in Notes | the lines in a Note: rules, table lines, image edges and the side line of an embed; a Theme file that leaves it out uses its own `border` | `#242424` | `#30302e` | `#3d3a5c` | `#9fef00` | `#e2e2de` |
| `selection` | Selection | selected rows and selected text | `#1e1e1e` | `#2f2f2d` | `#373947` | `#1f3818` | `#e6e6e1` |
| `focus` | Focus ring | the keyboard focus ring | `#f5f5f5` | `#e4e4df` | `#f8f8f2` | `#ffffff` | `#1c1c1a` |
| `accent` | Links and accents | Links, the bars over the current View and the focused Pane, filled buttons and the caret; the same as `text` in every built-in Theme but Neon | `#f5f5f5` | `#e4e4df` | `#f8f8f2` | `#9fef00` | `#1c1c1a` |
| `codeBackground` | Code background | code blocks and inline code | `#0f0f0f` | `#252524` | `#21222c` | `#1a2332` | `#f0f0ec` |
| `searchMatch` | Search matches | highlighted matches | `#333333` | `#454541` | `#44475a` | `#2f4a00` | `#d9d9d2` |
| `error` | Error messages | error messages | `#d4d4d4` | `#c9c9c4` | `#dcdde6` | `#c5d1eb` | `#3a3a37` |

**Field edges.** `fieldBorder` is optional and draws the edges of fields, bordered buttons and checkboxes, a done checkbox's fill, the slider, the quote bar and the line under a table's headings. A Theme that leaves it out shows them in `textFaint`, and checkboxes and the slider in `textMuted`. Of the built-in Themes only Neon sets it, to `#9fef00`, but for their vibrant colours.

**Chips.** `chipBackground` is optional and fills the chips of Due dates and Attachments. A Theme that leaves it out shows them in `selection`, and in `searchMatch` on a Task being dragged, whose row is `selection`; one that sets it shows them in it always. No built-in Theme sets it, but for its vibrant colours.

**Code roles.** Six more roles colour the code in a code block whose fence names a language. Each is optional, role by role: a Theme that leaves one out shows that kind of token in greys, as below, and nothing fills it in from another Theme. Of the built-in Themes only Neon sets them, but for their vibrant colours.

| Role | On screen | Colours | Left out | Neon |
|---|---|---|---|---|
| `codeKeyword` | Keywords in code | keywords and HTML tag names | `text`; keywords bold | `#ff8484` |
| `codeString` | Strings in code | strings and regular expressions | `textMuted` | `#c5f467` |
| `codeNumber` | Numbers in code | numbers, booleans, constants and attribute names | `textMuted` for numbers and booleans, `text` for the rest | `#5cb2ff` |
| `codeFunction` | Functions in code | function names | `text` | `#ffcc5c` |
| `codeType` | Types in code | type and class names | `text` | `#cf8dfb` |
| `codeComment` | Comments in code | comments | `textMuted`; italic | `#8e9bb8` |

Keywords are bold and comments italic in every Theme, whether or not their roles are set, so code never relies on colour alone. Variables and punctuation are `text`. Inline code has no language and stays `text`, and so does HTML written in a Note's own text.

Carbon is the black and grey ramp of T3 Code's dark theme, flattened to opaque colours and with its blue, red and amber replaced by greys. Sapphire is the indigo ground and off-white text of a Dracula theme as T3 Code shows it, with a bright lavender `border` around the page and a quiet indigo one inside a Note, with its purple, blue and red replaced by greys of the same cast, and its muted greys lightened to meet 4.5 to 1. Neon is after the Hack The Box theme for VS Code by silofy (MIT licence): its deepest navy as the page, with its side bar's navy for what is lifted off it (panels, fields and code); its lime green on every line and edge, on links, on the current View's bar, on filled buttons and on the caret, where the source has it on links, active borders, buttons and the cursor; and its syntax colours in code. Its `text` is the source's comment colour made opaque, so that three tiers of text meet 4.5 to 1. `selection` and `searchMatch` are its lime darkened until text on them meets 4.5 to 1. `focus` is white, since a lime ring would not show among lime edges. `error` is a grey in place of the source's red. Types take the source's purple, which the source gives to control keywords, and comments take `textFaint`, since the source's comments are near 2.8 to 1. The source's mint punctuation is left out.

**Monochrome.** No built-in Theme uses hue to carry meaning, and none but Neon shows a colour until Vibrant colours is turned on. What follows is each Theme with it off. Carbon, Pencil and Paper are greys with no colour; Sapphire's ground and greys share one indigo cast, and `accent` and `focus` are its `text`. Neon is the one built-in Theme with an accent colour and with coloured code, and it never relies on either: its lime edges are where every Theme has an edge, its links are lime and underlined, its keywords coloured and bold, its comments italic, its errors a grey. Outside Neon, links are underlined, not coloured, and code blocks use weight, italics and shades of grey. Destructive Commands use plain words, no red, in every Theme. Every text role in a built-in Theme meets 4.5 to 1 contrast against each background it sits on: `canvas`, `surface`, `codeBackground`, `selection`, and for `text` and `textMuted` also `searchMatch`; Neon's code roles meet it on `codeBackground` and `selection`. With the Mac's Increase Contrast on, each grey moves one step toward `text`: `textMuted` shows as `text`, `textFaint` as `textMuted`, and `border` and `noteBorder` as `textFaint`, unless they already stand out more than it against `canvas`, as Sapphire's `border` and Neon's lines do; `fieldBorder` and the code roles do not move.

**Vibrant colours.** A Theme can have a second, short list of brighter colours, laid over its own while the `vibrantColours` Setting is on. It is off by default, and off, every Theme looks as if it had none.

| Role | On screen | Carbon | Pencil | Sapphire | Neon | Paper |
|---|---|---|---|---|---|---|
| `selection` | Selection | `#331742` | `#4a251c` | `#3b3163` | `#2e2560` | `#ece0f5` |
| `focus` | Focus ring | `#bb3381` | `#6fa9d6` | `#ffc46b` | `#ff5fb0` | `#7b3fb5` |
| `accent` | Links and accents | `#eeaa11` | `#f2937a` | `#ff8fcb` | not set | `#2457b8` |
| `searchMatch` | Search matches | `#631c45` | `#55431a` | `#653569` | `#701d59` | `#f7d263` |
| `fieldBorder` | Field edges | `#4fb3b3` | `#8db580` | `#5cc8e8` | `#22d3ee` | `#1f7f7c` |
| `chipBackground` | Chips | `#1e1e1e` | `#2f2f2d` | `#373947` | `#1f3818` | `#e6e6e1` |
| `codeKeyword` | Keywords in code | `#e77db6` | `#f2937a` | `#ff8fcb` | not set | `#b0246e` |
| `codeString` | Strings in code | `#4fb3b3` | `#9cc48e` | `#8fe3b0` | not set | `#17696a` |
| `codeNumber` | Numbers in code | `#eeaa11` | `#e3b95b` | `#ffc46b` | not set | `#9a4a00` |
| `codeFunction` | Functions in code | `#e7e4de` | `#86b9e0` | `#7dd3f0` | not set | `#2457b8` |
| `codeType` | Types in code | `#c39be0` | `#cba3d6` | `#cdb2f7` | not set | `#7038a8` |
| `codeComment` | Comments in code | not set | not set | not set | not set | not set |

- They are decoration and carry no meaning. A person turns them on, and nothing on screen is said by one alone: a Link is still underlined, a keyword bold, a comment italic, an Overdue chip semibold, an error a grey.
- Only these twelve roles can be vibrant. Backgrounds, text, lines and errors are the Theme's own, so the page keeps its ground and its greys. No icon in a list and no Tag takes a colour.
- A role the list leaves out keeps the Theme's own colour, and nothing fills it in from another Theme: Neon keeps its lime `accent` and its code colours. A list that sets `selection` but not `chipBackground` leaves chips as they were, not in the vibrant selection.
- Chips keep the Theme's own Selection colour in every built-in Theme: each sets `chipBackground` to its own `selection`.
- Each built-in Theme meets the same contrast with them as without, with Increase Contrast on too, which moves no vibrant colour.
- In each built-in Theme a Search match stands out from the Selection at least as much with them as without: on the selected result of Search a match is painted on the Selection, and is never told from it by hue alone.

**No Appearance Setting.** Light or dark is the Theme's own. A Theme file with both lists follows the Mac; nothing else does.

**Theme files.**

- A Theme file at `.neuron/themes/<name>.json` travels with the Notebook. A person or an agent puts it there. Neuron makes one only when a person asks: a sample saved from the Themes screen, or the Theme file that comes with Settings copied from another Notebook (section 17). It never renames or deletes one. Sharing a Theme is sending its file. The `theme` Setting names the file.
- File shape: a name, a `version` number, plus a `light` colour list, a `dark` colour list, or both. Missing light roles fall back to Paper, missing dark roles to Carbon; a missing optional role falls back to nothing and shows in greys. The optional roles did not change the `version`: it stays 1, and a Neuron from before them ignores them. A Theme with only one list stays in it; one with both follows the Mac.
- Vibrant colours are an optional `vibrant` object beside those lists, with a `light` list, a `dark` list or both, each laid over the list of the same name: `{ "name": "Mine", "version": 1, "dark": { "canvas": "#101010" }, "vibrant": { "dark": { "accent": "#eeaa11" } } }`. A list there for a scheme the Theme has no list of its own for is ignored, so it never makes the Theme follow the Mac. The `version` stays 1: a Neuron from before `vibrant` ignores it, and keeps it when it saves another colour.
- The built-in Themes are built as files of the same shape.
- A Theme file named `carbon`, `pencil`, `sapphire`, `neon` or `paper`, in any case, is ignored: the built-in Theme of that name wins. One named `default` is not offered either, since that name once meant the stock Theme.
- If the file is broken or missing, Neuron shows Carbon and says so quietly.
- Settings says what is wrong in the file, colour by colour, and Neuron still shows the rest of it. These are named: a `light` or `dark` that is not a list of colours where the other one is, a colour that is not plain hex, a name that is no role (quoted as the file has it, with the role it was likely meant to be), and a colour too faint for a background it sits on, with its contrast there.
- Text needs 4.5 to 1, a code role included, which sits on `codeBackground` and on `selection`. `accent` is text on `canvas`, where it is a Link, and on `selection`. `focus` and a `fieldBorder` the file sets need 3 to 1 on `canvas` and `surface`. `textMuted` and `error` need 4.5 to 1 on a `chipBackground` the file sets.
- A vibrant colour is checked in the same way, as it shows over the Theme's own, and what is said of it says it is vibrant: "Links and accents (vibrant): …". A vibrant background is named itself when the Theme's text is too faint on it. So is a vibrant `selection` that shows through a see-through Search match or chip painted on it and makes the text there fainter than it was: "Selection (vibrant): 3.8 to 1 under Secondary text on Search matches. It needs 4.5 to 1." Also named are a role that cannot be vibrant, a list for a scheme the Theme does not have, and anything in `vibrant` that is not a `light` or `dark` list.
- A file whose `version` is newer than Neuron knows is shown as far as Neuron can read it, and Settings says so. Neuron never writes to it.
- No custom CSS and no palettes generated from seed colours, ever.

**Themes screen.** The Command Themes shows it in the Pane, as Settings shows; Esc returns to where you were. It shows the colours of the Theme, and changes those of a Theme file that is there: a built-in Theme's are locked.

- It lists the Themes, as Settings does, to choose which shows, and has the Vibrant colours checkbox under them.
- Below, a row for each role: its name on screen, what else it colours where that adds something, a colour picker and its hex. The thirteen roles come first, then the optional ones; one the Theme leaves out says "Not set". The window shows a colour while it is dragged, and the file is saved once, when the colour rests for a quarter of a second; closing the screen or the window, switching Notebook and quitting save it first, and a hex value still being typed with it. A save that fails is said on the quiet line, and the window shows the file again; one that fails on closing the window, switching Notebook or quitting asks first, as for a Note (section 16). A change to the file by another app shows at once, but never in a field being typed in; nor does the Mac turning light or dark, and what was typed is saved to the list it was typed for.
- Last is a "Vibrant colours" section, whether the Setting is on or off; off, it says that these don't change the window. A built-in Theme's has a row for each vibrant colour it has. A Theme file's has a row for each of the twelve, "Not set" and with no colour in its square where the file leaves it out. They are changed, saved and cleared as the others are. The first one set adds `vibrant` to the file, and clearing the last takes it out again.
- A typed value that is not plain hex is refused, saying so. An empty field takes the role out of the file. What Settings says of a colour is said under its row; what it says of a name that is no role, or of a list that is not one, is said above the rows.
- With both lists in the file, the rows are the list on screen, and the screen says which that is. It never adds a list, which would make the Theme follow the Mac.
- A save changes that one colour and keeps every other key of the file, so an agent can edit it at the same time. It touches only a file the themes folder lists.
- A built-in Theme's rows are locked: no picker opens, and a hex can be selected and copied but not changed. An Alert above them says it is built in, and that a Theme of your own is a file in `.neuron/themes/`. A file that is missing, broken or from a newer Neuron shows no rows, and the Alert says why.
- For a built-in Theme the Alert has a link that saves it as a sample to edit: "Download Neon as a sample". The Mac's Save dialog opens in `.neuron/themes/`, made if it is not there, with `My Neon.json` as the name; another name or folder can be chosen. The file has the Theme's colours as shipped and the name chosen. Its `vibrant` list has all twelve colours that can be vibrant, so each is there to change by hand: one the Theme leaves out is written as the colour that shows there anyway (Neon's lime `accent` and its code colours; elsewhere `codeComment`, in `textMuted`), so the sample looks as the Theme does with Vibrant colours on and off. The one exception: with Increase Contrast and Vibrant colours both on, a comment in code keeps the grey written in the sample and does not step up, where the built-in Theme's own steps up to `text`. (Neon's never does: it sets `codeComment`.) From then on each is the sample's own: changing its `accent` no longer changes the one shown with Vibrant colours on. Saved there, it is offered at once, and choosing it is left to the person. In that folder a name Neuron ignores (a built-in Theme's in any case, `default`, or one that does not end in `.json`) is refused, saying why, and the dialog opens again. On a disk that ignores case, a file replaced under another case keeps the name it had, so that name is the one judged.

**Settings files from before the built-in Themes had names.** Then there was one stock Theme, `default`, and an `appearance` Setting of `system`, `light` or `dark`. A file whose `theme` is `default`, or that has no `theme` but has `appearance`, shows Paper where `appearance` is `light` and Carbon otherwise. Reading does not rewrite the file; the next save of any Setting writes the Theme's name. The `appearance` key is left in the file and never read again once `theme` names a Theme. The file's `version` stays 1.

**Commands.** "Switch theme" is always in the palette and lists Carbon, Pencil, Sapphire, Neon and Paper, then any Theme files. It previews while arrowing, in vibrant colours when they are on; Enter keeps the choice, Esc puts back the old one. "Toggle vibrant colours" turns the Setting on or off. It is in the palette, with no Shortcut, while the Theme has a vibrant colour to show.

## 19. Distribution

From [Distribution](https://github.com/startfromco/neuron/issues/25).

**Now: unsigned, through Homebrew.**

- Neuron ships unsigned through the Homebrew tap `startfromco/tap`. The cask `neuron` has Releases and `neuron@pre` the newest version of either kind; a Mac has one or the other, with the same app data. Install with `brew install --cask`, update with `brew upgrade --cask`.
- Each version is a zip on GitHub; the casks point at it, and publishing updates them. No DMG.
- The casks strip the macOS quarantine mark after install. Uninstalling with `--zap` removes Neuron's app data, never a Notebook.
- Neuron cannot update itself while unsigned. It checks GitHub once at launch and shows a quiet "update available" line in Settings, with the brew command for the version running. A Release is told only about a newer Release; a Pre-release about the newest version of either kind. Check for updates is a Command.

**At the v1 release: signed.** This waits on [Get an Apple Developer ID for signing](https://github.com/startfromco/neuron/issues/31).

- Signed with an individual Developer ID Application certificate and notarised. No Mac App Store.
- Electron's built-in updater is switched on against the free update service. Updates download quietly and apply at the next start. Brew stays as a second way to install.

**Both stages.** Apple silicon only. There are two kinds of version, both built on GitHub from a clean checkout, after the same checks as a pull request ([ADR 0009](adr/0009-releases-promote-a-pre-release.md), steps in [`release.md`](release.md)):

- A **Pre-release**, such as `1.47.0-pre.20270115.12`, is published each Friday from the head of `main`, or sooner by hand. A week with no feature, fix or performance change has none.
- A **Release**, such as `1.47.0`, is promoted from the latest Pre-release's commit when the owner decides, never straight from `main`. It waits as a draft until the regression net and the budgets (section 3) pass on the reference Mac. While it waits, no Pre-release is published.

A Pre-release has notes of what changed since the version before, a Release of everything since the last Release. A public version's files are never replaced.

## 20. Later tier

Decided, but built after v1. From [Later-tier features](https://github.com/startfromco/neuron/issues/29) unless noted. v1 reserves only the `version` number in Settings and Theme files for these; no hidden Commands or empty screens.

**Bundle.**

- A plain `.zip` of the Notebook folder: Notes, Attachments, the Archive and `.neuron`. The Trash and the search index are left out.
- The recipient unzips it and adds the folder through Onboarding. No "Open bundle" Command.
- Whole Notebook only.

**Export to PDF.**

- One Note at a time, the Open note.
- Always Read mode in the stock light Theme.
- Title at the top; no tag row, no Frontmatter. Images, tables and embedded Notes included. Links as plain text. Paper size from the Mac's region. No headers, footers, page numbers or options.

**Shortcuts screen.** A list in Settings of every Command with its Shortcut. Select a row and press the new keys. Warns when the keys are taken; offers a reset to the default. Writes the `shortcuts` entry v1 already reads. No two-step key sequences, no Shortcuts that differ by View.

**Also later tier.**

- Typing straight into table grid cells, with adding and removing columns ([Tables and note embeds in live preview](https://github.com/startfromco/neuron/issues/24)).
- Selecting several rows in the Explorer ([Everyday flows](https://github.com/startfromco/neuron/issues/27)).
- Coloured highlights, Maths and Maths block, Comment, Footnote, Callout ([Formatting Commands](https://github.com/startfromco/neuron/issues/30)).
- Importing VS Code themes and code highlighting colours ([Theming model](https://github.com/startfromco/neuron/issues/21)).

## 21. Left out

Not in v1 and not promised for the later tier.

- AI inside the app; a plugin system; accounts, a server or a sync engine; Windows, Linux, mobile and Intel Macs; the Mac App Store.
- iCloud Drive support.
- Dropping files from Finder into the Explorer, dragging a row into the Editor, reordering rows by drag; duplicating a Note.
- A backlinks panel; block links (`[[Title#^id]]` opens the Note at the top).
- A property editor; Tag hierarchy; a sort control in the Explorer.
- Typo tolerance, stemming and mid-word matching in Search; Folder and date filters; search history.
- A merge tool for Conflicted copies; a recovery file; cleaning up unused Attachments.
- Image avatars; app-wide Settings; custom CSS in Themes.
- Bundling one Folder or one Note; exporting a Folder or Notebook to PDF.
- For Drawings: Search inside them; Embeds of them; Bookmarks and Tags; Excalidraw's export, libraries and collaboration; Links from a Drawing; the markdown link form to one ([Map: Drawing board](https://github.com/startfromco/neuron/issues/76)).
- For Todos: reminders ([#228](https://github.com/startfromco/neuron/issues/228)); Tags on a single Task; markdown, Links and Embeds in Details; merging two versions of a Todo; Repeat rules such as "the last Friday"; an end date for a Repeat; reordering by touch.

## 22. Where tickets disagreed

The later ticket wins in each case; the sections above already say the later thing.

| Earlier | Later, and now the rule |
|---|---|
| "Vault" ([Vocabulary](https://github.com/startfromco/neuron/issues/8)) | "Notebook" ([Navigation model](https://github.com/startfromco/neuron/issues/9)) |
| "Open note (not tab)" ([Vocabulary](https://github.com/startfromco/neuron/issues/8)) | Tab and Tab list are terms ([Navigation model](https://github.com/startfromco/neuron/issues/9)) |
| Launch in 500 ms from a cold start ([Performance budgets](https://github.com/startfromco/neuron/issues/17)) | 800 ms, warm start ([Confirm the stack](https://github.com/startfromco/neuron/issues/13)) |
| Neuron writes only `created`, `tags`, `favourite` ([Note file format](https://github.com/startfromco/neuron/issues/14)) | Also `trashed`, while in the Trash ([Notebook layout on disk](https://github.com/startfromco/neuron/issues/15)) |
| `favourite: true` marks a Favourite ([Note file format](https://github.com/startfromco/neuron/issues/14)) | `bookmark: true` marks a Bookmark; an old `favourite` line is not read ([Rename Favourites to Bookmarks](https://github.com/startfromco/neuron/issues/144)) |
| Broken links are "dimmed" ([Links](https://github.com/startfromco/neuron/issues/16)) | Dashed and muted ([Editor look and feel](https://github.com/startfromco/neuron/issues/12)) |
| Closing Search clears its query ([Navigation model](https://github.com/startfromco/neuron/issues/9)) | Opening a result keeps it; only Esc inside Search clears ([Search experience](https://github.com/startfromco/neuron/issues/26)) |
| Esc from a Note always lands on the Explorer ([Navigation model](https://github.com/startfromco/neuron/issues/9)) | Esc returns to the View the Note was opened from (the user, reviewing this spec) |
| One "Switch theme" Command ([Command palette](https://github.com/startfromco/neuron/issues/20)) | "Switch appearance" and "Switch theme" ([Theming model](https://github.com/startfromco/neuron/issues/21)) |
| "Move Note" ([Command palette](https://github.com/startfromco/neuron/issues/20)) | "Move", for Folders too ([Everyday flows](https://github.com/startfromco/neuron/issues/27)) |
| Settings and Theme files have no version ([Notebook registry](https://github.com/startfromco/neuron/issues/19), [Theming model](https://github.com/startfromco/neuron/issues/21)) | Both carry a `version` number ([Later-tier features](https://github.com/startfromco/neuron/issues/29)) |
| "Two stock Themes" ([Theming model](https://github.com/startfromco/neuron/issues/21)) | One stock Theme with a light and a dark list, as the file shape and the glossary have it |
| A new Drawing is unsaved until its first save opens the panel ([Map: Drawing board](https://github.com/startfromco/neuron/issues/76), charting) | The panel comes first; there is no unsaved Drawing ([Life of a new Drawing](https://github.com/startfromco/neuron/issues/79)) |
| The Drawing board fits into the Panes and Split (charting) | It fills the window below the Launchbar ([An open Drawing in the window](https://github.com/startfromco/neuron/issues/80)) |
| One stock Theme with a light and a dark list, and an `appearance` Setting ([Theming model](https://github.com/startfromco/neuron/issues/21)) | Four built-in Themes of one list each, Carbon the default, and no `appearance` Setting ([Built-in Themes](https://github.com/startfromco/neuron/issues/182)) |
| "Switch appearance", and "Switch theme" only with a Theme file ([Theming model](https://github.com/startfromco/neuron/issues/21)) | "Switch theme" alone, always in the palette ([Built-in Themes](https://github.com/startfromco/neuron/issues/182)) |
| Onboarding's second step picks an Appearance ([Notebook registry, settings and avatars](https://github.com/startfromco/neuron/issues/19)) | It picks a Theme ([Built-in Themes](https://github.com/startfromco/neuron/issues/182)) |
| In dark, the Drawing board's canvas comes out slightly darker than the Launchbar, accepted ([How the Drawing board looks](https://github.com/startfromco/neuron/issues/86)) | The canvas is the Theme's canvas in every Theme ([Built-in Themes](https://github.com/startfromco/neuron/issues/182)) |
| Holding ⌘ calls up the Tab list ([Navigation model](https://github.com/startfromco/neuron/issues/9)) | The hold shows Shortcut hints only; Option+Command+Left shows the Left sidebar ([#223](https://github.com/startfromco/neuron/issues/223)) |
| The save panel comes first, and a Drawing always has a file ([Life of a new Drawing](https://github.com/startfromco/neuron/issues/79)) | It opens blank at once, with no panel, and has a file from its first real change ([#226](https://github.com/startfromco/neuron/issues/226)) |

## 23. Readings confirmed in review

These began as the agent's own readings, recorded in the tickets as unconfirmed. The user read them in this spec and confirmed them, changing one: Esc returns to the View a Note was opened from (section 7), not always to the Explorer.

- Bookmarks is a View that takes the Explorer's place at the base.
- In a split, the lit icon follows the focused Pane.
- A Note with no `tags` gets a block list when its first Tag is added.
- `trashed` uses the same date form as `created`.
- The Trash is reviewed at launch only, so a Mac left running for weeks empties late.
- A Note in the trash folder with no readable `trashed` date is given today's date when Neuron first sees it and is never deleted on the spot.
- Non-markdown files in a trashed Folder are removed when the last Note in that Folder is deleted. A Conflicted copy of a trashed Note is deleted with it.
- A Conflicted copy is recognised by the words `conflicted copy` in the filename's trailing brackets.
- "The same Note" after an outside rename means a file with identical contents appearing as the old one disappears.

Still the agent's reading of "Esc takes you back to your launch point", not confirmed:

- From Search, Esc returns to the results rather than to what was under Search.
- A Note opened from the Command palette, the Tab list or a Link returns to the Explorer or Bookmarks, whichever the Pane was last on.
- The Explorer icon still goes to the Explorer, so it no longer always matches Esc.
- Closing a Note lands where Esc would.

## 24. Checks for the build

Each ticket's unverified points, as things to test once the app exists.

**Shell and performance**

- Whether `node:sqlite` is still flagged experimental, and its speed against the 50 ms Search budget (the research measured `better-sqlite3`).
- A true cold start, launch on battery, and launch of a signed and notarised build.
- Memory with 10 Open notes in the real Editor.
- The oldest macOS version Electron 45 supports.

**Keys**

- Every default Shortcut against keys macOS and common apps reserve, in a running app. Command+\ is taken system-wide by some password managers.
- Whether Command+Z in the Explorer can be kept apart from the Editor's own undo when focus moves between them.

**Editor**

- Typing feel, arrow keys across wrapped lines and marks appearing mid-word in CodeMirror (the look was prototyped in plain HTML).
- Tables and Embeds in Read mode; long tables; tables wider than the column; an Embed of a heading (`![[Note#Heading]]`); speed with many tables or Embeds in one Note.
- How Title suggestions inside `[[]]` look.
- `surface` in light is pure white, which bends the "no pure white" rule for the palette and menus. `selection`, `searchMatch` and `border` were judged by eye.
- The Explorer with a very large Folder, nesting deeper than the column width, and in dark. Search and the Explorer inside a narrow Pane.

**Search**

- Whether Archive matches can be counted within 50 ms on 10,000 Notes.
- How a quoted phrase or a `#tag` carries into Search in Note when a result is opened.

**Files and sync**

- Whether undoing a rename or move puts every rewritten Link back exactly.
- Whether Dropbox handles a move into a dot folder cleanly when the other device is offline.
- Trashing rewrites Frontmatter, so a restored Note sorts as recently changed.
- Opening an online-only Note: no wait and no loading line (section 16).
- Whether an outside rename or delete can always be told apart from Dropbox's file swaps.
- Two real Macs both offline; deletes and renames arriving from the other device; a conflict on a Note open in the Editor.
- Attachments in `.attachment` do not show when the same Notebook is opened in Obsidian; the folder name Setting is the way out.

**Drawings**

- That a capture-phase key listener gets Neuron's keys before Excalidraw; Electron menu accelerators against the Drawing board's keys; what Excalidraw's file-picker keys do in Electron.
- The internal class names used to hide Excalidraw's buttons (`.main-menu-trigger`, `.default-sidebar-trigger`, `.help-icon`) and the build-time bundle patches in `scripts/excalidrawCanvas.ts` (which fail the build if minified identifiers change), on every Excalidraw upgrade.
- Excalidraw inside Forge and asar, under `pnpm dev`, and its fonts from the packaged `file://` page.
- That other Excalidraw tools ignore the top-level `trashed` entry.
- The two Drawing budgets and the memory ceiling with a Drawing showing, at their first run.

**Distribution**

- A quarantine-stripping cask on the user's Mac, and whether unsigned casks in a personal tap stay supported by Homebrew.
- Whether the built-in updater can be fully silent without extra code.
- Whether an installed unsigned copy updates cleanly to the first signed build, or needs one reinstall.

**Later tier**

- Whether Electron's PDF output renders embedded Notes and tables as Read mode shows them.

## 25. Prototypes

Throwaway, kept for reference; none is app code.

- `prototypes/navigation-model.html`: the Views, Tab list and Esc. The `reduce` function in its first script block is the model.
- `prototypes/explorer-layout.html?variant=outline`: the Explorer.
- `prototypes/split-view.html?variant=panes`: split view.
- `prototypes/editor-look-and-feel.html`: the Page variant, light and dark, Read mode, Search in Note.
- `prototypes/tables-and-embeds.html`: tables and embedded Notes in a real CodeMirror 6 editor.
- `prototypes/electron-shell-bench`: the packaged shell used for the launch measurement.
- `prototypes/drawing-board` on the branch [`prototype/drawing-board`](https://github.com/startfromco/neuron/tree/prototype/drawing-board/prototypes/drawing-board), never merged: the Drawing board, `?variant=tools&colours=notebook`.

## 26. Drawings and the Drawing board

From [Map: Drawing board](https://github.com/startfromco/neuron/issues/76) and its tickets, named below. An addition to the v1 core: the sections above point here where Drawings differ from Notes. Reasons for three of the decisions are in `docs/adr/0003-links-to-drawings-carry-the-extension.md`, `docs/adr/0004-trashed-date-inside-the-drawing-file.md` and `docs/adr/0005-drawing-board-fills-the-window.md`.

**What a Drawing is.** An `.excalidraw` file anywhere in the Notebook outside the attachment, archive and trash folders. Not a Note and not an Attachment. Its Title is the filename without `.excalidraw`. The extension (not `.draw`) is what other Excalidraw tools open.

**Stack** ([Excalidraw in Neuron's stack](https://github.com/startfromco/neuron/issues/77), [Excalidraw's file and editor API](https://github.com/startfromco/neuron/issues/78), [Fonts shipped with the Drawing board](https://github.com/startfromco/neuron/issues/87)).

- `@excalidraw/excalidraw` 0.18.1, MIT, loaded lazily: launch loads none of it.
- Offline: its canvas fonts ship in the renderer build as `fonts/` beside `index.html`, all of them, Xiaolai (the CJK hand-drawn font, 12.7 MB) included. `window.EXCALIDRAW_ASSET_PATH` is set to `new URL('./', location.href).href` before the board first renders; the documented `"/"` is wrong on a `file://` page. No request leaves the app.
- Content security policy: `data:` added to `img-src`. No `'unsafe-eval'`.
- About 21 MB added to the app.

**File format.** Excalidraw's own JSON (`type`, `version`, `source`, `elements`, `appState`, `files`), images inline as data URLs, so a Drawing is self-contained. Loaded with `initialData`; saved with `serializeAsJSON(..., "local")`. Opening never rewrites the file; the first real change rewrites it whole in Excalidraw's format, dropping anything another tool added that Excalidraw does not know. The one entry Neuron adds is `trashed` (Trash, below).

**Starting a Drawing** ([#226](https://github.com/startfromco/neuron/issues/226)). Quick capture, as for a new Note (section 13): draw first, name and file it later.

- The Launchbar icon, Option+Command+N and the palette open a blank Drawing on the Drawing board at once, with no save panel. It is named "Untitled" ("Untitled 2" if taken) at the Notebook root, whatever is selected or showing.
- It has no file until the first real change (Autosave, below), which writes one at once. Hover, selection, scroll and zoom write nothing. If a file made outside takes its name before then, the Drawing takes the next free one; it never replaces a file.
- A blank Drawing left without a change vanishes: putting it away, closing it, switching Tab or quitting removes its Tab and leaves no file, and it is not restored at launch.
- Rename, Move and Copy Path on a blank Drawing write its file first, then act on it. Archive and Trash only close it.
- If the first write fails the Drawing stays open with its changes and it shows as any failed save does; saving is tried again as you draw, and quitting warns.
- A Broken link to a Drawing (Links, below), and New Drawing from the Row menu (section 13), name their Drawing, so its blank file is written at once. Both refuse a place inside the attachment, archive or trash folders, and the name of an existing file.

**Autosave.** As for a Note (section 16): one second after the last real change, and at once on leaving the Drawing, switching Tab or Notebook, quitting, and Save now. A real change is an element added, edited, deleted or reordered, or the background or grid changed (`hashElementsVersion` plus the four saved `appState` keys); hover, selection, scroll and zoom are not. `onChange` fires on every update, so it is never the trigger by itself. No prompts; a failed save behaves as for a Note.

**The Drawing board in the window** ([An open Drawing in the window](https://github.com/startfromco/neuron/issues/80)).

- It fills the whole window below the Launchbar, edge to edge, outside the Pane layout. A Drawing never shows in a Pane, beside a Note or beside another Drawing. Opening one in a Split ends the Split, as Search or Bookmarks do; putting it away returns to a single Pane.
- An Open drawing is a Tab in the one Tab list, numbered with the Open notes. Command+1 to 9, Control+Tab and the Left sidebar reach it. It is restored at launch, but read only when it shows.
- Only the Drawing on screen is in memory. Returning to its Tab re-reads the file, fits the drawing to the window and starts undo afresh: zoom, scroll and undo do not survive leaving.
- Esc (when Excalidraw has nothing to cancel), Close, or a Launchbar icon puts it away to the View it was opened from, as for a Note.
- An archived or trashed Drawing opens in Excalidraw's view mode: pan and zoom only. No Read mode toggle for other Drawings.

**How it looks** ([How the Drawing board looks](https://github.com/startfromco/neuron/issues/86); prototype in section 25).

- Excalidraw shows only its tool bar (top centre) and its zoom and undo controls (bottom left). Its main menu button, Library button, help button and sidebar are hidden; `UIOptions.canvasActions` turns off load, save, export, image export, clear canvas and the theme toggle. No welcome screen.
- The Drawing's Title sits on the board at the top right (`renderTopRightUI`).
- Its interface takes the Notebook's Theme: its CSS variables (`--color-primary*`, `--color-surface-*`, `--island-bg-color`, `--button-*` and others) are set from the Theme, with no Excalidraw purple, and its greys (hint text, key hints, borders, icons) are the Theme's own. `theme` follows the Theme's light or dark.
- Its canvas is the Theme's canvas, the colour of the Launchbar, in every Theme ([Built-in Themes](https://github.com/startfromco/neuron/issues/182)). A Drawing with Excalidraw's plain white background (or none) is drawn on a transparent canvas, which dark's colour filter leaves transparent; a background chosen in another tool shows as it is. The file keeps its own background either way: a save writes it, a background changed on the board becomes it, and Excalidraw's own "Copy to clipboard as PNG" and "as SVG" carry it.
- No Toolbar on the Drawing board ([The Toolbar and Commands on the Drawing board](https://github.com/startfromco/neuron/issues/88)).

**Launchbar and lists** ([Drawings in the Explorer and Command palette](https://github.com/startfromco/neuron/issues/83)).

- An Action icon after the divider: Lucide "shapes", lit while a Drawing shows. Clicking it always starts a new Drawing, even with one showing.
- A Drawing's row in the Explorer, Bookmarks, the Archive and the Trash is the Drawing icon, its Title and the modified date on the right. The Command palette shows the same icon before its Title. In the Tab list the icon of its kind goes before every Title, between it and the number: one for a Note, one for a Drawing, one for a Todo.
- Drawings sort among Notes by name in the Explorer and rank among Notes by Title in the Command palette. Enter opens either. No Bookmark for a Drawing.
- Search does not look inside Drawings and lists none.
- Rename run from the Drawing board puts it away to the Explorer with its row ready to rename.

**Links** ([Links to Drawings](https://github.com/startfromco/neuron/issues/81)).

- Written with the extension: `[[Plan.excalidraw]]`, shown as "Plan" (or the text after a bar). `[[Plan]]` still means only a Note, so a Note and a Drawing may share a Title. A shared Drawing Title resolves as for Notes; `[[Folder/Plan.excalidraw]]` names one exactly.
- `[[` completion in the Editor offers Drawings and inserts the extension.
- Following one opens the Drawing on the Drawing board, ending a Split; an archived one opens read-only; a trashed one is a Broken link.
- A Broken link to a Drawing creates a blank Drawing at that name beside the linking Note (or at the path the Link names) and opens it.
- Renaming or moving a Drawing rewrites every Link to it, with undo, as for a Note.
- Not in this version: Links from a Drawing to a Note (a web link on a shape stays a web link), the markdown form `[text](Plan.excalidraw)`, and Embeds of Drawings.

**Archive and Trash** ([Trash and Archive without Frontmatter](https://github.com/startfromco/neuron/issues/82)). As for a Note (section 14), with one new rule:

- Trashing writes a `trashed` date (the form `created` uses) into the Drawing's JSON as one extra top-level entry; restoring removes it; undo puts either back. A trashed Drawing is read-only, so Excalidraw never drops the entry.
- The launch review deletes Drawings past `trashRetentionDays` to the macOS Trash. One with no date gets today's. One that cannot be read as JSON is never deleted automatically and stays until Empty Trash.
- A trashed Folder is deleted once every Note and every Drawing in it has expired. Drawings count.
- Archive moves the Drawing and changes nothing inside it. A name clash adds a number (`Plan 2.excalidraw`).
- An Open drawing that is archived or trashed loses its Tab, and the window lands on the Explorer.

**Outside changes and conflicts** ([Changes to a Drawing from outside](https://github.com/startfromco/neuron/issues/85)). As for a Note (section 16):

- Changed means the contents differ. With nothing unsaved it reloads in place, keeping zoom and scroll, undo starting afresh.
- With unsaved changes (a stroke in progress counts), the disk version keeps the name and the unsaved drawing is saved beside it as `Plan (conflicted copy 2026-12-11).excalidraw`, with the quiet notice. Nothing is merged.
- A Conflicted copy of a Drawing is labelled "conflicted copy", is never a Link target, is listed by the Conflicted copy Command, and expires in the Trash with its original.
- A Drawing that cannot be read shows "This Drawing can't be read" in place of the canvas. Neuron never writes to it; a good version arriving later loads by the reload rule.
- The Tab follows an outside rename or move and closes on a delete; with unsaved changes at a delete, the Tab stays and the next save puts the file back. An online-only Drawing opens from Neuron's copy, as a Note does (section 16).

**Keys** ([Keys on the Drawing board](https://github.com/startfromco/neuron/issues/84), [Toolbar: keep the mode and Bookmark icons](https://github.com/startfromco/neuron/issues/138)). Keys that move around the window are Neuron's; keys that edit the drawing are Excalidraw's. Neuron catches its own keys before Excalidraw sees them.

- Neuron's: Command+P, Command+Shift+P, Command+O, Command+S, Command+Shift+E, Command+Shift+D, Command+,, Command+W, Command+N, Command+Shift+N, Option+Command+N, Option+Command+C (Copy Path, in place of Excalidraw's Copy styles, which stays in its right-click menu), Command+Shift+R, Command+Shift+A, Option+Command+Left and Option+Command+Right (the sidebars), Command+1 to 9, Control+Tab and Control+Shift+Tab.
- Excalidraw's: Command+Z and Command+Shift+Z, Command+F (find in the Drawing), Command+K (a web link on a shape), Command+D, Command+A, the clipboard keys, Command+Shift+V, Command+G, arrows, zoom keys, Command+Enter, its single-key tools, and `?` for its help.
- Dead: Command+Shift+S, Command+Backspace, Command+\, Command+Shift+\ and Command+E.
- Esc goes to Excalidraw while it has something to cancel (a selection, a shape or text in progress, a tool other than selection, a menu or dialog); otherwise it puts the Drawing away.
- Holding ⌘ shows the Shortcut hints as everywhere. Holding ⌘ for 0.3 s before a ⌘-drag shows them until ⌘ is let go: accepted.

**Commands while a Drawing shows** ([The Toolbar and Commands on the Drawing board](https://github.com/startfromco/neuron/issues/88)).

- Apply as for a Note: Put away, Close, Save now, Rename, Move, Archive, Trash, Copy Path, Close other Tabs, Go to Tab 1 to 9, Next and Previous Tab. Archive and Trash are palette rows only here, and are left out for an archived or trashed Drawing.
- Hidden: Toggle Bookmark, Split, Switch Pane, Open in other Pane, Switch Read mode and Edit mode, Search in Note, Copy Markdown, Copy Code block, and every Format, Paragraph, Insert and Editing Command.
- Everything that does not depend on what shows is unchanged.
- No Excalidraw actions in the palette.

**Budgets** ([Bench budgets with the Drawing board](https://github.com/startfromco/neuron/issues/89)): in section 3.

## 27. Todos and the Task list

From [Todos](https://github.com/startfromco/neuron/issues/229) and its tickets. An addition to the v1 core: a Todo behaves as a Note or a Drawing does in the sections above, but for what is said here. Reasons for two of the decisions are in `docs/adr/0007-a-todo-is-its-own-json-file.md` and `docs/adr/0008-a-due-date-has-no-time-zone.md`.

**What a Todo is.** A `.todo` file anywhere in the Notebook outside the attachment, archive and trash folders. Not a Note, not a Drawing and not an Attachment. Its Title is the filename without `.todo`; nothing inside the file names it. It holds Tasks, each an Open task or a Completed task.

**File format.** JSON, UTF-8, two-space indent, written whole on every save.

```json
{
  "type": "neuron-todo",
  "version": 1,
  "tags": ["home"],
  "bookmark": true,
  "tasks": [
    {
      "id": "k3f9x2",
      "title": "Renew passport",
      "details": "Photos are in the drawer",
      "due": "2026-12-28T09:00",
      "repeat": { "every": 2, "unit": "week", "days": ["mon", "thu"], "day": 28 },
      "subtasks": [
        { "id": "a1b2c3", "title": "Take the photos", "completed": "2026-12-26T08:15" },
        { "id": "d4e5f6", "title": "Fill in the form" }
      ],
      "attachments": ["passport-photo.png"],
      "created": "2026-12-25T10:12",
      "completed": "2026-12-27T18:40"
    }
  ]
}
```

- `type` and `version` are always there. `tags`, `bookmark` and the top-level `trashed` (Archive and Trash, below) are left out when empty or false. `trashed` is a date as a Drawing's is.
- `tasks` holds the Open tasks first, in the person's order, then the Completed tasks, the latest completed first. A Task is completed when it has `completed`.
- A Task always has `id`, `title` and `created`. `id` is unique in the file, made once and never changed. `title` is one line and never empty. `details`, `due`, `repeat`, `subtasks`, `attachments` and `completed` are left out when unset or empty.
- `due` is a day, `2026-12-28`, or a day and a time to the minute, `2026-12-28T09:00`, on the wall clock with no time zone. `created` and `completed` are written the same way, to the minute.
- `repeat` needs a `due`. `every` is a whole number from 1 to 999; `unit` is `day`, `week`, `month` or `year`. `days` (`mon` to `sun`, at least one) goes only with `week`. `day` (1 to 31) goes only with `month` and `year`, and is the day of the month the Repeat keeps aiming at.
- `subtasks` holds the Task's Subtasks in the person's order, done ones among them. Each has an `id`, unique in its Task, and a one-line `title`, and is done when it has `completed`. A Subtask holds nothing else, and no Subtasks of its own.
- `attachments` holds the names of the Task's Attachments, each once: plain filenames with their extension, looked up as an Embed's is, never a path, a Note, a Drawing or a Todo.
- **The check.** A file is read only if it is exactly this shape: every entry named here, of the kind said here, and no other. A file that fails, or whose `version` is higher than this Neuron knows, opens read-only with "This Todo can't be changed here" under its list and is never written to; one that is not a JSON object shows "This Todo can't be read" in place of its Tasks. A byte order mark before the JSON is passed over. A good version arriving later loads by the reload rule (section 16).
- **Later versions.** A change to the shape raises `version`. Neuron reads every older version, and rewrites the file in the newest only at its first real change; opening never rewrites it.

**Starting a Todo.** Quick capture, as for a new Note (section 13).

- An Action icon after New Drawing (Lucide "list-todo", lit while a Todo shows), Control+Command+N and the palette open an empty Todo in the Task list at once, named "Untitled" ("Untitled 2" if taken) at the Notebook root, with the Title selected.
- Its file is written once a Title or a Task is typed. A Title another Todo beside it has gets the next free number, "Packing 2". One left without typing vanishes, as a new Note does.
- New Todo is in the Row menu too, and works there as New Note does. A Broken link to a Todo creates it at that name and opens it.

**The Task list in the window.**

- It shows in a Pane's centred column at the Editor's width, so a Todo can sit beside a Note, or another Todo, in a Split. An Open todo is a Tab like any other, restored at launch, put away with Esc and closed with Command+W.
- From the top: the Title, the tag row, the "Add a task" row (in Edit mode), the Open tasks, then the Completed section.
- **Edit mode and Read mode.** An existing Todo opens in Read mode; a New Todo opens in Edit mode and stays in Edit mode once written until switched. Command+E and the Toolbar switch between them, and the mode stays with the Open todo while its Tab is open; closing the Todo resets it. In Read mode, Open tasks and Subtasks can be completed and Completed tasks reopened by their checkboxes, Attachments and web addresses in Details still open on click, and Command+Z / Shift+Command+Z still undo and redo; the Title, Tags, "Add a task" row, drag handles, Task menu, Due date picker and inline text edits are locked or hidden. Switching from Edit mode to Read mode keeps what is being typed in the Title, a Task or a Subtask, makes a Task of what "Add a task" holds, and closes an open picker; a row still being dragged goes back. Leaving the Todo for another Tab, closing, archiving or trashing it, or quitting keeps the same: what was typed before a Todo was put away is in it there. So does a Todo that turns read-only where it is, as when its Folder is made the Archive in Settings. What "Add a task" holds is lost only when the Todo's file is deleted outside Neuron, is moved from outside into the Archive or the Trash (Neuron reads that move as a deletion), or fails the check. A New Todo with no file yet stays in Edit mode.
- An archived or trashed Todo, and one that failed the check, stays in Read mode with nothing in it able to change: its mode icon is dimmed, its checkboxes are disabled and do nothing, and only its Completed section still unfolds and its Attachments and web addresses in Details still open. One that failed the check says "This Todo can't be changed here" in a line under the list.
- The Toolbar shows the same two icons as the Editor's: the mode (a pencil in Edit mode, an open book in Read mode, dimmed when the Todo stays in Read mode only) and Toggle Bookmark.

**Tasks.**

- **Add.** In Edit mode, "Add a task" is always the first row. Typing there and pressing Enter adds the Task at the top of the Open tasks and leaves the row ready for the next. Nothing typed adds nothing.
- **A row** is a square checkbox, the Task title, the Details under it when there are any, the due chip under those when there is a Due date, then its Attachments, then its Subtasks. A long Task title wraps; none is cut off.
- **Edit.** In Edit mode, a click in the Task title or the Details puts the cursor there, in place. Enter in the title ends the edit; Tab goes from the title to the Details, where Enter starts a new line. A focused Task shows a faint "Details" line and the scheduling row (below) even when both are empty. Details are plain text, with no markdown formatting, Links, Embeds or Tags, except that web addresses are read by the same rules as in a Note (section 6, Web addresses): `[label](url)`, `<url>` and bare `http://`, `https://` (with a dot in the host name) and `mailto:` addresses show underlined in the accent role and open on click in Read mode, in Completed tasks, in archived or trashed Todos and ones that failed the check, and show the same in the Peek, where nothing takes a click. In Edit mode, an Open task's Details stay editable plain text; the `.todo` file is never rewritten. Task titles and Subtasks stay plain text.
- **The Task menu.** Three dots (Lucide "ellipsis") show at the right edge of an Open task's row while the pointer is over it or the cursor is in the Task or one of its Subtasks. They open the same menu as a right-click on the row: "Add due date" ("Change due date" once there is one), "Add subtask", "Add attachment" and "Delete Task". Each runs its Command: Set Due date, which opens the picker, Add Subtask, Add Attachment and Delete Task. While Command is held the entries show their Shortcuts, as in the Row menu. A Completed task has no dots, and its menu holds Delete Task alone.
- **Delete.** Delete Task (Shift+Command+Backspace, and the Task menu) removes the focused Task for good; a Task whose title is emptied is deleted as the edit ends. There is no Trash for a Task.
- **Complete.** A click on the checkbox, or in Edit mode Command+Enter on the focused Task, completes it: it leaves the Open tasks and joins the top of the Completed section.
- **Reopen.** The Completed section is one row, "Completed" and its count, folded each time the Todo is opened or shown again after another Tab; the fold is not kept anywhere. Unfolded, it lists the Completed tasks, each with its checkbox filled, its Task title struck through in muted text, and its Details and chip as before; a click on the checkbox reopens the Task, which goes to the top of the Open tasks. A Completed task cannot be edited or reordered, and can be deleted.
- **Undo.** Typing in a Task or a Subtask, one being added too, is kept a second after the last key, as well as by Save now and when the edit ends, so it is saved as typing in a Note is. Emptying a title deletes only as the edit ends. Command+Z in a field that holds typing not yet kept takes back that typing, as in any field. Otherwise Command+Z in the Task list undoes the last change to the Open todo, and Shift+Command+Z redoes it, as many steps as were made since it was opened. A Bookmark put on or taken off with a Selection has its own undo (section 13) and is no step here; the steps before it stay. Closing the Todo forgets them.

**Subtasks.** The steps of a Task, one level deep and indented under it: a checkbox and a title, nothing more.

- "Add subtask" opens an empty one, last under its Task, with the cursor in it. Enter keeps it and starts the next; Enter in one already there starts one under it. An empty one goes away when it is left, and is never in the file. Emptying a title deletes the Subtask as the edit ends.
- A done Subtask is filled and struck through and stays in its place. Its title can still be edited.
- In Edit mode, with the cursor in a Subtask the Task Commands act on it and not on its Task: Command+Enter ticks or unticks it, Option+Up and Option+Down move it among its Task's Subtasks, and Shift+Command+Backspace deletes it, as "Delete subtask" in its right-click menu does. The palette names them so: "Complete Subtask", "Reopen Subtask", "Delete Subtask", "Move Subtask up" and "Move Subtask down". Set Due date, Add Subtask and Add Attachment act on its Task. On one being added with nothing typed, Command+Enter does nothing and Shift+Command+Backspace takes it away. When undo takes the Subtask with the cursor, the cursor goes to its Task.
- It has a drag handle and is dragged as a Task is, among its Task's Subtasks. A Task is dragged with its Subtasks.
- Completing or reopening a Task leaves its Subtasks as they are. Under a Completed task they cannot change.

**Attachments on a Task.**

- "Add attachment" opens the Mac's Open dialog, where several files may be picked. A file from outside the Notebook is saved into the attachment folder as a file dropped into a Note is. One already in the Notebook is used where it is; if its name would find another file, or it is in the Archive or the Trash, a copy with a name of its own is saved instead. A Folder cannot be picked. A Note, a Drawing, a Todo or an app is not attached, and a notice says which were not. A Todo renamed or moved while the dialog is open still gets them; when it was closed, or the Task is no longer Open, the notice names them all and the copies just made of them are deleted; the originals stay. The copies are deleted too when the window closes, reloads or goes to another Notebook before the Task has the files.
- Each shows as a chip under the due chip: the icon of its kind and its name, cut past 200px, with the whole name in its tooltip. A click opens the file as the Attachments View does (section 7), in an archived, trashed or Completed one too.
- "Remove attachment" in the chip's right-click menu, or Backspace on a focused chip, runs the Command Remove Attachment, which takes the file off an Open task. The palette lists it while a chip is the last thing focused. The file itself stays.
- A chip whose file is not in the Notebook is dashed, says `No file called "..."` in its tooltip, and opens nothing. Files put in or taken out in Finder are noticed as the Todo opens and as the window comes to the front.

**Reorder.**

- A drag handle (Lucide "grip-vertical") shows at the left of an Open task's row while the pointer is over the row or the row has focus. Dragging it moves the Task among the Open tasks: the other rows jump to their new places as the pointer passes each one's middle, as the Launchbar's icons do, so the Task already sits where it will land. The dragged row takes the highlight fill and the grabbing cursor. No ghost and no insertion line. Esc during a drag puts it back.
- Option+Up and Option+Down move the focused Open task one place.
- Completed tasks have no handle and no order of their own to change.
- The new order is saved as any change is.

**Scheduling.**

- The scheduling row of a focused Task holds "Today" and "Tomorrow" as outlined chips, which set the Due date to that day with no time in one click, and a clock icon. A Task with a Due date shows its chip there instead, and a click on the chip opens the same picker.
- **The picker** is a Popover under the chip or the clock: a month calendar with weeks starting on Monday and today marked, a time field under it that may stay empty ("No time"), a Repeat choice, and "Clear". Each choice takes effect at once; Esc closes it. Time and Repeat wait for a day to be chosen, and "Clear" shows once one is. Repeat offers None, Daily, Weekly, Monthly, Yearly and Custom; Custom is "every" a number of days, weeks, months or years, 1 to 999, with weekdays to pick for weeks. A Repeat has no end.
- **The chip** uses relative words: "Today", "Tomorrow" and "Yesterday"; then "in 3 days" or "3 days ago" within a week; then weeks, months and years, rounded down ("10 weeks ago"). A time shows only on the day itself: "Today 09:00". A repeating Task's chip carries a small repeat icon. The chip's tooltip is the full date, and the Repeat in words.
- **Overdue.** A Task with a day alone is Overdue once that day has ended; one with a time, once the time has passed. An Overdue chip is drawn semibold in error ink, the others in muted text. No hue (the No Hue Rule), with Vibrant colours on too.
- Chips change by themselves as time passes, in the Task list and in an Embed: at midnight, and when a due time arrives.
- A due time is a label only. Nothing reminds a person when it arrives ([#228](https://github.com/startfromco/neuron/issues/228)).

**Repeat.** Completing a repeating Open task does two things at once, undone as one step:

- A Completed task is left behind: a copy with a new `id`, the Due date it had, no `repeat`, its Subtasks as they were, and `completed` now.
- The Open task keeps its `id`, its place, its Attachments and its `repeat`, its Subtasks are unticked, and its Due date moves to the next one after both the old Due date and today, counted from the old Due date and not from the day it was completed. A daily Task ten days Overdue moves to tomorrow, not through ten days of backlog. The time of day is kept.
- Monthly and yearly Repeats aim at `day`, the day of the month chosen with the Repeat. A time or the Repeat changed in the picker without choosing another day leaves `day` as it was; another day chosen is the day aimed at from then on. So a Task repeating on the 31st falls on the last day of a shorter month and returns to the 31st after it; 29 February falls on the 28th in other years.
- A weekly Repeat with weekdays moves to the next of those days in a week that is `every` weeks on from the week of the old Due date; weeks start on Monday.
- Reopening the Completed copy gives a plain Task with no Repeat.

**Lists, Launchbar and palette.** As for a Drawing (section 26): the Todo icon, the Title and the modified date in the Explorer, Bookmarks, the Archive and the Trash; the same icon in the Tab list; sorted among Notes by name and ranked among them by Title in the Command palette. Rename run from the Task list puts the cursor in the Title, as in the Editor.

**Tags and Bookmark.**

- The tag row under the Title works as a Note's does and reads and writes the file's `tags`. `#tag` typed in a Task is not a Tag. A Todo is found by Tag wherever a Note is.
- Toggle Bookmark (Command+D) writes `bookmark`. A bookmarked Todo is listed in Bookmarks among the Notes. On a Selection, a Todo whose file fails its check is left as it is and the quiet line says so: "Bookmarked 2 items, but couldn't change Plan".

**Search.** Search reads a Todo's Title, Tags, and every Task title, its Details, its Subtasks' titles and its Attachments' names, Open and Completed. A Todo is one result, with the matching line of the Task as its excerpt, and the Peek shows its Task list read-only. A trashed Todo is not searched.

**Links and Embeds.**

- A Link carries the extension: `[[Plan.todo]]`, shown as "Plan", with everything said of Links to Drawings in section 26: completion, a shared Title, rename and move rewriting it, and the Broken link.
- `![[Plan.todo]]` alone on a line shows the Todo's Title and its Open tasks, each with its checkbox, Task title and chip, read-only; a click opens the Todo. Details, Subtasks, Attachments and Completed tasks are not shown. One that does not exist shows the dashed "No Todo called ..." line.
- There are no Links from a Todo, and a Task's Attachments are not Embeds: they are names in the file.

**Archive and Trash.** As for a Drawing (section 26): trashing writes the top-level `trashed` date and restoring removes it; the launch review deletes Todos past `trashRetentionDays`; one that cannot be read is never deleted automatically.

**Saving, outside changes and conflicts.** As for a Note (section 16): saved one second after the last change and at once on leaving. A real change is any change to what the file holds; focus, the fold and the open picker are not. A Todo changed outside reloads in place when nothing is unsaved, keeping focus on the same Task by `id`. With unsaved changes the disk version keeps the name and the unsaved one is saved beside it as `Plan (conflicted copy 2026-12-25).todo`. What is still being typed counts as unsaved; a title only emptied is put back as the disk version has it. Nothing is merged. An online-only Todo opens from Neuron's copy.

**Keys in the Task list.** These are Edit mode's; in Read mode Tab goes to each checkbox, web address and Attachment, Space ticks a checkbox and Enter opens an address or Attachment, and Esc puts the Todo away. Up and Down move between Tasks and Subtasks when the cursor is on the first or last line of one; Command+Enter completes; Option+Up and Option+Down reorder; Shift+Command+Backspace deletes; Backspace on a chip takes the Attachment off; Esc ends an edit or closes the picker, and otherwise puts the Todo away. Command+Enter is a key of the list and not Complete Task's Shortcut, since Open in other Pane has it elsewhere and no two Commands share one; Complete Task is in the palette. Reorder and delete work with the cursor in a Task, where other Shortcuts with Option give way to typing. Command+Backspace deletes to the start of the line, as in the Editor.

**Commands while a Todo shows.** As for a Note: Put away, Close, Save now, Switch Read mode and Edit mode (when the Todo can change and has its file), Rename (Edit mode only), Move, Archive, Trash, Copy Path, Toggle Bookmark, Split, Switch Pane and the Tab Commands. Open in other Pane works on a Todo's row in the Explorer and Bookmarks as on a Note's. Hidden: Search in Note, Copy Markdown, Copy Code block, and every Format, Paragraph, Insert and Editing Command. New here: New Todo, and in Edit mode only, Complete Task, Set Due date, Add Subtask, Add Attachment, Remove Attachment, Delete Task, Move Task up and Move Task down.

**Scheduled tasks across Todos.** The Notebook index keeps, for every Todo outside the Archive and the Trash, its Scheduled tasks: the Todo's path and each Task's `id`, Task title, `due` and `repeat`, and whether the file failed the check, kept up to date by the same saves and outside changes that feed Search. The Right sidebar lists them (section 7) and reads no file to show; reminders can be built on them without changing the file.

**Controls.** The checkbox, the chips, the picker, the menus and the fold are shadcn components restyled to `DESIGN.md`; the calendar is the shadcn Calendar, which adds `react-day-picker`. The screens are drawn in the Paper file before they are built.
