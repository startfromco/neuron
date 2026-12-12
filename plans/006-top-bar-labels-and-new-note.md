# Plan 006: Top bar: hover labels, a New Note button, creation split from Views, and the Notebook's name

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 3c1ec38..HEAD -- src/renderer/App.tsx DESIGN.md`
> Earlier plans touch `AddNotebook` (002, 003), the Pane's empty state (004) and DESIGN.md Buttons (002). Any change inside `<header className="relative z-20 …">` or to `BAR`/`ICON`/`hint`/`keyOf` is drift: compare it to the excerpts below, and on a mismatch, STOP.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: plans/002-real-buttons-and-design-rule.md (DESIGN.md Buttons wording it edits)
- **Category**: direction (UX)
- **Planned at**: commit `3c1ec38`, 2026-12-12

## Why this matters

The top bar is the only visible chrome: four unlabelled icons and a letter in a circle.

- A mouse user hovering an icon gets no label. The Shortcut hint appears only while ⌘ is held, which a new user doesn't know to do.
- "New Drawing" sits in the row of View switchers as if it were a View, while "New Note", the most common action, has no button at all.
- The Notebook's name appears only as one letter.

Each fix is small, and none adds a sidebar or toolbar (PRODUCT.md: "no chrome").

**Open question, which the product owner must confirm before Step 2:** DESIGN.md's Do's list (about line 305) says "**Do** add a Command before adding chrome; a new action gets a palette row and a Shortcut, not a button." New Note already is a Command (⌘N, with a palette row), so the button adds chrome for an action that already has its Command. That rule exists to keep the bar quiet. If the product owner hasn't approved the button (see `plans/README.md` → Open questions), do Steps 1, 3 and 4 only. Skip Step 2, leave out "New Note" from the Step 4 wording, and say so in your report.

**Lit state: keep it.** The current View is marked with a 2px ink bar, and that was a deliberate decision at commit `e24f95b` ("fix(launchbar): mark the on View with a bar under its icon instead of a filled box"). DESIGN.md still says "ink on highlight", so **DESIGN.md is what's stale**. This plan updates the doc, not the code.

## Current state

- `src/renderer/App.tsx:2-11`, lucide imports: `Archive, Paperclip, Search as SearchIcon, Shapes, SquareText, Star, Trash, X`.
- `App.tsx:119-123`:

```tsx
// Every icon is Lucide's, at one size and weight.
const ICON = { size: 16, strokeWidth: 1.5, 'aria-hidden': true } as const;
// A Launchbar icon, ink with a bar over it while its View is on; the window cannot be dragged by it.
const BAR =
  'relative text-graphite [-webkit-app-region:no-drag] aria-pressed:bg-transparent aria-pressed:after:absolute aria-pressed:after:inset-x-3 aria-pressed:after:-top-1 aria-pressed:after:h-0.5 aria-pressed:after:rounded-full aria-pressed:after:bg-ink';
```

- `App.tsx:856-879`: `format = useFormatForDisplay()`, `formatAria = useFormatForAria()`, `keyOf(name)` (the Command's Shortcut if it works now) and `hint(name, align)` (the ⌘-held key cap).
- `App.tsx:~991-1065`, the header. Each Toggle looks like this one; there are four: Favourites (`Star`), Explorer (`SquareText`), Search (`SearchIcon`) and New Drawing (`Shapes`):

```tsx
<Toggle
  aria-label="Explorer"
  aria-keyshortcuts={formatAria(keyOf('Explorer'))}
  size="bar"
  className={BAR}
  pressed={showing === null && !nav.search && !nav.settings && nav.base === 'explorer'}
  tabIndex={-1}
  onMouseDown={keepFocus}
  onClick={() => dispatch({ type: 'icon', view: 'explorer' })}
>
  <SquareText {...ICON} />
  {hint('Explorer')}
</Toggle>
...
<Toggle aria-label="New Drawing" ... pressed={drawing !== null} ... onClick={() => void newDrawing()}>
  <Shapes {...ICON} />
  {hint('New Drawing')}
