# Plan 007: Settings polish (Theme picker, Editor width unit, readable Shortcuts) and two small UI bugs

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 3c1ec38..HEAD -- src/renderer/SettingsView.tsx src/renderer/PaletteView.tsx src/renderer/Toolbar.tsx`
> None of the earlier plans touch these files. Any change is drift: compare it to the excerpts below, and on a mismatch, STOP. In `App.tsx` you only touch the `<SettingsView …>` props.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none (can run in parallel with 002–006, but it shares `App.tsx`, so land it after them to avoid conflicts)
- **Category**: direction (UX) + correctness
- **Planned at**: commit `3c1ec38`, 2026-12-12

## Why this matters

Five small things make the app feel unfinished. They are all still present at `3c1ec38`, after the Settings rework (zoom, a font section with a size slider, a shortcut filter, problem rows):

1. In Settings, **Theme is a free-text field**. You have to know the exact file name in `.neuron/themes/`, even though the app already lists the available Themes for the palette's "Switch theme".
2. **Editor width has no unit.** (Zoom already says "(%)" and the font size slider already shows "px", so Editor width is the odd one out.)
3. **Shortcuts show only in raw file form** (`Mod+Shift+E`), with no Mac rendering beside them. The guidance line under the heading already exists; don't add another.
4. The **Command palette shows `Search Notes for ''`** when the query is empty (or just `>`).
5. The note Toolbar's **Copy Path button uses the Share icon**, which promises a share sheet it doesn't open.

## Current state

- `src/renderer/SettingsView.tsx`:
  - `Props` (lines 39-49): `loaded`, `commands`, `themeProblem`, `update`, `onSave`, `onClose`. `SettingsView` destructures them at line 260.
  - `Problem` (lines 60-71) is an always-present `<output id=…>` that shows a row's error in error ink.
  - `Field` (lines 74-105) takes `{ id, label, value, placeholder?, problem?, onCommit }`. It renders a `Label` row with an `Input` that commits on blur, and then `<Problem id={`${props.id}-problem`} …/>`.
  - `problemOf(key)` (line 309) gives a row's problem text. `text(key)` (line 316) is `(value) => commit(key, value)`.
  - The Look section (lines ~386-458), abridged:

```tsx
<Label className={ROW}>
  <span>Appearance</span>
  <NativeSelect value={s.appearance} onChange={(e) => onSave({ appearance: e.currentTarget.value as Settings['appearance'] })}>
    <option value="system">System</option>
    <option value="light">Light</option>
    <option value="dark">Dark</option>
  </NativeSelect>
</Label>
<Problem id="appearance-problem" message={problemOf('appearance')} />
<Field id="theme" label="Theme" value={s.theme} problem={problemOf('theme')} onCommit={text('theme')} />
{themeProblem && ( <p className="text-pencil">…There’s no .neuron/themes/${s.theme}.json…</p> )}
<Field id="editorWidth" label="Editor width" value={s.editorWidth} problem={problemOf('editorWidth')} onCommit={number('editorWidth')} />
<div className={ROW}>
  <Label htmlFor="zoom">Zoom (%)</Label>
  …
