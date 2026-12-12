# Plan 010: Explorer rows — room at the bottom, a bolder chevron, aligned Sidelines, "N items"

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report. Do not improvise. When you are done, update this plan's status row
> in `plans/README.md`, unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 205a088..HEAD -- src/renderer/ExplorerView.tsx src/renderer/FavouritesView.tsx src/renderer/components/ui/item.tsx src/renderer/explorer.ts src/renderer/explorer.test.ts bench/ui-shots.ts DESIGN.md`
> Treat any change as drift. Compare it to the excerpts below, and if they don't match, STOP.

## Status

- **Priority**: P1 (the user reported it)
- **Effort**: S
- **Risk**: LOW (classes, one number, one pure helper, docs)
- **Depends on**: none. Plan 011 depends on this one.
- **Category**: UI/UX
- **Planned at**: commit `205a088`, 2026-12-12

## Why this matters

The user reviewed the Explorer (the View listing the whole Notebook as a tree) and reported four problems. All four were confirmed by measuring the packaged app.

1. **The last rows sit against the window's bottom edge.** Scrolled to the end, the last row's bottom edge is 24px above the window's bottom edge. The list runs right down to the edge, which on macOS has rounded corners, so the last Note is hard to click. The cause is `paddingEnd: 24` on the virtualiser (`src/renderer/ExplorerView.tsx:183`). The Favourites View reuses the same list classes and has the same 24px (`py-6`).
2. **The Folder chevron is thin.** It is a 12px lucide icon with `strokeWidth={1.5}`. The user asked for a thicker `>`, as in Obsidian.
3. **The Sidelines (vertical nesting lines) don't line up with anything.** Measured in a Notebook `A/B/C/deep.md`, with the row's left edge at x 210:

   | Row (depth) | chevron centre x | Sideline left x | Title x |
   | ----------- | ---------------- | --------------- | ------- |
   | A (0)       | 232              | –               | 248     |
   | B (1)       | 256              | 225             | 272     |
   | C (2)       | 280              | 225, 249        | 296     |
   | deep (3)    | –                | 225, 249, 273   | 320     |

   Each Sideline sits **7px left of the chevron of the Folder it belongs to**. In Obsidian, the reference the user gave, each guide line runs straight down from its parent's chevron. The indent step is 24px. DESIGN.md says "every 18px", which is stale.

4. **A Folder row shows a bare number** ("108"). The user chose **"108 items"**, then "1 item", and lowercase "empty" for a Folder with nothing in it. These already match what VoiceOver reads for the row.

## Current state

`src/renderer/ExplorerView.tsx:46-53`, the Sidelines:

```tsx
// Deeper than the column allows, the Sidelines give way before the Title does.
const sidelines = (depth: number) => (
  <span className="sidelines flex self-stretch min-w-0 overflow-hidden -mr-1">
    {Array.from({ length: depth }, (_, d) => (
      <i key={d} className="flex-none w-[18px] ml-[5px] border-l border-l-rule" />
    ))}
  </span>
);
```

Each `<i>` takes 5 (margin) + 18 (width) + 1 (border) = **24px**. The row's content starts 10px in (`px-2.5`). At depth 0, the empty span, its `-mr-1` and the Item's `gap-2.5` place the chevron box at +6px. The 12px chevron box puts the chevron centre at +12px. The first Sideline's border sits at +5px, which is the 7px error.

`src/renderer/ExplorerView.tsx:177-184`, the virtualiser:

```tsx
const virtualizer = useVirtualizer({
  count: rows.length,
  getScrollElement: () => scroller.current,
  estimateSize: (i) => (emptyOpen(i) ? 2 * ROW : ROW),
  getItemKey: (i) => rows[i]!.item.path,
  paddingStart: 24,
  paddingEnd: 24,
});
```

(If the two middle lines differ, compare by `paddingStart`/`paddingEnd` only.)

The chevrons. There are three, all identical except the icon: `ExplorerView.tsx:241` (the New Folder draft row), `:305` and `:307`:

```tsx
                    <ChevronRight size={12} strokeWidth={1.5} />
