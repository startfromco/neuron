# Neuron

A local-first Markdown notes app for macOS, for people and AI.

A Notebook is a plain folder of Markdown files. You work in it through Neuron; an outside agent (Claude Code and similar) works in it by reading and writing the same files. There is no AI inside the app. Neuron stays out of the agent's way and shows its changes within about a second.

- **Instant.** Every action has a numeric budget on a 10,000-Note Notebook, and the budgets gate each release.
- **Calm.** Monochrome, one centred column, no sidebar, no toolbar, no right-click menu, no banners.
- **Plain files.** Notes, Settings and Themes are files in the Notebook. Neuron changes only the lines it owns, and works beside Obsidian and Dropbox.
- **Keyboard first.** Every action is a Command in the Command palette, and most have a Shortcut.

## Contents

- [Documentation](#documentation)
- [Install](#install)
- [Using Neuron](#using-neuron)
- [The Notebook on disk](#the-notebook-on-disk)
- [Settings and Themes](#settings-and-themes)
- [Working with agents and sync](#working-with-agents-and-sync)
- [Keyboard Shortcuts](#keyboard-shortcuts)
- [Performance budgets](#performance-budgets)
- [Development](#development)
- [Project layout](#project-layout)
- [Releasing](#releasing)
- [Contributing](#contributing)

## Documentation

| Document                                 | What it holds                                                                                          |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [Architecture](docs/architecture.md)     | How the app is built: processes, IPC, where state lives, data flow, build and tests.                   |
| [Spec](docs/spec.md)                     | The source of truth for v1 behaviour, the later tier and what is left out.                             |
| [Glossary](GLOSSARY.md)                  | The fixed vocabulary (Notebook, Note, Title, Tag, Link, Embed, Tab, View …). UI copy uses these words. |
| [Decisions (ADRs)](docs/adr/)            | Why Electron over Tauri, CodeMirror over rich-text editors, and the Drawing decisions.                 |
| [Design system](DESIGN.md)               | Colours, type, layout, components, do's and don'ts.                                                    |
| [Product](PRODUCT.md)                    | Who it is for, positioning, principles, accessibility floor.                                           |
| [Releasing](docs/release.md)             | The Homebrew tap and the release command.                                                              |
| [Release checks](docs/release-checks.md) | The budget run and the manual checks before a release.                                                 |
| [Budget harness](bench/README.md)        | How each performance budget is measured.                                                               |
| [Agent guide](AGENTS.md)                 | Commands, Git workflow and code rules for coding agents.                                               |
| [Prototypes](prototypes/)                | The interaction prototypes the spec was built from (open the `.html` files in a browser).              |

Architecture decisions:

1. [Electron over Tauri](docs/adr/0001-electron-over-tauri.md)
2. [CodeMirror over rich-text editors](docs/adr/0002-codemirror-over-rich-text-editors.md)
3. [Links to Drawings carry the extension](docs/adr/0003-links-to-drawings-carry-the-extension.md)
4. [The trashed date lives inside the Drawing file](docs/adr/0004-trashed-date-inside-the-drawing-file.md)
5. [The Drawing board fills the window](docs/adr/0005-drawing-board-fills-the-window.md)

## Install

Requirements:

- An Apple silicon Mac.
- macOS 13 Ventura or later: the oldest version Electron 45 supports (`LSMinimumSystemVersion` 13.0 in the packaged app's `Info.plist`).

Neuron ships unsigned through a Homebrew tap. The cask removes the quarantine mark, so the app opens without Gatekeeper's warning.

```sh
brew install --cask startfromco/neuron/neuron
brew upgrade --cask neuron
```

Neuron cannot update itself while unsigned. It checks GitHub once at launch and shows a quiet "update available" line in Settings; **Check for updates** is a Command.

On first run, Onboarding asks for a folder: one with Notes, or an empty one to start a new Notebook. Nothing is written until you choose **Add Notebook**.

## Using Neuron

A short tour; [the spec](docs/spec.md) has every detail.

- **Launchbar.** Favourites, Explorer, Search and New Drawing, centred. The Notebook's Avatar on the right switches Notebook, adds one or opens Settings.
- **Explorer.** The whole Notebook as one list; Folders unfold in place. Arrow keys move and unfold, Enter opens, typing jumps to a Title.
- **Editor.** Live preview: Markdown marks show only on the cursor's line. Tables, task lists, code blocks, quotes, highlights and Embeds render in place. Command+E switches between Edit mode and Read mode.
- **Tab list.** Every opened Note or Drawing is a Tab. Hold ⌘ for 300 ms, or move the pointer to the window's left edge, to see it. Holding ⌘ also shows the Shortcut of everything on screen.
- **Esc** peels one layer at a time: the palette, then Search, then the Note, back to where you opened it.
- **Search** (Command+Shift+P). Every word must match, the last as a prefix; quotes for a phrase; `#tag` to filter. Results show in a Split with a read-only Peek of the selected Note.
- **Command palette** (Command+P). Note and Drawing Titles and Commands, fuzzily. Type `>` for Commands only.
- **Split** (Command+\\). Two Panes side by side, each with its own Explorer, Editor and Search.
- **Links.** `[[Title]]`, `[[Folder/Title]]`, `[[Title|shown text]]`, `[[Title#Heading]]`. Renaming or moving a Note inside Neuron rewrites every Link to it.
- **Embeds.** `![[image.png]]`, `![[image.png|300]]`, `![[file.pdf]]`, and `![[Title]]` on its own line to show a whole Note in place. Pasted images go to the attachment folder.
- **Drawings.** `.excalidraw` files open on the Drawing board, which fills the window. Link to one with `[[Plan.excalidraw]]`.
- **Archive and Trash.** Both mirror the Note's Folder path. Trashed items are deleted after `trashRetentionDays` (default 30) to the macOS Trash. Command+Z in the Explorer undoes the last rename, move, archive or trash.

## The Notebook on disk

Adding a folder as a Notebook creates whichever of these are missing and changes nothing else:

| Path                    | Holds                                                                      |
| ----------------------- | -------------------------------------------------------------------------- |
| `.neuron/settings.json` | the Notebook's Settings                                                    |
| `.neuron/themes/`       | Theme files                                                                |
| `.attachment/`          | Attachments (name is a Setting; read from Obsidian's setting when present) |
| `.archive/`             | archived Notes and Drawings                                                |
| `.trash/`               | trashed Notes and Drawings                                                 |

Every other dot folder (`.git`, `.obsidian`) is ignored and never indexed.

**Notes** are `.md` files. The Title is the filename. Neuron owns four Frontmatter Properties and writes nothing else:

```yaml
---
created: 2026-12-06T14:30:15+00:00
tags:
  - work
favourite: true
trashed: 2026-12-10T09:00:00+00:00
---
```

Frontmatter is added only when you add a Tag, favourite a Note or trash it. Unknown Properties are kept exactly as written.

**Drawings** are `.excalidraw` files in Excalidraw's own JSON, images inline.

**Kept on each Mac**, never synced, under `~/Library/Application Support/Neuron/`: the list of Registered Notebooks, each Notebook's open Tabs, unfolded Folders, split width and window bounds, and its Search index (disposable; rebuilt from the files).

## Settings and Themes

Every Setting is per Notebook and lives in `.neuron/settings.json`, to be edited in the Settings View, by hand or by an agent. Neuron applies a saved change at once and keeps keys it does not know. If the file is not valid JSON, Neuron runs on defaults, says so quietly, and never overwrites it.

Settings: `theme`, `appearance` (`system`, `light`, `dark`), the Interface, Text and Monospace fonts, Font size, quick font size adjustment, Zoom, editor width, Avatar, the attachment, archive and trash folder names, `trashRetentionDays` and `shortcuts`.

A Theme is twelve named colours (`canvas`, `surface`, `text`, `textMuted`, `textFaint`, `border`, `selection`, `focus`, `accent`, `codeBackground`, `searchMatch`, `error`), as a `light` list, a `dark` list or both, in `.neuron/themes/<name>.json`. Missing roles fall back to the stock Theme ([`src/shared/default-theme.json`](src/shared/default-theme.json)). There is no custom CSS. See [spec section 18](docs/spec.md#18-themes).

## Working with agents and sync

- **Atomic saves.** Each save writes a temp file and renames it into place, so an agent or Dropbox never sees a half-written Note.
- **Outside changes show within about a second**, with no refresh. A file counts as changed only when its contents differ.
- **No lost text.** If an Open note changes on disk while you have unsaved typing, the disk version keeps the name and your text is saved beside it as `Note (conflicted copy 2026-12-06).md`. Nothing is merged.
- **Autosave** one second after typing stops, and at once on switching Tab, Esc, leaving the window or quitting. Opening a Note never changes its file or date.
- **Dropbox** is supported, including online-only files (listed, opened on demand, left out of Search until downloaded). iCloud Drive is not supported in v1.
- **Obsidian** can have the same folder open: Links use the same `[[Title]]` form, Neuron reads its attachment folder setting, and `.obsidian` is left alone.

## Keyboard Shortcuts

The common ones. Every Command is in the palette; the full table is in [spec section 12](docs/spec.md#12-command-palette-and-shortcuts). Rebind any of them with the `shortcuts` Setting.

| Command                             | Shortcut                                       |
| ----------------------------------- | ---------------------------------------------- |
| Command palette                     | Command+P                                      |
| Search                              | Command+Shift+P                                |
| Explorer / Favourites               | Command+Shift+E / Command+Shift+D              |
| New Note / New Folder / New Drawing | Command+N / Command+Shift+N / Option+Command+N |
| Put away / Close                    | Esc / Command+W                                |
| Go to Tab 1 to 9                    | Command+1 to 9                                 |
| Next / previous Tab                 | Control+Tab / Control+Shift+Tab                |
| Read mode / Edit mode               | Command+E                                      |
| Favourite                           | Command+D                                      |
| Rename / Archive                    | Command+Shift+R / Command+Shift+A              |
| Trash (Explorer) / Undo (Explorer)  | Command+Backspace / Command+Z                  |
| Search in Note                      | Command+F                                      |
| Split / Switch Pane                 | Command+\\ / Command+Shift+\\                  |
| Settings / Switch Notebook          | Command+, / Command+O                          |
| Zoom in / out / reset               | Command+= / Command+- / Command+0              |

## Performance budgets

Measured on the packaged app with a 10,000-Note test Notebook on an M1 Pro. A release fails when a number misses by more than 20%. Excerpt; the full list is in [spec section 3](docs/spec.md#3-performance-budgets).

| What                                      | Budget |
| ----------------------------------------- | ------ |
| Warm launch to a usable Explorer          | 800 ms |
| Open a Note up to 100 KB                  | 50 ms  |
| Keystroke to screen in a 100 KB Note      | 16 ms  |
| Search and palette results per keystroke  | 50 ms  |
| Switch Tab, put away, switch View         | 50 ms  |
| First open of a Notebook: Search complete | 10 s   |
| Memory with 10 Open notes and a Drawing   | 400 MB |

## Development

Requirements: Node.js 22.12 or later, and pnpm at the version pinned in `packageManager`.

```sh
pnpm install          # also points Git at .githooks
pnpm dev ~/Notes      # run with a Notebook folder as the first argument
```

| Command                             | Does                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------ |
| `pnpm dev <folder>`                 | Electron Forge with Vite, hot reload in the renderer                     |
| `pnpm test`                         | Vitest; tests sit beside the code as `*.test.ts`                         |
| `pnpm lint`                         | Oxlint                                                                   |
| `pnpm typecheck`                    | TypeScript 7, `tsc --noEmit`                                             |
| `pnpm format` / `pnpm format:check` | Oxfmt, write or check                                                    |
| `pnpm package`                      | build `out/Neuron-darwin-arm64/Neuron.app`                               |
| `pnpm bench:notebook`               | write the 10,000-Note test Notebook to the OS temp dir                   |
| `pnpm bench`                        | package the app and run the budget checks                                |
| `pnpm bump`                         | set the version from Conventional Commits (run by the `post-merge` hook) |
| `pnpm release --dry-run`            | package, zip and print what a release would do                           |

The packaged app takes the Notebook folder the same way:

```sh
pnpm package
out/Neuron-darwin-arm64/Neuron.app/Contents/MacOS/Neuron ~/Notes
```

### Stack

Electron 45, React 19 on Vite, CodeMirror 6 with a hand-built live preview, SQLite FTS5 through `node:sqlite`, Excalidraw 0.18 (loaded lazily), TanStack Virtual and Hotkeys, shadcn/ui on Radix, Tailwind CSS 4, TypeScript 7, Oxlint, Oxfmt, Vitest, Electron Forge. Reasons in [spec section 2](docs/spec.md#2-stack) and the [ADRs](docs/adr/).

## Project layout

```
src/
  main/        Electron main process; the only code that touches files
  preload/     exposes window.neuron to the page
  renderer/    React UI; commands.ts is the Command registry
    components/ui/   shadcn/ui components, restyled to DESIGN.md
  shared/      types and pure rules used by both sides
bench/         performance budget harness and test Notebook generator
scripts/       version bump, release, Homebrew cask
packaging/     app icon and cask template
prototypes/    HTML interaction prototypes
docs/          spec, architecture, ADRs, release docs
```

See [Architecture](docs/architecture.md) for what each module owns and how they talk.

## Releasing

Releases are made on a Mac with one command that packages the app, publishes a GitHub Release with a zip, and updates the cask in the Homebrew tap. Every merge into `main` bumps the version by Conventional Commits. Step by step in [`docs/release.md`](docs/release.md); checks to run first in [`docs/release-checks.md`](docs/release-checks.md).

## Contributing

- Issues live in [GitHub Issues](https://github.com/startfromco/neuron/issues).
- Work on a branch off `main`; nothing merges into `main` until it is reviewed.
- Commits follow [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/): `type(scope): description`. The version bump reads them.
- Every action is a Command: add one entry to `commands` in [`src/renderer/commands.ts`](src/renderer/commands.ts) and it gets its Shortcut and a palette row.
- Every control is a shadcn/ui component, added with `pnpm dlx shadcn@latest add <component>` and restyled to [`DESIGN.md`](DESIGN.md).
- Use the words in [`GLOSSARY.md`](GLOSSARY.md), and check new behaviour against [the spec](docs/spec.md) and the [performance budgets](docs/spec.md#3-performance-budgets).
- Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm format:check` before you push.