```

  - The Shortcuts section (lines ~533-575) has a guidance `<p>` ("Write a key as Mod+Shift+E: Mod is ⌘, and Alt is ⌥. …"), a filter `Input`, a count `<output>`, and then:

```tsx
{shown.map((c) => (
  <Field
    key={c.name}
    id={`shortcut-${c.name}`}
    label={c.name}
    // The file's own form, so what is typed here is what the file holds.
    value={typeof c.shortcut === 'string' ? c.shortcut : ''}
    placeholder="None"
    onCommit={(key) => { … onSave({ shortcuts }); }}
  />
))}
```

- `src/renderer/App.tsx:283-297`. The Theme list already exists:

```tsx
const themeNames = Object.keys(themes).filter((name) => name !== DEFAULT).sort();
const choices: Record<Look, { label: string; value: string }[]> = {
  appearance: [ … ],
  theme: [DEFAULT, ...themeNames].map((value) => ({ label: value === DEFAULT ? 'Default' : value, value })),
};
```

`App.tsx:1226-1233` renders `<SettingsView loaded={loaded} commands={commands} themeProblem={themeProblem} update={update} onSave={saveSettings} onClose={closeSettings} />`.

- Shortcut display elsewhere: `import { useFormatForDisplay } from '@tanstack/react-hotkeys';`, then `const format = useFormatForDisplay();`, then `format(shortcut, { separatorToken: '' }) as string` inside a `<Kbd>` from `@/components/ui/kbd`. See `App.tsx:12, 857, 869` and `PaletteView.tsx:1, 83, 193`.
- `src/renderer/PaletteView.tsx:206`: `<span className={`truncate ${dim}`}>Search Notes for '{row.text}'</span>`.
- `src/renderer/Toolbar.tsx:1` imports `{ BookOpen, Check, Copy, Pencil, Share, Star }` from `lucide-react`, and line 83 is `{button('Copy Path', 'Copy Path', <Share {...ICON} />)}`. `Share` is used nowhere else in the file. `lucide-react` exports `Link`.

## Commands you will need

| Purpose   | Command                                                                                                                                 | Expected on success                                |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Tests     | `pnpm test`                                                                                                                             | all pass (rerun once if one unrelated test flakes) |
| Typecheck | `pnpm typecheck`                                                                                                                        | exit 0                                             |
| Lint      | `pnpm lint`                                                                                                                             | exit 0                                             |
| Format    | `pnpm format` then `pnpm format:check`                                                                                                  | exit 0                                             |
| Visual    | `pnpm package && node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON bench/ui-shots.ts /tmp/neuron-ui-shots` | `05-palette-light.png`, `07-settings-light.png`    |

## Scope

**In scope**: `src/renderer/SettingsView.tsx`, `src/renderer/App.tsx` (the `<SettingsView>` props only), `src/renderer/PaletteView.tsx` (line ~206 only), `src/renderer/Toolbar.tsx` (the icon only), `src/renderer/palette.test.ts` (the `label` mirror and one expectation; see Test plan).

**Out of scope**:

- Shortcut capture (press-to-record). Deferred too: the raw field keeps working and stays the file's form.
- The Font section, Zoom row, font size slider and Shortcut filter (all new at `3c1ec38`): leave them alone.
- The Settings file format: nothing written to `.neuron/settings.json` changes.

## Git workflow

Per `AGENTS.md`: work on a new branch off `main` (or the worktree branch you were given), never on `main` itself. Commit with strict Conventional Commits, ending each message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Don't merge or push. Suggested branch `settings-polish`, commits `fix(palette): drop the empty quotes from search notes`, `fix(toolbar): give copy path a link icon instead of share` and `feat(settings): pick the theme from a list and show shortcuts as keys`.

## Steps

### Step 1: Palette empty query

Replace the span's text with `{row.text ? `Search Notes for '${row.text}'` : 'Search Notes'}`.

**Verify**: `pnpm typecheck` exits 0, and `grep -n "Search Notes for '{row.text}'" src/renderer/PaletteView.tsx` finds none.

### Step 2: Toolbar icon

In `Toolbar.tsx`, replace `Share` with `Link` in the import and on line 83.

**Verify**: `grep -n "Share" src/renderer/Toolbar.tsx` finds none, and `pnpm typecheck` exits 0.

### Step 3: Theme as a list

- Add `themes: { label: string; value: string }[];` to `Props`, documented as `/** The Themes in .neuron/themes, Default first: the palette's own list. */`. Add `themes` to the destructuring at line 260.
- In `App.tsx`, pass `themes={choices.theme}` to `<SettingsView>`.
- Replace `<Field id="theme" … />` with a `NativeSelect` row built like the Appearance row, followed by its `Problem` row (a `Field` rendered that row for you; now you render it yourself):

```tsx
<Label className={ROW}>
  <span>Theme</span>
  <NativeSelect
    value={s.theme}
    aria-invalid={problemOf('theme') ? true : undefined}
    aria-describedby={problemOf('theme') ? 'theme-problem' : undefined}
    onChange={(e) => text('theme')(e.currentTarget.value)}
  >
    {/* A named Theme whose file is gone still shows, so the select never lies about the Setting. */}
    {!themes.some((t) => t.value === s.theme) && <option value={s.theme}>{s.theme}</option>}
    {themes.map((t) => (
      <option key={t.value} value={t.value}>
        {t.label}
      </option>
    ))}
  </NativeSelect>