...
                      <ChevronDown size={12} strokeWidth={1.5} />
                    ) : (
                      <ChevronRight size={12} strokeWidth={1.5} />
```

`ExplorerView.tsx:260-274` and `:335-337`, the count:

```tsx
          const count = item.kind === 'folder' ? item.children.length : 0;
          // VoiceOver reads the row by this, not as a bare number after the name.
          const spoken = [
            item.name,
            item.kind !== 'folder' && detailOf(item.path),
            action && i === index && action,
            item.kind === 'folder'
              ? count
                ? `${count} ${count === 1 ? 'item' : 'items'}`
                : 'empty'
              : `modified ${shortDate(item.modified)}`,
          ]
...
                <ItemDescription>
                  {item.kind === 'folder' ? count : shortDate(item.modified)}
                </ItemDescription>
```

`src/renderer/components/ui/item.tsx:21-29`. `ItemMedia` is used only by `ExplorerView.tsx`:

```tsx
// A 12px icon or chevron, centred on the text's line.
function ItemMedia({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <span
      data-slot="item-media"
      className={cn('flex-none flex items-center w-3 text-pencil', className)}
      {...props}
    />
  );
}
```

`src/renderer/FavouritesView.tsx:68`:

```tsx
      <div className={`${column} px-4 py-6`}>
```

`DESIGN.md:282-284`:

```md
- **Row:** 30px, 10px padding, 6px corners, Title in ink, date or count right-aligned in pencil.
- **Selected:** highlight fill. When the list loses focus the selection stays but steps back to code paper, as in a Mac list.
- **Depth:** Sidelines, 1px rule-coloured verticals every 18px, show nesting; they give way before the Title does.
```

Pure Explorer helpers live in `src/renderer/explorer.ts` and are tested in `src/renderer/explorer.test.ts`. That test file imports named helpers from `./explorer`, and each test is a flat `test('…sentence…', () => {...})`. Example from `explorer.test.ts:136`:

```ts
test('revealing a row unfolds the Folders above it, and changes nothing when they are unfolded', () => {
```

## Commands you will need

- `pnpm install` (once per fresh worktree)
- `pnpm test`: Vitest. 40 files, 468 tests at `205a088`.
- `pnpm typecheck` and `pnpm lint`: both clean at `205a088`.
- `pnpm exec oxfmt --check <files you changed>`. Run this, not `pnpm format:check`, which fails on main because of an unrelated `.github/workflows/codeql.yml`.
- `pnpm package`, then `node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON bench/ui-shots.ts <dir>`. This packages the app and photographs it into `<dir>`. It takes a few minutes.

## Scope

**In scope**:

- `src/renderer/ExplorerView.tsx`
- `src/renderer/FavouritesView.tsx` (one class)
- `src/renderer/components/ui/item.tsx` (`ItemMedia` width and comment)
- `src/renderer/explorer.ts` and `src/renderer/explorer.test.ts` (one helper and its test)
- `bench/ui-shots.ts` (one nested-Folders shot with an alignment check)
- `DESIGN.md` (two bullets)

**Out of scope**:

- Any Explorer header or buttons. That is plan 011.
- Row height (30px), colours, the Title, dates.
- The Command palette and Search lists. They don't use `Item`.
- `docs/spec.md`. Its §8 already says "item count for a Folder", which stays true.

## Git workflow

Branch `feat/explorer-rows-polish` off `main`. Use Conventional Commits, for example `feat(explorer): room below the last row, bolder chevron, aligned sidelines`, with the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Don't merge.

## Steps

### Step 1: Room below the last row

- In `ExplorerView.tsx`, set `paddingEnd: 96`, about three rows. Leave `paddingStart: 24` unchanged. Put a one-line comment above `paddingEnd`: `// Room below the last row, clear of the window's rounded bottom edge.`
- In `FavouritesView.tsx:68`, change `py-6` to `pt-6 pb-24`.

Verify: `grep -n "paddingEnd: 96" src/renderer/ExplorerView.tsx` prints one line, and `grep -n "pt-6 pb-24" src/renderer/FavouritesView.tsx` prints one line.

### Step 2: A bolder chevron

- Change all three chevrons to `size={14} strokeWidth={2}`.
- In `item.tsx`, change `ItemMedia`'s `w-3` to `w-3.5`, and its comment to `// A 14px icon or chevron, centred on the text's line.`

Verify: `grep -c "size={14} strokeWidth={2}" src/renderer/ExplorerView.tsx` prints `3`, and `grep -c "strokeWidth={1.5}" src/renderer/ExplorerView.tsx` prints `0`.

### Step 3: Sidelines under the parent's chevron

With the 14px chevron box, the chevron centre at depth 0 is +6 + 7 = **+13px** from the row's content start, and each level adds 24px. Each Sideline must keep its 24px step and move its line to +13.

Change the `<i>` classes from `w-[18px] ml-[5px]` to `w-[10px] ml-[13px]`. That gives 13 + 10 + 1 border = 24 per level, and line k's left edge at +13 + 24k, which is exactly under the depth-k chevron's centre. Replace the comment above `sidelines` with:

```tsx
// One 24px step per level, each line under the centre of its parent Folder's chevron (ItemMedia is 14px).
// Deeper than the column allows, the Sidelines give way before the Title does.
```

The step stays 24px, so Titles don't move apart from the 2px the wider chevron box adds.

Verify: `grep -n "w-\[10px\] ml-\[13px\]" src/renderer/ExplorerView.tsx` prints one line. Step 6 checks the result on screen.

### Step 4: "N items"

In `src/renderer/explorer.ts`, add this and export it:

```ts
/** A Folder's count as its row shows and VoiceOver reads it: "3 items", "1 item", "empty". */
export const itemCount = (n: number) => (n === 0 ? 'empty' : n === 1 ? '1 item' : `${n} items`);
```

In `ExplorerView.tsx`, import it with the other `./explorer` imports. Use it in both places:

- In `spoken`, replace the nested ternary with `item.kind === 'folder' ? itemCount(count) : \`modified ${shortDate(item.modified)}\``. Delete the "VoiceOver reads the row by this…" comment only if it no longer makes sense. It still does, so keep it.
- In the `ItemDescription`, use `{item.kind === 'folder' ? itemCount(count) : shortDate(item.modified)}`.

In `explorer.test.ts`, add `itemCount` to the import list and add:

```ts
test('a Folder counts its items in words', () => {
  expect([0, 1, 2, 108].map(itemCount)).toEqual(['empty', '1 item', '2 items', '108 items']);
});
```

Verify: `pnpm exec vitest run src/renderer/explorer.test.ts` passes, including the new test.

### Step 5: DESIGN.md

Replace the two bullets at `DESIGN.md:282` and `:284` with:

```md
- **Row:** 30px, 10px padding, 6px corners, Title in ink; right-aligned in pencil, a Note's date or a Folder's item count in words ("3 items", "1 item", "empty"). Folders carry a 14px chevron, stroke 2. The list leaves 96px below its last row.
```

```md
- **Depth:** Sidelines, 1px rule-coloured verticals 24px apart, each straight down from the centre of its parent Folder's chevron; they give way before the Title does.
```

Verify: `grep -n "every 18px" DESIGN.md` prints nothing.

### Step 6: Prove it on screen

In `bench/ui-shots.ts`, inside the `for (const appearance …)` loop and only for `light`, add a nested-Folders shot with an alignment check. Put it after the `07-settings` shot and before `a.close()`. It must not change shots 03–07.

1. Where the loop writes the Notebook, also write `A/B/C/deep.md`. Use `mkdirSync(join(dir, 'A', 'B', 'C'), { recursive: true })` and `writeFileSync(join(dir, 'A', 'B', 'C', 'deep.md'), '# Deep\n')`. Writing it before launch is fine: the Folders start folded, so shot 03 gains only one folded "A" row. That is acceptable.
2. After `07-settings`, when `appearance === 'light'`:
   - press Escape;
   - send `a.key('E', { meta: true, shift: true })`;
   - unfold A, B and C by double-clicking each row. Use the probe snippet below, with a `sleep(300)` after each;
   - take `a.shot('08-explorer-nesting')`;
   - evaluate the check. If it isn't `true`, `throw new Error(...)` with the returned value.

```ts
for (const name of ['A', 'B', 'C']) {
  await a.evaluate(
    `[...document.querySelectorAll('[role=treeitem]')].find(e => e.querySelector('[data-slot=item-title]')?.textContent === ${JSON.stringify(name)})?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`,
  );
  await sleep(300);
}
await a.shot('08-explorer-nesting');
// Each Sideline sits under its parent Folder's chevron: row k's chevron centre against line k of every deeper row.
const misaligned = await a.evaluate(`(() => {
  const rows = [...document.querySelectorAll('[role=treeitem]')];
  const chevron = {};
  for (const r of rows) { const s = r.querySelector('svg'); if (s) { const b = s.getBoundingClientRect(); chevron[r.getAttribute('aria-level')] = b.left + b.width / 2; } }
  const bad = [];
  for (const r of rows) [...r.querySelectorAll('.sidelines i')].forEach((line, k) => {
    const x = line.getBoundingClientRect().left + 0.5, want = chevron[String(k + 1)];
    if (want === undefined || Math.abs(x - want) > 1) bad.push([r.textContent, k, x, want]);
  });
  return JSON.stringify(bad);
})()`);
if (misaligned !== '[]') throw new Error(`Sidelines off their chevrons: ${misaligned}`);
```

`evaluate` returns the expression's value. Read the `launch` helper in the same file to confirm. If it wraps the value differently, adapt the comparison to match, without changing the check's logic.

Then run `pnpm package`, and then `node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON bench/ui-shots.ts /tmp/neuron-shots-010`. The expected result is that it exits 0 and writes `08-explorer-nesting.png`. Open that PNG and `03-explorer-light.png` and confirm the following by eye:

- the chevrons are visibly heavier;
- each line drops from the middle of its Folder's chevron;
- the Folder rows read "1 item" (A, B and C each hold one item; check this against the tree you wrote);
- scrolling isn't needed here. For the bottom room, the 96px end padding is checked by the grep in step 1. Optionally, evaluate `(() => { const s = document.querySelector('.explorer'); s.scrollTop = 1e6; const last = [...s.querySelectorAll('[role=treeitem]')].at(-1).getBoundingClientRect().bottom; return innerHeight - last; })()` on a long list. It should be ≥ 90.

## Test plan

- New: `explorer.test.ts`, "a Folder counts its items in words" (step 4).
- New: `08-explorer-nesting` and its Sideline alignment check in `bench/ui-shots.ts` (step 6). This is the guard for the geometry. A unit test can't measure layout.
- The existing suite must stay green.

## Done criteria

- `pnpm test` passes, with 469 tests, or more if main moved. Rerun once if a known wall-clock timing test fails, before treating it as a regression.
- `pnpm typecheck` and `pnpm lint` are clean.
- `pnpm exec oxfmt --check` passes on every changed file.
- `bench/ui-shots.ts` exits 0 with `08-explorer-nesting.png` written.
- `grep -n "every 18px\|strokeWidth={1.5}" DESIGN.md src/renderer/ExplorerView.tsx` prints nothing.
- The diff touches only the in-scope files.

## STOP conditions

- The alignment check fails after step 3, and changing only the `<i>` margin and width (keeping their sum at 23) can't bring every line within 1px. Report the measured numbers. Don't restructure the row.
- `ItemMedia` turns out to be used outside `ExplorerView.tsx` (`grep -rn ItemMedia src`).
- The step 6 harness edits change shots 03–07 beyond the one extra folded "A" row.

## Maintenance notes

- The Sideline offset (13px) is tied to three things: `ItemMedia`'s width (14px), the Item's `gap-2.5`, and the span's `-mr-1`. If any of these changes, the alignment check in `bench/ui-shots.ts` will catch it. Recompute the offset as 6 + width/2.
- `itemCount` is the one wording for a Folder's count. Reuse it anywhere else a Folder count shows.
