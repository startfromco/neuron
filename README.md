<p align="center">
  <img src="packaging/icon.svg" width="96" alt="Neuron's icon" />
</p>

<h1 align="center">Neuron</h1>

<p align="center">
  <strong>The Markdown notes app that never makes you wait.</strong><br />
  Local-first, keyboard-first, built for you and your AI agents. For the Mac.
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#fast-and-measured">Benchmarks</a> ·
  <a href="#for-developers">Develop</a>
</p>

---

Your notes are a plain folder of Markdown files. You write in Neuron; Claude Code or any other agent reads and writes the same files, and their changes appear in Neuron within about a second. No lock-in, no database you can't open, no AI bolted on.

## Why Neuron

- **Instant at 10,000 Notes.** Every action has a time budget, and a Release waits until the budgets pass on our reference Mac. [See the numbers.](#fast-and-measured)
- **Made to share with agents.** Saves are atomic, so an agent never reads a half-written Note. Outside changes show up on their own, and if you and an agent edit the same Note at once, neither version is lost.
- **Just files.** Notes are `.md`, Drawings are `.excalidraw`, Settings and Themes are JSON in the folder. Neuron changes only the lines it owns, and works side by side with Obsidian and Dropbox.
- **Keyboard first.** Every action is in the Command palette (⌘P), and most have a Shortcut you can rebind.
- **Calm.** Greys, Sapphire's quiet indigo, or Neon's navy and lime; one centred column, no toolbar, no banners.

## What's inside

- **Live preview editor.** Markdown marks appear only on the line you're editing. Tables, task lists, code, quotes and images render in place, and the Mac checks your spelling as you write.
- **Links that keep up.** `[[Title]]` Links, Embeds of images, PDFs and whole Notes. Rename or move a Note and every Link to it is rewritten.
- **Search as you type** across every Note, with phrases and `#tag` filters, and a live preview of the selected result.
- **Explorer.** The whole Notebook in one list: multi-select, drag and drop, right-click menu, file icons, one Undo for any batch.
- **Quick capture.** New Note (⌘N), New Drawing (⌥⌘N) and New Todo (⌃⌘N) sit in the Launchbar and open at the Notebook root at once, with nothing to name or place first. The file is written when you start; one left blank vanishes.
- **Drawings.** Excalidraw boards that live next to your Notes and link like them.
- **Todos.** Task lists of their own, beside your Notes: reorder by drag or ⌥↑ and ⌥↓, subtasks, attached files, due dates with a time and a repeat, and a Completed section that folds away. Found by Search, tagged, bookmarked, linked and embedded like a Note.
- **Split view, Tabs, Bookmarks, Archive and Trash**, all from the keyboard. Show the Left sidebar (⌥⌘←) to keep your Tabs beside your Notes.
- **Right sidebar** (⌥⌘→). Your last Notebooks one click away, a calendar, and every Task with a due date across your Todos, to complete from there.
- **Themes.** Carbon, Pencil, Sapphire, Neon and Paper built in; your own is thirteen colours in a JSON file, and up to eight more to light the edges of fields, fill chips and colour code. Turn on Vibrant colours for a livelier look: each built-in Theme has its own set, and yours can too. Change its colours in the file, or with a colour picker on the Themes screen, which also shows the built-in ones' colours and saves one as a sample file to start from.

## Fast, and measured

Every number below comes from the packaged app driving a generated Notebook of **10,000 Notes** (five of them 1 MB) on an Apple silicon Mac. Each Release waits as a draft until these checks pass there; anything more than 20% over budget fails them. Pre-releases are not held to them.

| Action                                             | Measured | Budget |
| -------------------------------------------------- | -------: | -----: |
| Launch to a usable Notebook                        |   457 ms | 800 ms |
| Open a Note                                        |    12 ms |  50 ms |
| Open a 1 MB Note                                   |    17 ms | 200 ms |
| Keystroke to screen in a 100 KB Note               |     4 ms |  16 ms |
| Cursor move or keystroke among 20 Links            |     1 ms |  16 ms |
| Save the Open note, to main's answer               |    18 ms |  50 ms |
| Frames dropped typing or scrolling                 |        0 |      0 |
| Search results, per keystroke                      |    17 ms |  50 ms |
| Command palette results, per keystroke             |     2 ms |  50 ms |
| Unfold a Folder                                    |     2 ms |  16 ms |
| Switch Tab                                         |     7 ms |  50 ms |
| Rename a Note 100 others link to, Links included   |    33 ms | 200 ms |
| Move 1,000 Notes at once, Links included           |   356 ms |    1 s |
| Archive 1,000 Notes at once                        |   355 ms |    1 s |
| Trash 1,000 Notes at once                          |   529 ms |    1 s |
| Restore 1,000 Notes from the Trash at once         |   725 ms |    1 s |
| Change a Setting, no Note read                     |     6 ms |  50 ms |
| An agent's change to a Note, to screen             |    17 ms | 100 ms |
| First open of a 10,000-Note folder, all searchable |    3.1 s |   10 s |

Measured December 2026 on Neuron's reference Mac. Run them yourself with `pnpm bench` ([how each is measured](bench/README.md)), and see [what we learned making it fast](docs/performance.md).

## Install

Neuron runs on Apple silicon Macs with macOS 13 Ventura or later.

```sh
brew install --cask startfromco/tap/neuron@pre
```

That is the newest version, whether a Pre-release, published each Friday, or a Release. Once the first Release is out, you can have Releases alone instead: `brew install --cask startfromco/tap/neuron`. A Mac has one or the other, with the same app data.

Open it and pick a folder: one that already has Notes, or an empty one to start fresh. Neuron writes nothing until you choose **Add Notebook**. To update, run `brew upgrade --cask neuron@pre` (or `neuron`); Neuron tells you in Settings when a new version is out.

## Upgrading

**To 1.0.0: the Theme sets light or dark.** The Appearance Setting is gone. A Notebook that was set to light now shows Paper; one set to dark or to follow the Mac shows Carbon. Pick another Theme in Settings or with the Switch theme Command.

**To 0.154.4: Favourites are now Bookmarks.** In your Notebook, change `favourite: true` to `bookmark: true` in each Note by hand (a find and replace across the folder does it). Until you do, those Notes are not listed in Bookmarks; the old line is kept as written.

## Shortcuts to start with

| Do this                   | Press  |
| ------------------------- | ------ |
| Find any Note or Command  | ⌘P     |
| Search inside every Note  | ⌘⇧P    |
| New Note                  | ⌘N     |
| New Drawing               | ⌥⌘N    |
| New Todo                  | ⌃⌘N    |
| Back out, one layer       | Esc    |
| Split view                | ⌘\\    |
| Show / hide Left sidebar  | ⌥⌘←    |
| Show / hide Right sidebar | ⌥⌘→    |
| Show every Shortcut       | hold ⌘ |

## For developers

Neuron is Electron, React 19, CodeMirror 6 and SQLite full-text search, written in TypeScript.

```sh
pnpm install
pnpm dev ~/Notes      # run with any folder of Markdown files
pnpm test             # Vitest
pnpm bench            # package the app and run the benchmarks above
```

You'll need Node.js 22.12 or later and pnpm. Start with these:

- [Architecture](docs/architecture.md): how the app fits together.
- [Spec](docs/spec.md): exactly how every feature behaves.
- [Glossary](GLOSSARY.md): the words the app and code use.
- [Decisions](docs/adr/): why Electron, why CodeMirror, and more.
- [Agent guide](AGENTS.md): commands, Git workflow and code rules.
- [Releasing](docs/release.md): how Pre-releases and Releases are made, and what to do when one goes wrong.

Issues and ideas go to [GitHub Issues](https://github.com/startfromco/neuron/issues). Work on a branch, use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/), and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm format:check` before you push.
