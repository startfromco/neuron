# Neuron

Neuron is a macOS, local-first markdown notes app. This glossary fixes the one word for each concept in the product.

## Language

### Notebook and its contents

**Notebook**:
The one top-level folder Neuron opens in a window; everything the app shows lives inside it.
_Avoid_: Vault, workspace, library

**Folder**:
A directory inside a Notebook that holds Notes, Drawings, Todos and other Folders, and appears in the Explorer.
_Avoid_: Directory, group, collection

**Note**:
One markdown file (`.md`) in a Notebook. "File" is used only when talking about what is on disk.
_Avoid_: Page, document, doc, file

**Drawing**:
One drawing file (`.excalidraw`) in a Notebook, made and changed in the Drawing board. It is not a Note and not an Attachment.
_Avoid_: Sketch, canvas, whiteboard, diagram

**Todo**:
One todo file (`.todo`) in a Notebook, holding an ordered list of **Tasks**. It is not a Note and not an Attachment, and only Neuron reads it.
_Avoid_: Todo list, task list, checklist, list

**Title**:
A Note's, Drawing's or Todo's name, which is its filename without the extension. A heading at the top of the body is not the Title, and neither is a **Task title**.
_Avoid_: Name, heading

**Attachment**:
A file that is not a Note, a Drawing or a Todo, such as an image or PDF, kept in a Notebook so a Note can show it or a **Task** can hold it.
_Avoid_: Asset, media, upload

**Attachments**:
The View that lists the Notebook's Attachments, the files in its attachment folder. Opening one opens it in the Mac's own app.

**Special folder**:
One of the three folders at a Notebook's root that Neuron keeps for itself: one for Attachments, one for the Archive, one for the Trash. They do not appear in the Explorer, and a Notebook's Settings name them.
_Avoid_: System folder, hidden folder, dot folder

**Bundle**:
A whole Notebook packed into one file to hand to someone else. Unpacked, it is an ordinary Notebook.
_Avoid_: Export, archive, backup

### Inside a note

**Frontmatter**:
The metadata block at the top of a Note's file, hidden when the Note is shown.
_Avoid_: Metadata, header, YAML

**Property**:
One named entry in a Note's Frontmatter, such as created, tags, bookmark or trashed. Neuron keeps Properties it does not know exactly as written.
_Avoid_: Field, attribute, key

**Tag**:
A label on a Note or Todo, used to group them across Folders. It is set in the tag row under the Title, or, in a Note, typed as `#tag` in the body. A **Task** has no Tags of its own.
_Avoid_: Label, category, keyword

**Link**:
A reference from a Note to another Note, written `[[Title]]`, to a Drawing, written `[[Title.excalidraw]]`, or to a Todo, written `[[Title.todo]]`.
_Avoid_: Wikilink, backlink, reference

**Broken link**:
A Link whose Note, Drawing or Todo does not exist. Following it creates that Note, Drawing or Todo.
_Avoid_: Dead link, unresolved link, dangling link

**Embed**:
Another Note, a Todo or an Attachment shown inline inside a Note, written `![[...]]`. An embedded Todo shows its **Open tasks**, which cannot be changed there. An Attachment held by a **Task** is not an Embed.
_Avoid_: Transclusion, include

### Inside a todo

**Task**:
One thing to do, kept in a **Todo**. It has a **Task title**, and may have **Details**, a **Due date**, a **Repeat**, **Subtasks** and Attachments.
_Avoid_: Item, todo (for one entry), entry, to-do

**Task title**:
The one line that says what a **Task** is. Every Task has one. It is never called the Title, which is a file's name.
_Avoid_: Title (alone), name, summary

**Details**:
Free text under a **Task title** that says more about the **Task**.
_Avoid_: Notes, description, body

**Subtask**:
One step of a **Task**, listed under it: a line of text, done or not. It has no Details, no Due date and no Subtasks of its own, and a done one stays in its place.
_Avoid_: Child task, checklist item

**Open task**:
A **Task** not yet done. Open tasks keep the order the person gave them.
_Avoid_: Active task, pending task, incomplete task

**Completed task**:
A **Task** marked done, listed apart from the **Open tasks**, latest completed first. The verbs are complete and reopen.
_Avoid_: Done task, checked task, closed task (and "restore" for reopen)

**Due date**:
The day a **Task** should be done by, with or without a time of day. It is in the Mac's own time, wherever the Mac is.
_Avoid_: Deadline, schedule, reminder

