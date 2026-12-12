# Plan 011: Explorer header — New Note, New Folder, Expand all Folders, Collapse all Folders

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report. Do not improvise. When done, update the status row for this plan
> in `plans/README.md`, unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: this plan starts from a `main` that already contains plan 010. Run `git log --oneline -1 -- src/renderer/ExplorerView.tsx`. It must show plan 010's commit. If it does not, STOP: plan 010 isn't merged yet. Then run `git diff --stat 205a088..HEAD -- src/renderer/commands.ts src/renderer/commands.test.ts src/renderer/App.tsx src/renderer/Toolbar.tsx docs/spec.md`. Treat any change there as drift: compare it to the excerpts below, and if they don't match, STOP.

## Status

- **Priority**: P1 (user request)
- **Effort**: M
- **Risk**: MEDIUM (it changes the Explorer's root layout, which the main Explorer, the Archive, Trash and Attachments Views share)
- **Depends on**: 010 (both edit `ExplorerView.tsx`)
- **Category**: UI/UX, feature
- **Planned at**: commit `205a088`, 2026-12-12

## Why this matters

The user asked for a row of buttons at the top of the Explorer, like Obsidian's file explorer: **Create a note, Create a folder, Expand all, Collapse all**. The app has New Note (⌘N) and New Folder (⌘⇧N) Commands, but nothing on screen shows them. It has no way to unfold or fold every Folder at once. In a deep Notebook, the only way is one Folder at a time.

This is a product-owner decision that changes three DESIGN.md rules: "There is no … toolbar" (line 166), "a new action gets a palette row and a Shortcut, not a button" (line 320), and New Drawing being "the one make-new button" (line 266). Update them as step 6 describes. The earlier decision "no New Note button in the **top bar**" (`plans/README.md`) still stands. These buttons sit in the Explorer, not the top bar.

Repo rule (AGENTS.md): **every action is a Command** in `src/renderer/commands.ts`. That gives it a palette row, and a Shortcut if it has one. **Every control is a shadcn/ui component** from `src/renderer/components/ui`, so use the existing `Button`. Don't hand-roll a button.

## Current state

The Command type and helpers are in `src/renderer/commands.ts:105-106`:

```ts
const showing = (nav: Navigation) => nav.active !== null;
const onExplorer = (nav: Navigation) => !showing(nav) && !nav.search && !nav.settings;
```

`commands.ts:181-183`:

```ts
  { name: 'New Note', board: 'neuron', shortcut: 'Mod+N', run: (c) => c.newNote() },
  { name: 'New Folder', board: 'neuron', shortcut: 'Mod+Shift+N', run: (c) => c.newFolder() },
  { name: 'New Drawing', board: 'neuron', shortcut: 'Mod+Alt+N', run: (c) => c.newDrawing() },
```

`Context` (`commands.ts:33`) is the object a Command runs against. Its members are documented one per line, for example:

```ts
  /** A new Folder row where the user is working, its name ready to type. */
  newFolder: () => void;
```

`Context` has exactly two implementers: `src/renderer/App.tsx:776` (`const context: Context = {`) and `src/renderer/commands.test.ts:55`. Both must gain the new member, or typecheck fails.

`src/renderer/App.tsx` has these pieces:

- line 120: `const ICON = { size: 16, strokeWidth: 1.5, 'aria-hidden': true } as const;`
- line 263: `const [moved, setMoved] = useState<{ from: string; to: string } | null>(null);`. This is an existing "signal" state, passed down to every Explorer as a prop and handled in a `useLayoutEffect`. Copy its shape.
- line 851: `run` runs a Command:
  ```tsx
  const run = (c: Command) => {
    if (c.name !== 'Command palette') setPalette(false); // running a Command closes the palette
    c.run(context);
  };
  ```
- line 881: `tip` gives a hover label, the name plus the Shortcut when the Shortcut works now:
  ```tsx
  const tip = (name: string, label = name) => {
    const shortcut = keyOf(name);
    return shortcut ? `${label} (${format(shortcut, { separatorToken: '' }) as string})` : label;
  };
  ```
- line 1083: `{split.panes.map((p, i) => {`. One iteration per Pane. `split.focus` is the focused Pane's index (used at App.tsx ~786).
- lines 1136-1150: the main Explorer mount. The Archive, Trash and Attachments Views mount another `<Explorer key={p.base} …>` at ~1201. Those mounts must NOT get the header.
  ```tsx
  <Explorer
    tree={tree}
    saved={saved}
    selected={p.selected}
    onSelect={(path) => act({ type: 'select', path })}
    onOpen={(path) => act({ type: 'open', path })}
    covered={covered}
    focused={focused}
    draft={focused ? draft : null}
    onFolder={onFolder}
    renaming={focused ? renaming : null}
    onRename={onRename}
    onUnfolded={window.neuron.saveUnfolded}
    moved={moved}
  />
  ```

`src/renderer/Toolbar.tsx:18-21` has the app's icon-button hover style. It isn't exported yet:

```tsx
// The Tab list's hover, so the app has one.
// Pointer events stay on when disabled, so its title still shows.
const HOVER =
  'text-graphite enabled:hover:bg-code-paper enabled:hover:text-ink disabled:pointer-events-auto';
```

Toolbar renders its buttons as `<Button type="button" size="icon" className={HOVER} aria-label=… title=… onMouseDown={(e) => e.preventDefault()} onClick=…>`. `size="icon"` is a 28px square (`size-7 rounded-row`) in `components/ui/button.tsx`. The `preventDefault` keeps keyboard focus where it was.

`src/renderer/ExplorerView.tsx` (after plan 010) has these pieces:

- `unfolded` is local state: `const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(() => new Set(saved.unfolded));`.
- The `moved` signal is handled like this:
  ```tsx
  useLayoutEffect(() => {
    if (moved) setUnfolded((prev) => movedFolds(prev, moved.from, moved.to));
  }, [moved]);
  ```
- The root element is the scrolling tree:
  ```tsx
    <div
      ref={scroller}
      className={explorerList}
      role="tree"
      aria-label={label}
      tabIndex={0}
      inert={covered}
      aria-activedescendant={rows.length ? `row-${index}` : undefined}
      onKeyDown={onKeyDown}
    >
      <div className={column} style={{ height: virtualizer.getTotalSize() }}>
  ```
- `explorerList = 'explorer group/list h-full overflow-auto outline-none cursor-default select-none'` is shared with `FavouritesView.tsx`. The class `explorer` is a hook that `bench/budget.ts:500` queries (`.explorer input`). Keep `explorerList` and the class on the scroller unchanged.
- The virtualiser has `paddingStart: 24`.

Paths are Notebook-relative, separated by `/`. A top-level row has no `/`. `reveal(unfolded, path)` in `src/renderer/explorer.ts:47` shows the helper style:

```ts
export function reveal(unfolded: ReadonlySet<string>, path: string): ReadonlySet<string> {
  const above: string[] = [];
  for (let p = parentOf(path); p; p = parentOf(p)) if (!unfolded.has(p)) above.push(p);
  return above.length ? new Set([...unfolded, ...above]) : unfolded;
}
```

`explorer.test.ts` builds trees with `folder(path, ...children)` and `note(path)` (note adds `.md`), for example `folder('', folder('A', note('A/x')))`.

`commands.test.ts`: `perform(name, nav)` returns `null` when the Command's `when` refuses it. Otherwise it returns flags that the test `Context` set (`renamed`, `undone`, …). `threeTabs` is the Explorer with nothing showing (`base: 'explorer'`, `active: null`), and `showingB` has a Note showing. Example at `commands.test.ts:243`:

```ts
test('Rename works in the Explorer and the Editor; Undo only in the Explorer', () => {
  const searching = { ...threeTabs, search: true };
  expect(perform('Rename', threeTabs)?.renamed).toBe(true);
```

## Commands you will need

`pnpm install`, `pnpm test` (469 tests after plan 010), `pnpm typecheck`, `pnpm lint`, and `pnpm exec oxfmt --check <changed files>`. Don't run `pnpm format:check`: it fails on main because of an unrelated workflow file. You also need `pnpm package` plus `node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON bench/ui-shots.ts <dir>` for screenshots.

## Scope

**In scope**:

- `src/renderer/commands.ts`
- `src/renderer/commands.test.ts`
- `src/renderer/explorer.ts`
- `src/renderer/explorer.test.ts`
- `src/renderer/ExplorerView.tsx`
- `src/renderer/App.tsx`
- `src/renderer/Toolbar.tsx` (export `HOVER` only)
- `DESIGN.md`
- `docs/spec.md`

**Out of scope**:

- Favourites (no header).
- Archive, Trash and Attachments Views (no header).
- The top bar.
- New Shortcuts. The two new Commands have none.
- A sort control. The user's reference image showed one, but they didn't ask for it, and spec §8 says "No sort control".
- "Reveal active file". It was not asked for.

## Git workflow

Work on branch `feat/explorer-header` off `main` (after 010 is merged). Use Conventional Commits, for example `feat(explorer): header with new note, new folder, expand and collapse all`, ending with the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Don't merge.

## Steps

### Step 1: A pure `allFolders` helper

In `src/renderer/explorer.ts`, next to `reveal`, add and export:

```ts
/** Every Folder in the Notebook, at every depth: Expand all Folders unfolds these. */
export function allFolders(tree: Folder): Set<string> {
  const paths = new Set<string>();
  const walk = (folder: Folder) => {
    for (const item of folder.children)
      if (item.kind === 'folder') {
        paths.add(item.path);
        walk(item);
      }
  };
  walk(tree);
  return paths;
}
```

`Folder` is already imported in that file. If it isn't, import it the way `visibleRows` gets it. Then, in `explorer.test.ts`, add `allFolders` to the import list and add this test:

```ts
test('every Folder in the Notebook, at every depth, and no Notes', () => {
  const tree = folder('', folder('A', folder('A/B', note('A/B/x'))), note('y'), folder('C'));
  expect([...allFolders(tree)].sort()).toEqual(['A', 'A/B', 'C']);
});
```

Verify: `pnpm exec vitest run src/renderer/explorer.test.ts` passes.

### Step 2: Two Commands

In `commands.ts`, do two things:

- Add this member to `Context`, after `newFolder`:
  ```ts
  /** Unfolds every Folder in the focused Pane's Explorer (`true`), or folds them all (`false`). */
  foldAll: (open: boolean) => void;
  ```
- Add these entries right after `New Folder`. They have no `shortcut` and no `board`:
  ```ts
  {
    name: 'Expand all Folders',
    when: (nav) => onExplorer(nav) && nav.base === 'explorer',
    run: (c) => c.foldAll(true),
  },
  {
    name: 'Collapse all Folders',
    when: (nav) => onExplorer(nav) && nav.base === 'explorer',
    run: (c) => c.foldAll(false),
  },
  ```

In `commands.test.ts`, inside `perform`, do two things:

- Declare `let folding: boolean | undefined;` with the other flags, add `foldAll: (open) => (folding = open),` to the test `context`, and add `folding` to the returned object.
- Add this test:

```ts
test('Expand and Collapse all Folders act on the Explorer only, with no Shortcut', () => {
  expect(perform('Expand all Folders', threeTabs)?.folding).toBe(true);
  expect(perform('Collapse all Folders', threeTabs)?.folding).toBe(false);
  expect(perform('Expand all Folders', showingB)).toBeNull();
  expect(perform('Collapse all Folders', { ...threeTabs, search: true })).toBeNull();
  expect(perform('Collapse all Folders', { ...threeTabs, base: 'favourites' as const })).toBeNull();
  expect(named('Expand all Folders').shortcut).toBeUndefined();
  expect(named('Collapse all Folders').shortcut).toBeUndefined();
});
```

Verify: `pnpm exec vitest run src/renderer/commands.test.ts` passes. `pnpm typecheck` fails only in `App.tsx`, on the missing `foldAll`. Step 3 fixes that.

### Step 3: The fold signal, from App to the focused Pane's Explorer

In `App.tsx`:

1. Next to `moved` (line 263), add:
   ```tsx
   // Expand or Collapse all Folders, for the Explorer of one Pane; a fresh object each time it runs.
   const [fold, setFold] = useState<{ pane: number; open: boolean } | null>(null);
   ```
2. In `const context: Context = {`, after `newFolder,`, add `foldAll: (open) => setFold({ pane: split.focus, open }),`.
3. On the main `<Explorer` mount only (the one at ~1136, not the ~1201 one), add `fold={fold?.pane === i ? fold : null}`. Here `i` is the Pane index from `split.panes.map((p, i) =>`.

In `ExplorerView.tsx`:

1. Add this to `Props`:
   ```ts
   /** Expand or Collapse all Folders: unfold every Folder, or fold them all. */
   fold?: { open: boolean } | null;
   ```
   Destructure `fold` as well.
2. Import `allFolders` from `./explorer`.
3. After the `moved` effect, add the following. The ref stops a Pane that mounts later (a new Split) from replaying an old signal:
   ```tsx
   const seenFold = useRef(fold);
   useLayoutEffect(() => {
     if (!fold || fold === seenFold.current || !tree) return;
     seenFold.current = fold;
     setUnfolded(fold.open ? allFolders(tree) : new Set());
     // A selection inside a Folder would be hidden: it moves to its top-level Folder.
     if (!fold.open && selected?.includes('/')) onSelect(selected.split('/')[0]!);
   }, [fold, tree, selected, onSelect]);
   ```

Verify: `pnpm typecheck` is clean and `pnpm test` passes.

### Step 4: The header row in the Explorer

In `ExplorerView.tsx`:

1. Add this to `Props`:
   ```ts
   /** Buttons above the list; only the main Explorer has them, not the Archive, Trash or Attachments. */
   header?: ReactNode;
   ```
   Destructure it, and import `type ReactNode` from `react`.
2. Wrap the root as shown below. `inert` moves from the scroller to the wrapper, so it covers the header too. Everything else on the scroller stays the same (ref, role, aria-*, tabIndex, onKeyDown, `explorerList`). It only gains `flex-1 min-h-0` so that it fills the space under the header:
   ```tsx
   return (
     <div className="flex flex-col h-full" inert={covered}>
       {header && (
         <div
           role="toolbar"
           aria-label="Explorer"
           className={`${column} w-full flex-none flex items-center gap-1 px-4 pt-4`}
         >
           {header}
         </div>
       )}
       <div
         ref={scroller}
         className={`${explorerList} flex-1 min-h-0`}
         role="tree"
         aria-label={label}
         tabIndex={0}
         aria-activedescendant={rows.length ? `row-${index}` : undefined}
         onKeyDown={onKeyDown}
       >
         … unchanged …
       </div>
     </div>
   );
   ```
   The `px-4` puts the first button's left edge on the rows' left edge. The rows are `inset-x-4`.
3. Change the virtualiser to `paddingStart: header ? 8 : 24,` so that the first row sits just under the header.

### Step 5: The four buttons, built in App

1. In `Toolbar.tsx`, change `const HOVER =` to `export const HOVER =`. Change nothing else.
2. In `App.tsx`:
   - Add `FolderPlus`, `SquarePen`, `ChevronsUpDown` and `ChevronsDownUp` to the existing `lucide-react` import. All four exist in the installed lucide-react.
   - Import `{ HOVER }` from `./Toolbar`.
   - Import `Button` from `@/components/ui/button` if App does not already.
   - Near `tip`, add the following:
   ```tsx
   /** The Explorer header (DESIGN.md "Explorer header"): each button runs its Command. */
   const explorerHeader = (
     [
       ['New Note', SquarePen],
       ['New Folder', FolderPlus],
       ['Expand all Folders', ChevronsUpDown],
       ['Collapse all Folders', ChevronsDownUp],
     ] as const
   ).map(([name, Icon]) => (
     <Button
       key={name}
       type="button"
       size="icon"
       className={HOVER}
       aria-label={name}
       title={tip(name)}
       onMouseDown={(e) => e.preventDefault()} // focus stays in the list
       onClick={() => run(commands.find((c) => c.name === name)!)}
     >
       <Icon {...ICON} />
     </Button>
   ));
   ```
   - Pass `header={explorerHeader}` on the main `<Explorer` mount only.

Verify: `pnpm typecheck`, `pnpm lint` and `pnpm test` all pass. `grep -n "header=" src/renderer/App.tsx` prints exactly one line.

### Step 6: Docs

DESIGN.md has four edits:

- Line 166: change "There is no sidebar, no toolbar, no right-click menu and no banner." to "There is no sidebar, no right-click menu and no banner, and the only toolbars are the Note's icons and the Explorer header."
- Line 266, in the Top bar bullet: change "then New Drawing, the one make-new button (New Note is ⌘N and the palette, not chrome)" to "then New Drawing, the top bar's one make-new button (New Note and New Folder are in the Explorer header, not the top bar)".
- Line 320: change "**Do** add a Command before adding chrome; a new action gets a palette row and a Shortcut, not a button." to "**Do** add a Command before adding chrome; a new action gets a palette row and a Shortcut, and a button only where the product owner asked for one (the Explorer header)."
- Under "### Lists", after the Depth bullet, add:
  ```md
  - **Explorer header:** above the rows of the Explorer only (not Favourites or the Places): New Note, New Folder, Expand all Folders, Collapse all Folders as graphite 16px icons in 28px squares, 4px apart, the first on the rows' left edge. Hover fills code paper; each has a hover label of its name and Shortcut. Clicking one leaves focus in the list.
  ```

docs/spec.md has two edits:

- §8 (the "Explorer and Favourites" bullets, ~line 214): add after the first bullet:
  ```md
  - **Header**: four icons above the list run New Note, New Folder, Expand all Folders and Collapse all Folders. Collapse all Folders moves a selection inside a Folder to its top-level Folder. Favourites and the Places have no header.
  ```
- §12 table, after the `| New Folder | Command+Shift+N |` row, add:
  ```md
  | Expand all Folders | none |
  | Collapse all Folders | none |
  ```

Verify: `grep -n "Expand all Folders" DESIGN.md docs/spec.md` prints 3 lines.

### Step 7: Screenshots

Run `pnpm package`, then `node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON bench/ui-shots.ts /tmp/neuron-shots-011`. It must exit 0, including plan 010's Sideline check. In `03-explorer-light.png` and `03-explorer-dark.png`, check the following:

- four graphite icons in a row above the list;
- the first icon lines up with the rows' left edge;
- the first row starts just below the icons;
- nothing overlaps.

Then add a check to `bench/ui-shots.ts` (in scope for this step only). In the `light` block, before `08-explorer-nesting`'s unfolding:

- evaluate a click on `[aria-label="Collapse all Folders"]`;
- `sleep(300)`;
- assert that `document.querySelectorAll('[role=treeitem][aria-expanded=true]').length === 0`;
- then click `[aria-label="Expand all Folders"]`, `sleep(300)`, and assert that no `[aria-expanded=false]` rows remain.

Throw with the counts on failure. Leave the existing double-click unfolding for `08` as it is. After Collapse all it still works, because it unfolds A, B and C in order.

## Test plan

- `explorer.test.ts`: `allFolders` (step 1).
- `commands.test.ts`: the `when` and run of both new Commands, and that they have no Shortcut (step 2).
- `bench/ui-shots.ts`: header present, and Collapse/Expand all work in the packaged app (step 7).
- The existing suite stays green. Pay particular attention to `commands.test.ts` "names are unique and no two Commands share a Shortcut".

## Done criteria

- `pnpm test`, `pnpm typecheck` and `pnpm lint` all pass. Rerun once if a known wall-clock timing test fails.
- `pnpm exec oxfmt --check` passes on every changed file.
- `bench/ui-shots.ts` exits 0.
- `grep -c "header=" src/renderer/App.tsx` prints `1`.
- `grep -n "inert" src/renderer/ExplorerView.tsx` shows it on the wrapper only.
- The diff touches only in-scope files.

## STOP conditions

- Plan 010 is not on `main` (see the drift check).
- `Context` has an implementer other than `App.tsx` and `commands.test.ts`. Check with `grep -rn ": Context = {" src`.
- Wrapping the root breaks scrolling. For example, the last row can no longer be reached, or `bench/budget.ts`'s `.explorer input` lookup no longer matches. Report it. Don't restyle `explorerList`, which Favourites shares.
- In a Split, clicking the unfocused Pane's header acts on the other Pane. Its `onMouseDownCapture` should focus the Pane first. Report the behaviour rather than rewiring Pane focus.

## Maintenance notes

- The Command names say "Folders" so that the palette reads plainly. The spec's verb for one Folder is "unfold". If the product owner prefers "Unfold all Folders" / "Fold all Folders", rename the Commands, the button labels, the bench selectors and the docs together. A rename also changes the key in `.neuron/settings.json` Shortcut overrides, which is acceptable since these Commands have no default key.
- `fold` is a signal, like `moved`. Each run must create a fresh object, or the Explorer ignores it.
- Expand all Folders on the 10,000-Note test Notebook makes every row visible. The list is virtualised, so this should hold the spec's 16 ms unfold budget per frame. If `pnpm bench` flags it, `visibleRows` is the place to look.
