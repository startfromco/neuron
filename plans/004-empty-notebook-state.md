# Plan 004: Show an empty state with New Note in a Notebook that has no Notes

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 3c1ec38..HEAD -- src/renderer/App.tsx src/renderer/ExplorerView.tsx`
> Plans 002 and 003 touch only `AddNotebook` in `App.tsx`. Any change near the `<Explorer` element in the Pane is drift: compare it to the excerpt below, and on a mismatch, STOP.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: plans/002-real-buttons-and-design-rule.md (button variants)
- **Category**: direction (UX)
- **Planned at**: commit `3c1ec38`, 2026-12-12

## Why this matters

Someone who finishes Onboarding on an empty folder (the "start a new Notebook" path the welcome text invites) lands in a completely blank window. There are four unlabelled icons at the top and nothing else: no hint that ⌘N makes a Note or that ⌘P opens everything. The Explorer renders nothing when the tree is empty, as the packaged-app screenshot at this commit confirms. The archive, Trash and attachments Places already have a pattern for an empty View. The Explorer needs one too, with a way forward.

## Current state

- `src/renderer/App.tsx`, inside the Pane loop (about lines 1120–1160). The Explorer is followed by the Places' own empty-state pattern, **which is the exemplar to copy**:

```tsx
<Explorer
  tree={tree}
  saved={saved}
  selected={p.selected}
  ...
  covered={shows !== null || p.search || p.settings || p.base !== 'explorer'}
  focused={focused}
  draft={focused ? draft : null}
  ...