**Scheduled task**:
An **Open task** with a **Due date**.
_Avoid_: Dated task, upcoming task

**Overdue**:
Said of an **Open task** whose **Due date** has passed: the day has ended, or the time has gone by.
_Avoid_: Late, expired, missed

**Repeat**:
A **Task**'s rule for coming back: every so many days, weeks, months or years. Completing a repeating Task leaves a **Completed task** behind and moves the Open task to its next Due date.
_Avoid_: Recurrence, recurring, schedule

### States of a note

**Bookmark**:
A Note or Todo the user has marked to keep within reach. The verbs are bookmark and remove the Bookmark; a Drawing cannot be a Bookmark.
_Avoid_: Favourite, Star, starred, pin

**Archive**:
Where Notes, Drawings and Todos go to be out of the way but kept indefinitely, and the View that lists them. Archived Notes, Drawings and Todos can be read but not edited. An archived Note, Drawing or Todo remembers its Folder path, so unarchiving puts it back where it was. The verbs are archive and unarchive.
_Avoid_: Hide, stash

**Trash**:
Where Notes, Drawings and Todos wait for deletion until the retention period ends, and the View that lists them. Trashed Notes, Drawings and Todos can be read but not edited. A trashed Note, Drawing or Todo remembers its Folder path, so restoring puts it back where it was. The verbs are trash and restore.
_Avoid_: Bin, recycle bin, deleted items

**Delete**:
Permanent removal of a Note, Drawing or Todo, which happens only when the Trash is emptied or the retention period ends.
_Avoid_: Remove, erase (and "delete" as a synonym for trash)

### Window and navigation

**View**:
What fills a Pane's centred column: the Explorer, Bookmarks, the Editor, Search, Settings, the Themes screen, the Task list, the Archive or the Trash. Each Pane shows one View at a time. The Drawing board is the one View that fills the window instead.
_Avoid_: Screen (except in the name Themes screen), page, layer

**Explorer**:
The View that browses a Notebook's Folders, Notes, Drawings and Todos as one centred list, in which Folders unfold in place. It is the default View and the bottom one.
_Avoid_: Sidebar, file tree, browser

**Sideline**:
The thin vertical line in the Explorer that marks one level of nesting under an unfolded Folder.
_Avoid_: Indent guide, tree line

**Selection**:
The rows of a list View that a Command acts on: one row, or several at once. Opening and Rename need a Selection of one.
_Avoid_: Highlight, marked rows, checked rows

**Row menu**:
The menu a right-click opens on a row of a list View, or on the empty space below the rows. It lists only Commands that apply to what was clicked.
_Avoid_: Context menu, popup menu, right-click menu

