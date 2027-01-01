Neuron is a Markdown notes app for the Mac that never makes you wait. Your Notebook is a plain folder of files you own, with no account and no server. You write in Neuron, and Claude Code or any other agent can work in the same folder: there is no AI inside the app, and what an agent changes shows within about a second.

### Highlights

- **Instant at 10,000 Notes.** Opening, typing and Search each have a time budget, measured on the packaged app.
- **Live preview.** Markdown marks show only on the line you are editing; tables, code and images render in place.
- **Links that keep up.** Rename or move a Note and every Link to it is rewritten.
- **Safe to share with agents.** If you and an agent change the same Note at once, neither version is lost.
- **Keyboard first.** Every action is in the Command palette (⌘P), and most have a Shortcut.
- **Drawings and Todos.** Excalidraw boards and Todos with due dates sit beside your Notes.
- **Themes.** Five are built in, and your own is a JSON file in the Notebook.

### Install

Neuron needs an Apple silicon Mac with macOS 13 or later.

```sh
brew install --cask startfromco/tap/neuron@pre
```

That is the newest version, whether a Pre-release, published each Friday, or a Release. Once the first Release is out, you can have Releases alone instead: `brew install --cask startfromco/tap/neuron`. A Mac has one or the other.

Neuron is not signed with an Apple certificate yet. Installing it with Homebrew clears the mark that makes macOS refuse such an app. Then open it and pick a folder, one with Notes in it or an empty one.
