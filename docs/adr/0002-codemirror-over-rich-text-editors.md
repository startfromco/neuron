# CodeMirror 6 over a rich-text editor

The editor is CodeMirror 6, with the live preview built by hand as decorations over the markdown text. In CodeMirror the document is the markdown text, so a saved Note is exactly what was opened plus the user's edits. ProseMirror-based editors (Tiptap, Milkdown) and Lexical hold a rich-text tree and regenerate markdown on save, which rewrites lines the user never touched and breaks the rule that the file on disk, shared with Obsidian and outside agents, is the source of truth.

## Consequences

Nothing in the live preview comes for free: hidden markers, images, checkboxes, tables, frontmatter, links and embeds are all our code to write and maintain.