**Task menu**:
The menu the three dots of a **Task** open, and a right-click on it. It lists only Commands that act on that Task; a **Subtask** and an Attachment have one of their own with what removes them.
_Avoid_: Context menu, Row menu (that is a list View's), more menu

**Bookmarks**:
The View that lists the Notebook's bookmarked Notes and Todos as a flat list, in place of the Explorer.
_Avoid_: Favourites, Starred, pinned

**Editor**:
The View that shows an Open note, on top of the Explorer, in either mode.
_Avoid_: Preview, reader, canvas

**Drawing board**:
The View that shows an Open drawing and the tools to draw on it. Unlike other Views it fills the whole window below the Launchbar, beside the sidebars that are shown, not a Pane.
_Avoid_: Canvas, whiteboard, drawing tool

**Task list**:
The View that shows an Open todo: its **Open tasks**, then its **Completed tasks** folded away under a count. It shows in a Pane, as the Editor does.
_Avoid_: Todo view, todo editor, checklist

**Search**:
The View that finds Notes and Todos by their contents, a Todo by the text of its **Tasks**. It does not look inside Drawings. It opens on top of whichever View is showing, in a Split, with the selected result in the Peek in the other Pane.
_Avoid_: Find, global search

**Peek**:
The selected Search result, shown read-only in the Pane beside Search.
_Avoid_: Preview

**Conflicted copy**:
A second version of a Note, Drawing or Todo, kept beside the original when two changes to it clashed. It is an ordinary Note, Drawing or Todo that Links never point to.
_Avoid_: Conflict file, duplicate

**Online-only**:
A file whose contents cloud sync holds and this Mac does not: it is listed, with its date and size, but reading it downloads it first. Neuron downloads every such file in the Notebook, and again whenever cloud sync takes one away.
_Avoid_: Placeholder, evicted, dataless, in the cloud

**Kept copy**:
Neuron's own copy of a Note's, Drawing's or Todo's text, on this Mac and never synced. An online-only Note, Drawing or Todo opens from it, so opening never waits on cloud sync.
_Avoid_: Cache, mirror, offline copy

**Search in Note**:
The small field that finds text inside the Open note and steps through the matches.
_Avoid_: Find, find in page

**Command palette**:
The overlay that jumps to a Note, Drawing or Todo by Title and runs commands.
_Avoid_: Command centre, quick switcher, launcher

**Command**:
A named action Neuron can run, such as New Note or Split. Every Command can be run from the Command palette.
_Avoid_: Action, operation

**Shortcut**:
The key combination that runs a Command. Each has a default, and a Notebook's Settings can change it.
_Avoid_: Hotkey, keybinding, key binding

**Edit mode**:
The state of an Open note or an Open todo in which it can be changed.
_Avoid_: Write mode, source mode

**Read mode**:
The state of an Open note in which it renders the same but cannot be changed, or of an Open todo in which Tasks and Subtasks can still be completed and reopened while any other edit requires Edit mode.
_Avoid_: Read-only mode, preview, view mode

**Open note**:
A Note that has been opened in the window and not yet closed. It stays open while another View is showing.
_Avoid_: Buffer, document

**Open drawing**:
A Drawing that has been opened in the window and not yet closed. It stays open while another View is showing.

**Open todo**:
A Todo that has been opened in the window and not yet closed. It stays open while another View is showing.

**Tab**:
An Open note's, Open drawing's or Open todo's entry in the Tab list. Tabs are listed and numbered from the newest opened, Tab 1 at the top, to the oldest at the bottom.
_Avoid_: Buffer, item

**Tab list**:
The vertical list of Tabs in the Left sidebar.
_Avoid_: Tab bar, strip, rail (and "Tab list" for the whole Left sidebar)

**Left sidebar**:
The panel at the left edge of the window that holds the Tab list and, below it, Attachments, Archive and Trash. Shown, it stays and takes its own column beside the Panes. Hidden, it floats over the left edge while the pointer is there. The verbs are show and hide.
_Avoid_: Tab list (for the panel), drawer, rail, pin and unpin

**Right sidebar**:
The panel at the right edge of the window that holds the Notebook showing and the two Registered Notebooks shown last before it, a calendar that marks the days with a **Scheduled task**, the Notebook's Scheduled tasks, and Settings. Shown, it stays and takes its own column beside the Panes. Hidden, it floats over the right edge while the pointer is there. The verbs are show and hide.
_Avoid_: Notebook switcher, agenda, drawer, rail, pin and unpin

**Put away**:
To leave an Open note, Open drawing or Open todo for the View it was opened from without closing it; it stays in the Tab list and is selected and focused in that View.
_Avoid_: Dismiss, hide, minimise

**Close**:
To remove an Open note, Open drawing or Open todo from the Tab list.
_Avoid_: Put away, dismiss

**Launchbar**:
The bar across the top of the window, with the View icons, a divider, the Action icons, the Right sidebar's icon, and the Notebook's Avatar.
_Avoid_: Top bar, toolbar, title bar, header (and "launcher" for one of its icons)

**View icon**:
A Launchbar icon that switches to a View: the Explorer, Bookmarks or Search. The View icons sit left of the Launchbar's divider.
_Avoid_: Tab, nav icon, launcher

**Action icon**:
A Launchbar icon that runs a Command: New Note, New Drawing or New Todo. The Action icons sit right of the Launchbar's divider.
_Avoid_: Button, shortcut, launcher, Toolbar icon

**Launchbar order**:
The order of the View icons and of the Action icons, which a person can change. An icon moves only among the icons of its own kind and never crosses the divider. It is one of a Notebook's Settings.
_Avoid_: Layout, arrangement, icon position

**Toolbar**:
The vertical column of icons at the top right of the Editor or the Task list, each running a Command on the Open note or Open todo: the mode toggle and Toggle Bookmark.
_Avoid_: Action bar, note menu, Launchbar

**Pane**:
One of the window's columns. A window has one Pane, or two side by side when split, and each Pane shows its own View. Keys act on the focused Pane, marked by a short bar at its top.
_Avoid_: Split, column, panel

**Setting**:
A choice about how a Notebook looks or behaves, such as its Theme or Font size. Settings belong to a Notebook and travel with it; Neuron has no settings of its own.
_Avoid_: Preference, option, config

**Settings**:
The View that shows a Notebook's Settings and lets them be changed.
_Avoid_: Preferences, options

**Themes screen**:
The View that shows the colours of the Notebook's Theme and, for a Theme file, lets them be changed. A built-in Theme's are locked: shown, never changed, and it can be saved from there as a sample Theme file to edit. It shows in place of Settings, and calls each colour by a plain name, such as Faint text, never by its key in the file. It is the one View called a screen, since Themes alone would mean the Themes themselves.
_Avoid_: Theme editor, Themes View

**Theme**:
The set of colours a Notebook is shown in. Neuron has five built-in Themes, Carbon (the default), Pencil, Sapphire, Neon and Paper, and a Notebook can carry others as Theme files. Carbon, Pencil, Sapphire and Neon are dark; Paper is light. A Theme can also colour the code in a code block; of the built-in Themes only Neon does, and it is also the only one with an accent colour of its own, which draws its links and every edge. The Themes screen changes the colours of a Theme file; a built-in Theme never changes.
_Avoid_: Skin, colour scheme, palette

**Vibrant colours**:
Brighter colours a Theme can carry beside its own, shown over them while the Setting of the same name is on. They are for looks and never carry meaning. Every built-in Theme has some, and a Theme file can; a Theme with none looks the same either way. Not the Mac's vibrancy, the see-through window material, which Neuron never uses.
_Avoid_: Vibrancy, vivid mode, accent colours

**Appearance**:
Whether a Theme shows light or dark. It is the Theme's own, not a Setting: each built-in Theme has one, and only a Theme file with both a light and a dark list follows the Mac.
_Avoid_: Mode, colour mode, dark mode

**Interface font**:
The font of everything outside a Note's text: the Launchbar, the Explorer, the Command palette, Search and Settings.
_Avoid_: UI font, system font, base font

**Text font**:
The font of a Note's Title and body, in both modes and in the Peek.
_Avoid_: Font (alone), editor font, body font

**Monospace font**:
The font of code blocks, inline code and raw tables in a Note.
_Avoid_: Code font, fixed-width font

**Font size**:
The size of a Note's text. It does not change the rest of the window.
_Avoid_: Text size, editor size

**Zoom**:
How large the whole window is drawn, Note text included. The verbs are zoom in, zoom out and reset zoom.
_Avoid_: Scale, magnification, UI size

**Avatar**:
The one or two characters, or an emoji, that stand for a Notebook in the Launchbar and wherever Notebooks are listed. It defaults to the first letter of the Notebook's name.
_Avoid_: Icon, logo, badge

**Registered Notebook**:
A Notebook this Mac knows about and offers to switch to. Removing one forgets it on this Mac and leaves its folder untouched.
_Avoid_: Recent, known vault

**Onboarding**:
The two-step overlay that adds a Notebook, on first run and after: choose a folder and name the folders Neuron keeps Attachments, the Archive and the Trash in, then pick a Theme.
_Avoid_: Setup wizard, tour

### Versions of Neuron

**Release**:
A version of Neuron meant for everyone, with a plain number such as `1.47.0`. It is always made from the code of a **Pre-release**, and is published when the owner decides, not on a schedule. The verb for making one is promote.
_Avoid_: Stable, production build, final

**Pre-release**:
A version of Neuron published each Friday, or sooner by hand, for trying what the next **Release** will hold. Its number is that Release's with a date and a run number after it, such as `1.47.0-pre.20270115.12`.
_Avoid_: Nightly, beta, preview, weekly

### Inside Neuron

These name parts of the code, not things a person sees. They are here so the code, its tests and its issues use one word for each.

**Notebook index**:
What the main process knows about what one shown Notebook holds: the listing of Folders, Notes, Drawings and Todos (with which are online-only), the Link index, Search, and the hashes that tell Neuron's own writes from outside changes. Each save, move, outside change or reconcile goes to it once, and it reads a file at most once.
_Avoid_: Cache, store, model

**Link resolver**:
What turns a Link or Embed target into the Note, Drawing or Attachment it opens, built once from the paths of the Notebook and its Archive together. It never changes: a changed listing makes a new one.
_Avoid_: Link lookup, name index
