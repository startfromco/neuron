# Budget harness

Measures the packaged app against the budgets in `docs/spec.md` section 3. It runs before each release on the reference Mac, never on every commit (`npm test` runs only its unit tests).

```sh
npm run bench:notebook            # writes the test Notebook to <OS temp dir>/neuron-test-notebook
npm run bench                     # packages the app, runs every check, exits 1 if any FAIL
npm run bench -- ~/some/notebook  # either command takes another folder
```

The test Notebook (`test-notebook.ts`) is 10,000 Notes in nested Folders, with Links and Tags, a median of about 1 KB and five Notes of about 1 MB. It is the same on every run. Never commit it.

A check FAILs when its number misses the budget by more than 20%. Anything a check records (a true cold start, raw runs) is printed but never fails the run.

## Launch

The renderer calls `window.neuron.usable()` two frames after it has painted the Explorer. When `NEURON_BENCH=1` is set, main then prints `neuron:usable <ms since process start>` to stdout, and `launch()` in `budget.ts` reads it.

A true cold start needs the disk cache purged with `sudo purge`. The harness tries `sudo -n purge` and otherwise records the first launch, noting that it was not a true cold start.

## Unfold a Folder

`inPage()` launches the app with `--remote-debugging-port=0`, waits for `neuron:usable`, and evaluates a script in the window over the DevTools protocol. The unfold check clicks the top-level Folder with the most items, then times Right from the keydown until React has committed and the new rows are laid out (not painted), 15 times, and reports the median.

## Open a Note, switch Tab, put away

These checks first write the Tabs and selected row the app restores at launch (`tabs.json` under `~/Library/Application Support/Neuron`, through `explorerState`), then drive the window with `inPage()`. The Editor sets `data-note` on its host once a Note's text is in CodeMirror; a check times from the keydown until that holds and layout is done.

- **Open a Note up to 100 KB** and **Open a 1 MB Note**: the largest Note under each size is selected at launch; Enter opens it and Command+W closes it, 11 times. The test Notebook's largest Note under 100 KB is only about 5 KB.
- **Switch Tab** and **Put away**: two Tabs restored; Command+1 and Command+2 alternate, each followed by Esc to the Explorer focused, 15 times.

## Search

Main prints `neuron:indexed <ms since process start>` once the background index sync has finished; `launch(run, 'indexed')` waits for that signal instead of `neuron:usable`. The Search View sets `data-query` on `.search` when results for that query are on screen, and `data-indexing` while the index is still building.

- **Search results per keystroke**: the index is built first, so the timing does not include indexing. Command+Shift+F opens Search, then each prefix of `garden plan` and `quiet "summer market` is typed one character at a time and timed from the input event until its results are laid out. The check reports the median.
- **First open of a Notebook**: each run first deletes the Notebook's folder under `~/Library/Application Support/Neuron/Notebooks`, including its `search.db`. One check times process start to `neuron:usable`, the other process start to `neuron:indexed`.

## Adding a check

Append one entry to `checks` in `budget.ts`:

```ts
{ name: 'Open a 1 MB Note', budgetMs: 200, async measure({ app, notebook }) { return { ms } } },
```

`measure` launches the app however it needs (reuse `launch()`, drive the window with `inPage()`, or add a signal next to `neuron:usable`) and returns the measured ms.