/>
{(p.base === 'archive' || p.base === 'trash' || p.base === 'attachments') && (
  <div className="absolute inset-0 bg-paper">
    {PLACE[p.base].tree?.children.length ? (
      <Explorer ... />
    ) : (
      <div className={`${column} px-4 py-6`}>
        <Item className={`${empty} justify-center`}>{PLACE[p.base].none}</Item>
      </div>
    )}
  </div>
)}
```

- `column` and `empty` come from `./ExplorerView` (`import { column, empty, Explorer } from './ExplorerView';`). `empty = 'text-pencil text-label'`.
- `tree` is `const [tree, setTree] = useState<Folder | null>(saved.tree);` (`App.tsx:198`). `Folder` has `children: Item[]` (`src/shared/notebook.ts`). The main process already drops dot-folders and the special folders from the tree (`src/main/notebook.ts:61`), so an empty Notebook has `tree.children.length === 0`.
- Running a Command by name already has a pattern at `App.tsx:1190`: `run(commands.find((c) => c.name === name)!)`. `run` is defined at `App.tsx:851`. The Commands are `'New Note'` (`Mod+N`) and `'Command palette'` (`Mod+P`) in `src/renderer/commands.ts:141,181`.
- Shortcut display: `format(shortcut, { separatorToken: '' })` with `format = useFormatForDisplay()` (`App.tsx:857`), and `keyOf(name)` returns a Command's shortcut when it works right now (`App.tsx:860`). `Kbd` is already imported from `@/components/ui/kbd`.
- After plan 002, `Button` accepts `variant="filled" | "bordered"` and `size="action"`.

## Commands you will need

| Purpose   | Command                                                                                                                                 | Expected on success                                |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Tests     | `pnpm test`                                                                                                                             | all pass (rerun once if one unrelated test flakes) |
| Typecheck | `pnpm typecheck`                                                                                                                        | exit 0                                             |
| Lint      | `pnpm lint`                                                                                                                             | exit 0                                             |
| Format    | `pnpm format` then `pnpm format:check`                                                                                                  | exit 0                                             |
| Visual    | `pnpm package && node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON bench/ui-shots.ts /tmp/neuron-ui-shots` | `02-empty-notebook.png`                            |

## Scope

**In scope**: `src/renderer/App.tsx` (one new block after `<Explorer …/>` in the Pane), `DESIGN.md` (one bullet).

**Out of scope**: `ExplorerView.tsx` (keep the empty state out of the Explorer so its keyboard model isn't touched), sample Notes (spec §17 says "No tour, no sample Notes"), and empty Favourites and Places (they already have copy).

## Git workflow

Per `AGENTS.md`: work on a new branch off `main` (or the worktree branch you were given), never on `main` itself. Commit with strict Conventional Commits, ending each message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Don't merge or push. Suggested branch `empty-notebook`, commit `feat(explorer): offer new note and the palette in an empty notebook`.

## Steps

### Step 1: Render the empty state

Directly after the `<Explorer … />` element (and before the Places block), add:

```tsx
{
  tree?.children.length === 0 &&
    !(shows !== null || p.search || p.settings || p.base !== 'explorer') &&
    !(focused && draft) && (
      <div className={`${column} px-4 py-16 flex flex-col items-center gap-3 text-center`}>
        <p className="m-0 text-title">No Notes yet</p>
        <p className="m-0 text-pencil">Notes you write here are Markdown files in this folder.</p>
        <p className="m-0 flex gap-2">
          <Button
            type="button"
            variant="filled"
            size="action"
            onClick={() => run(commands.find((c) => c.name === 'New Note')!)}
          >
            New Note
            {keyOf('New Note') && (
              <Kbd aria-hidden className="ml-2 bg-transparent border-paper text-paper">
                {format(keyOf('New Note')!, { separatorToken: '' }) as string}
              </Kbd>
            )}
          </Button>
          <Button
            type="button"
            variant="bordered"
            size="action"
            onClick={() => run(commands.find((c) => c.name === 'Command palette')!)}
          >
            All Commands
            {keyOf('Command palette') && (
              <Kbd aria-hidden className="ml-2">
                {format(keyOf('Command palette')!, { separatorToken: '' }) as string}
              </Kbd>
            )}
          </Button>
        </p>
      </div>
    );
}
```

The condition repeats the Explorer's `covered` expression. If it reads poorly, hoist `const covered = shows !== null || p.search || p.settings || p.base !== 'explorer';` above the `<Explorer>` and use it in both places. That's the only refactor allowed.

`draft` is a new Note or Folder being named in the Explorer. Hiding the empty state while a draft exists keeps it from covering that row.

**Verify**: `pnpm typecheck`, exit 0.

### Step 2: Check it in the real app

Run the visual command and open `02-empty-notebook.png`. You should see "No Notes yet", a filled "New Note ⌘N" button and a bordered "All Commands ⌘P" button, centred under the top bar. Then open `03-explorer-light.png`: the populated Notebook must **not** show the block.

**Verify**: `pnpm lint && pnpm format:check && pnpm test`, all exit 0.

### Step 3: DESIGN.md

Under `## Components`, near the other empty-state wording (search `grep -n -i "empty" DESIGN.md`), add one bullet: `**Empty Notebook:** a 30px title "No Notes yet", one pencil sentence, then New Note (filled) and All Commands (bordered), each showing its Shortcut. Gone as soon as there is one Note.`

**Verify**: `grep -n "No Notes yet" DESIGN.md` finds 1 match.

## Test plan

`App.tsx` has no component tests in this repo (tests are pure-function `*.test.ts`). Don't add a React test harness for this. The visual check in Step 2 and the e2e screenshot are the verification. If you want a guard, add to an existing source-reading test only if one already reads `App.tsx`. Check with `grep -ln "App.tsx" src/renderer/*.test.ts`, and add nothing if none does.

## Done criteria

- [ ] `02-empty-notebook.png` shows the block, and `03-explorer-light.png` doesn't
- [ ] `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm format:check` exit 0
- [ ] Only `src/renderer/App.tsx` and `DESIGN.md` changed
- [ ] `plans/README.md` status row updated

## STOP conditions

- `tree.children` is not empty for a freshly onboarded empty folder (for example the special folders show up in it). Report what it contains.
- Pressing New Note from the button opens the Note in a way that differs from ⌘N (for example the wrong Pane). Report it rather than calling `context.newNote` directly.
- The `Kbd` inside the filled button is unreadable. Drop the `Kbd` from the filled button only, and say so.

## Maintenance notes

- If New Note or Command palette is renamed in `commands.ts`, the `find(...)!` here throws at click time. A reviewer should grep for these names when commands are renamed.
- There is no New Note button in the top bar (product owner's decision; see plan 006), so this empty state is the only on-screen New Note.
