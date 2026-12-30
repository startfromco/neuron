# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

A macOS desktop app built on Electron (React 19 renderer), Apple silicon only, macOS 13 or later. The interface is web technology, and it should still follow Mac conventions: the menu bar, standard shortcuts and system appearance.

## Users

People who keep their notes in a folder that outside AI agents (Claude Code and similar) also read and write. They switch between writing and finding things in their own Notes and handing the same files to an agent. They need the app to stay out of the agent's way and to show the agent's changes as soon as they land. They expect a large Notebook (around 10,000 Notes), sync through Dropbox, and work from the keyboard.

## Product Purpose

Neuron is a local-first Markdown notes app for people and AI. A Notebook is a plain folder of Markdown files. The person works in it through Neuron, and an agent works in it by reading and writing the same files. There is no AI inside the app. Success means the person never waits on the app, never loses a line they or an agent wrote, and never has to translate between Neuron's view of the Notebook and what is on disk.

## Positioning

Three things together, with equal weight:

- **Instant.** Every action meets a numeric budget on a 10,000-Note Notebook (`docs/spec.md` section 3).
- **Calm.** Monochrome unless asked otherwise, and single-column, with next to no chrome: a Left and a Right sidebar, both hidden until asked for, no toolbar, no banners. The right-click menus are the Row menu on a list row, the Task menu in the Task list and the Mac's spelling suggestions.
- **Plain files that suit agents.** Notes, Settings (JSON) and Themes are files in the Notebook that an agent can edit as easily as the person can. Neuron changes only the lines it owns and picks up changes made outside it within about a second.

## Operating Context

- A Notebook folder synced by Dropbox. iCloud Drive is not supported in v1. The same folder may also be open in Obsidian.
- Outside agents add, change and remove Notes and Settings while Neuron is open. Saves are atomic, so an agent never sees a half-written Note.
- Keyboard first. Every action is a Command in the Command palette, and most have a Shortcut.
- The Explorer, the Editor and Search share one centred column, and only one shows at a time. A Split view is the one exception.
- The vocabulary is fixed in `GLOSSARY.md` (Notebook, Note, Title, Tag, Link, Embed, Tab, View and so on). UI copy uses those words and none of their listed alternatives.

## Capabilities and Constraints

- `docs/spec.md` is the source of truth for v1 behaviour, the later tier (section 20) and what is left out (section 21).
- No hue carries meaning in the UI. Five Themes are built in: Carbon (the default), Pencil, Sapphire, Neon and Paper; all are greys, Sapphire's cast indigo and Neon's navy, and Neon alone adds colour, lime edges and accents and coloured code, without relying on it. A person can turn on Vibrant colours, off by default, which lays a few brighter colours over the Theme for looks alone; they carry no meaning either. A Notebook's own Theme is a light list, a dark list or both, of thirteen colours and eight optional ones, for the edges of fields, for chips and for code, and vibrant colours of its own if it likes, kept in `.neuron/themes/`. There is no custom CSS.
- The only prompts are Empty Trash and quitting with a failed save.
- Performance budgets are release gates, so new UI must not cost frames or launch time.
- Left out: AI inside the app, plugins, accounts, a server or sync engine, other platforms, drag and drop, a backlinks panel and a property editor.

## Evidence on Hand

- Product spec: `docs/spec.md`. Glossary: `GLOSSARY.md`. Decisions: `docs/adr/`.
- Interaction prototypes in `prototypes/`: `editor-look-and-feel.html`, `explorer-layout.html`, `navigation-model.html`, `split-view.html` and `tables-and-embeds.html`.
- Performance harness and budgets: `bench/`.
- None yet: users, testimonials, published benchmarks, pricing or a public site. Do not invent any of these.

## Product Principles

1. Never make the person wait. A design that misses a budget is wrong, however it looks.
2. The files are the product. Show the Notebook as it is on disk, and change only what Neuron owns.
3. Treat the agent as a co-author. Changes made outside Neuron appear quietly and are never treated as errors.
4. Calm means fewer things on screen, not smaller ones. Add a Command before adding chrome.
5. Everything works from the keyboard.

## Accessibility & Inclusion

- WCAG 2.2 AA is the floor, including text and focus contrast in every Theme Neuron ships, light or dark.
- Every View (Explorer, Bookmarks, Search, Editor, Command palette, Settings, Onboarding) must work with VoiceOver.
- Full keyboard access follows from the Command model. Respect macOS Reduce Motion and Increase Contrast.