</Toggle>
<Button
  type="button"
  // The Notebook's Avatar: a monochrome circle at the Launchbar's right end, as tall as the icons.
  className="absolute right-3 size-6 rounded-full bg-highlight text-pencil text-label font-[600] [-webkit-app-region:no-drag]"
  aria-label={`Notebook ${saved.name}`}
  aria-keyshortcuts={formatAria(keyOf('Switch Notebook'))}
  title={saved.name}
  tabIndex={-1}
  onMouseDown={keepFocus}
  onClick={(e) => { const { left, bottom } = e.currentTarget.getBoundingClientRect(); void window.neuron.notebookMenu({ x: Math.round(left), y: Math.round(bottom + 4) }); }}
>
  {settings.avatar || Array.from(saved.name)[0]?.toUpperCase()}
  {hint('Switch Notebook', 'right')}
</Button>
```

- Running a Command by name: `run(commands.find((c) => c.name === name)!)` (pattern at `App.tsx:1190`). The `'New Note'` Command is `Mod+N` (`src/renderer/commands.ts:181`).
- `Separator` is already imported from `@/components/ui/separator`. Check how it's used elsewhere with `grep -n "<Separator" src/renderer/*.tsx`.
- `lucide-react` exports `SquarePen` (checked in `node_modules/lucide-react/dist/lucide-react.d.ts`).
- DESIGN.md `### Buttons` → **Top bar** bullet reads: `…The current View is lit: ink on highlight.` The front matter has `top-bar-button-lit:` (about line 83).

## Commands you will need

| Purpose   | Command                                                                                                                                 | Expected on success                                |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Tests     | `pnpm test`                                                                                                                             | all pass (rerun once if one unrelated test flakes) |
| Typecheck | `pnpm typecheck`                                                                                                                        | exit 0                                             |
| Lint      | `pnpm lint`                                                                                                                             | exit 0                                             |
| Format    | `pnpm format` then `pnpm format:check`                                                                                                  | exit 0                                             |
| Visual    | `pnpm package && node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON bench/ui-shots.ts /tmp/neuron-ui-shots` | `03-explorer-light.png`, `03-explorer-dark.png`    |

## Scope

**In scope**: `src/renderer/App.tsx` (header, the lucide import and one helper), `DESIGN.md` (Top bar bullet and the `top-bar-button-lit` front matter).

**Out of scope**: `BAR`'s lit styling (keep the bar), the Tab list, the note Toolbar (`Toolbar.tsx`, plan 007), the notebook menu in the main process, and `commands.ts` (no new Commands: New Note already exists).

## Git workflow

Per `AGENTS.md`: work on a new branch off `main` (or the worktree branch you were given), never on `main` itself. Commit with strict Conventional Commits, ending each message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Don't merge or push. Suggested branch `top-bar`, commits `feat(launchbar): label icons on hover and add new note beside new drawing` and `docs(design): describe the launchbar's lit bar and its new note button`.

## Steps

### Step 1: A hover label helper

Next to `hint`, add:

```tsx
/** The hover label of a Launchbar button: its name, then its Shortcut when it has one that works. */
const tip = (name: string, label = name) => {
  const shortcut = keyOf(name);
  return shortcut ? `${label} (${format(shortcut, { separatorToken: '' }) as string})` : label;
};
```

Add `title={tip('Favourites')}`, `title={tip('Explorer')}`, `title={tip('Search')}` and `title={tip('New Drawing')}` to the four Toggles.

**Verify**: `pnpm typecheck` exits 0, and `grep -c "title={tip(" src/renderer/App.tsx` gives 4.

### Step 2: New Note, grouped with New Drawing

After the Search Toggle and before the New Drawing Toggle, insert a divider and a New Note button. It's a `Button`, not a `Toggle`, because it has no on state:

```tsx
<Separator orientation="vertical" className="h-4" />
<Button
  type="button"
  aria-label="New Note"
  aria-keyshortcuts={formatAria(keyOf('New Note'))}
  title={tip('New Note')}
  size="bar"
  className={BAR}
  tabIndex={-1}
  onMouseDown={keepFocus}
  onClick={() => run(commands.find((c) => c.name === 'New Note')!)}
