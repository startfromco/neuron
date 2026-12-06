# Neuron

Neuron is a macOS, local-first markdown notes app. This glossary fixes the one word for each concept in the product.

## Language

### Vault and its contents

**Vault**:
The one top-level folder Neuron opens in a window; everything the app shows lives inside it.
_Avoid_: Notebook, workspace, library

**Folder**:
A directory inside a Vault that holds Notes and other Folders, and appears in the Explorer.
_Avoid_: Directory, group, collection

**Note**:
One markdown file in a Vault. "File" is used only when talking about what is on disk.
_Avoid_: Page, document, doc, file

**Title**:
A Note's name, which is its filename without the extension.
_Avoid_: Name, heading

**Attachment**:
A non-markdown file, such as an image or PDF, kept in a Vault so Notes can show it.
_Avoid_: Asset, media, upload

### Inside a note

**Frontmatter**:
The metadata block at the top of a Note's file, hidden when the Note is shown.
_Avoid_: Metadata, header, YAML

**Property**:
One named entry in a Note's Frontmatter, such as created, modified or author.
_Avoid_: Field, attribute, key

**Tag**:
A label on a Note, used to group Notes across Folders.
_Avoid_: Label, category, keyword

**Link**:
A reference from one Note to another, written `[[Title]]`.
_Avoid_: Wikilink, backlink, reference

**Embed**:
Another Note or an Attachment shown inline inside a Note, written `![[...]]`.
_Avoid_: Transclusion, include

### States of a note

**Favourite**:
A Note the user has marked to keep within reach. The verbs are favourite and unfavourite; only Notes can be Favourites.
_Avoid_: Star, starred, pin, bookmark

**Archive**:
Where Notes go to be out of the way but kept indefinitely. An archived Note remembers its Folder path, so unarchiving puts it back where it was. The verbs are archive and unarchive.
_Avoid_: Hide, stash

**Trash**:
Where Notes wait for deletion until the retention period ends. A trashed Note remembers its Folder path, so restoring puts it back where it was. The verbs are trash and restore.
_Avoid_: Bin, recycle bin, deleted items

**Delete**:
Permanent removal of a Note, which happens only when the Trash is emptied or the retention period ends.
_Avoid_: Remove, erase (and "delete" as a synonym for trash)

### Window and navigation

**View**:
One of the three full-window screens reached from the top bar: Favourites, Explorer and Search. A View is never a Note.
_Avoid_: Screen, page, tab

**Explorer**:
The View that browses a Vault's Folders and Notes; the default View.
_Avoid_: Sidebar, file tree, browser

**Search**:
The View that finds Notes by their contents.
_Avoid_: Find, global search

**Command palette**:
The overlay that jumps to a Note by Title and runs commands.
_Avoid_: Command centre, quick switcher, launcher

**Editor**:
What shows an open Note, on top of a View, in either mode.
_Avoid_: Preview, reader, canvas

**Edit mode**:
The state of an open Note in which it can be changed.
_Avoid_: Write mode, source mode

**Read mode**:
The state of an open Note in which it renders the same but cannot be changed.
_Avoid_: Read-only mode, preview, view mode

**Open note**:
A Note currently held open in the window, switchable by number. There is no visible strip of them.
_Avoid_: Tab, buffer

**Pane**:
One side of the Editor when it is split; there are at most two.
_Avoid_: Split, column, panel