</Label>
<Problem id="theme-problem" message={problemOf('theme')} />
```

Keep the `themeProblem` paragraph after it exactly as it is. `NativeSelect` is the repo's shadcn wrapper and counts as shadcn under DESIGN.md's shadcn Rule. If it doesn't forward `aria-*` props, drop those two lines and mention it in your report.

**Verify**: `pnpm typecheck` exits 0, and `grep -n 'id="theme"' src/renderer/SettingsView.tsx` finds none. In `07-settings-light.png`, Theme shows a select reading "Default".

### Step 4: Unit on Editor width

Change the label `"Editor width"` to `"Editor width (px)"`. Change only the label: the stored value is already in pixels. Don't touch Zoom or the font size slider; they already show their units.

**Verify**: `grep -c "Editor width (px)" src/renderer/SettingsView.tsx` gives 1.

### Step 5: Shortcuts readable

- Import `useFormatForDisplay` from `@tanstack/react-hotkeys` and `Kbd` from `@/components/ui/kbd`. Call `const format = useFormatForDisplay();` at the top of `SettingsView`, next to the other hooks.
- Give `Field` an optional `after?: ReactNode` (`ReactNode` is already imported). Render it between the label `<span>` and the `<Input>` as `<span className="ml-auto">{props.after}</span>`, and only when it is set. If that breaks the row's `justify-between` alignment, put the Kbd and Input in one `<span className="flex items-baseline gap-2">` instead.
- In the Shortcuts map, pass `after={typeof c.shortcut === 'string' && c.shortcut ? <Kbd aria-hidden>{format(c.shortcut, { separatorToken: '' }) as string}</Kbd> : null}`. Keep the raw value in the Input. The comment "The file's own form…" stays true.
- **Don't add a guidance line.** One already exists (see Current state).

**Verify**: `pnpm typecheck` exits 0. In the Settings view (`pnpm dev`, then type "Explorer" in the Shortcuts filter), the "Explorer" row shows `⇧⌘E` beside `Mod+Shift+E`.

### Step 6: Gates

**Verify**: `pnpm lint && pnpm format:check && pnpm test`, all exit 0.

## Test plan

- `src/renderer/palette.test.ts:31-38` has a local `label` helper that mirrors the palette's JSX (`` : `Search Notes for '${r.text}'` ``). Two expectations hold `"Search Notes for ''"`: line 55 (empty query) and line 79 (`list('>')`). The helper is the test's own copy, so your JSX change won't break it. Update it to mirror the new JSX: the last branch becomes ``: r.text ? `Search Notes for '${r.text}'` : 'Search Notes'``. Then change both `"Search Notes for ''"` expectations to `'Search Notes'`. Change nothing else in that file. **Verify**: `grep -c "Search Notes for ''" src/renderer/palette.test.ts` gives 0.
- `onboarding.test.ts` reads `SettingsView.tsx` and forbids `FIELD`. Don't name anything `FIELD`.

## Done criteria

- [ ] All Verify commands above pass
- [ ] `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm format:check` exit 0
- [ ] `git status` shows only the five in-scope files changed
- [ ] `plans/README.md` status row updated

## STOP conditions

- `s.theme` can be something other than a name (for example a path). Report it before building the select.
- `format()` throws on a user-typed invalid shortcut string. Guard it with a try/catch that shows no Kbd, and mention it in your report.
- Saving the Theme from the select doesn't apply until restart, while the old field did. Report it; don't add new reload logic.

## Maintenance notes

- The Theme list comes from `choices.theme` in `App.tsx`. If palette and Settings lists ever diverge, fix the single source, not one consumer.
- Shortcut recording is tracked as a deferral in `plans/README.md`.