>
  <SquarePen {...ICON} />
  {hint('New Note')}
</Button>
```

Add `SquarePen` to the lucide import (alphabetical order). If `Separator` takes different props (check its file in `src/renderer/components/ui/separator.tsx`), match them. It must be graphite or rule-coloured and 16px tall.

The header is `[-webkit-app-region:drag]`, and the Separator doesn't need `no-drag`.

**Verify**: `pnpm typecheck` exits 0. Then visual: `03-explorer-light.png` shows ★ ▢ 🔍 | ✎ ◇ in that order.

### Step 3: Notebook name beside the Avatar

Wrap the Avatar in a right-aligned group and move `absolute right-3` from the Button to the wrapper:

```tsx
<div className="absolute right-3 flex items-center gap-2">
  <span className="max-w-[160px] truncate text-small text-pencil" aria-hidden>
    {saved.name}
  </span>
  <Button … className="relative size-6 rounded-full bg-highlight text-pencil text-label font-[600] [-webkit-app-region:no-drag]" …>
    …unchanged…
  </Button>
</div>
```

`aria-hidden` on the span is there because the Button's `aria-label` already says `Notebook ${saved.name}`. Keep `relative` on the Button so its `hint(…, 'right')` key cap still positions against it. The wrapper must not be `no-drag`, so the name stays a drag handle like the rest of the bar.

**Verify**: hold ⌘ in a dev run (`pnpm dev <some folder>`) if you can. The Avatar's key cap must still hang right-aligned under the circle. In `03-explorer-light.png` the name appears left of the circle.

### Step 4: DESIGN.md

In `### Buttons` → **Top bar**, replace `The current View is lit: ink on highlight.` with: `The current View is lit: a 2px ink bar, full radius, inset 12px, 4px above the icon. Views first (Favourites, Explorer, Search), then a 16px rule divider, then the two make-new buttons (New Note, New Drawing). Every icon has a hover label: its name and Shortcut.` Add a bullet: `**Notebook name:** 13px pencil, left of the Avatar, 8px apart, cut with an ellipsis past 160px.` Update `top-bar-button-lit:` in the front matter so it no longer claims a highlight background. Describe the bar instead, for example `indicator: '2px {colors.ink} bar above'`, and keep the YAML valid.

**Verify**: `grep -n "ink on highlight" DESIGN.md` finds none.

### Step 5: Gates

**Verify**: `pnpm lint && pnpm format:check && pnpm test`, all exit 0.

## Test plan

No component test harness exists for `App.tsx`. Verification is the screenshots plus a dev-run check of hover labels: hover each icon and read the tooltip. `commands.test.ts` already guards the Command names. Don't add a new test file.

## Done criteria

- [ ] `grep -c "title={tip(" src/renderer/App.tsx` gives 5
- [ ] `03-explorer-light.png` shows the divider, New Note and the Notebook name
- [ ] `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm format:check` exit 0
- [ ] Only `src/renderer/App.tsx` and `DESIGN.md` changed
- [ ] `plans/README.md` status row updated

## STOP conditions

- The New Note button opens the Note somewhere different from ⌘N.
- The name span pushes into the centred icons at the minimum window width. Check `minWidth` in `src/main/main.ts` (`grep -n minWidth src/main/main.ts`). If it overlaps there, report it; don't shrink the icons.
- Someone has changed the lit bar back to a fill since `e24f95b`. Then DESIGN.md is right and this plan's Step 4 is wrong: report it.

## Maintenance notes

- `tip()` reads `keyOf`, so labels follow user-overridden Shortcuts from Settings automatically.
- New top-bar buttons must take a `title={tip(…)}`. A reviewer should check this.
