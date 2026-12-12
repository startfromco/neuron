# Plan 005: Cut Onboarding to two steps with a real stepper, and move special folders under "Customize folders"

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 3c1ec38..HEAD -- src/renderer/OnboardingView.tsx src/renderer/onboarding.test.ts docs/spec.md`
> Plans 002 and 003 change button props and add `dim` in `OnboardingView.tsx`, which is expected. Any change to `STEPS`, `next`, `onKeyDown` or the step bodies is drift: on a mismatch with the excerpts below, STOP.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: MED (changes a spec'd flow)
- **Depends on**: plans/002-real-buttons-and-design-rule.md, plans/003-onboarding-scrim-and-first-run.md
- **Category**: direction (UX)
- **Planned at**: commit `3c1ec38`, 2026-12-12

## Why this matters

Onboarding's second step, "Special folders", asks a new user to name three folders (`.attachment`, `.archive` and `.trash`) before they've written a single Note. It's jargon, and the defaults are right for almost everyone. The step "timeline" is three grey disabled words ("1. Notebook 2. Folders 3. Appearance") that don't read as progress. **The product owner has approved changing spec §17**: two steps (Notebook, then Appearance), with the folders behind a "Customize folders" disclosure on step 1, and a stepper that looks like one.

## Current state

- `src/renderer/OnboardingView.tsx` (239 lines at this commit). Key parts:

```tsx
const STEPS = ['Notebook', 'Folders', 'Appearance'];
const SPECIAL = ['Attachments', 'Archive', 'Trash'];
...
  useEffect(() => {
    onAppearance(step === STEPS.length - 1 ? appearance : null);   // window previews the Appearance on the last step
    return () => onAppearance(null);
  }, [step, appearance, onAppearance]);
...
  const problems = specialProblems(special);
  const blocked = !survey || adding || problems.some(Boolean);
  const next = () => {
    if (blocked) return;
    if (step < STEPS.length - 1) return setStep(step + 1);
    setAdding(true);
    void window.neuron.addNotebook({ special, appearance, copy }).catch(() => setAdding(false));
  };
  // Enter is Continue unless the target is inside `ol, select, [data-own-enter]`; Esc closes.
...
        <ol className="flex gap-4 m-0 mb-6 p-0 list-none text-label">
          {STEPS.map((label, i) => (
            <li key={label}>
              <Button
                type="button"
                className={i === step ? 'text-ink disabled:opacity-100' : 'text-pencil'}
                aria-current={i === step ? 'step' : undefined}
                // Finished steps go back; later ones cannot be skipped to.
                disabled={i >= step}
                onClick={() => setStep(i)}
              >
                {i + 1}. {label}
              </Button>
            </li>
          ))}
        </ol>

        {step === 0 && ( ...welcome, Choose a folder…, survey result, Copy Settings from... )}

        {step === 1 && survey && (
          <>
            <h1 className={TITLE}>Special folders</h1>
            {special.map((name, i) => {
              const found = Object.keys(survey.notesInFolder).find((f) => sameFolder(f, name));
              const notes = found === undefined ? null : survey.notesInFolder[found];
              return (
                <div key={SPECIAL[i]}>
                  <Label className={ROW}>
                    <span>{SPECIAL[i]}</span>
                    <Input value={name} aria-invalid={!!problems[i]} aria-describedby={`special-${i}`} onChange={...} />
                  </Label>
                  <p id={`special-${i}`} className="m-0 py-1 text-pencil text-label">
                    {problems[i] ?? (notes === null ? 'Will be added' : `Exists, ${count(notes, 'Note')}`)}
                  </p>
                </div>
              );
            })}
          </>
        )}

        {step === 2 && ( <h1 className={TITLE}>Appearance</h1> + three Toggles )}
```

The step-0 survey line is `<strong>{survey.folder.split('/').pop()}</strong>: …Neuron found N Notes in this folder.`

- `src/renderer/onboarding.test.ts` has three source-reading tests: shared components only and no raw `<button|input|select>`; no `FIELD`; and no `animate-|transition|duration-|fade-|zoom-|slide-|primary|destructive`. Keep them all passing. **A native `<details>` would pass the regex, but DESIGN.md's shadcn Rule (added at `3c1ec38`) forbids bare native widgets. Use the shadcn Collapsible instead (Step 3). It is controlled, so the section can be forced open when there's a problem, and its trigger sets `aria-expanded` for you.**
- `docs/spec.md` §17 (`docs/spec.md:514-524`):

```md
**Onboarding.** Adding a Notebook is one overlay of three steps, the same on first run and after, with the steps shown as a timeline at its top. ...

1. **Notebook.** A short welcome (one sentence and three highlights, never more), then choose a folder: ... When another Registered Notebook exists, its Settings can be copied: that fills the next two steps, which stay editable, ...
2. **Folders.** Name the three Special folders, for Attachments, the Archive and the Trash. They default to `.attachment`, `.archive` and `.trash`, or to what the folder's own Settings say. Each is one folder name at the Notebook root, and the three differ. Under each name Neuron says whether the folder exists already, and how many Notes it holds, or will be added.
3. **Appearance.** System, light or dark. The window shows the choice at once, and goes back if Onboarding is cancelled.
```

- `lucide-react` is the icon set (`import { … } from 'lucide-react'`). `Check`, `ChevronRight` and `ChevronDown` exist. Icon convention from `App.tsx:120`: `{ size: 16, strokeWidth: 1.5, 'aria-hidden': true }`.

## Commands you will need

| Purpose   | Command                                                                                                                                 | Expected on success                                |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Tests     | `pnpm test`                                                                                                                             | all pass (rerun once if one unrelated test flakes) |
| Typecheck | `pnpm typecheck`                                                                                                                        | exit 0                                             |
| Lint      | `pnpm lint`                                                                                                                             | exit 0                                             |
| Format    | `pnpm format` then `pnpm format:check`                                                                                                  | exit 0                                             |
| Visual    | `pnpm package && node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON bench/ui-shots.ts /tmp/neuron-ui-shots` | `01-onboarding.png`                                |

## Scope

**In scope**: `src/renderer/OnboardingView.tsx`, `src/renderer/components/ui/collapsible.tsx` (new, from the shadcn CLI), `src/renderer/onboarding.test.ts` (add tests), `docs/spec.md` (§17 only).

**Out of scope**: the main process (`window.neuron.addNotebook` keeps the same `{ special, appearance, copy }` argument), `specialProblems`/`sameFolder` in `src/shared/settings.ts`, and Settings → Folders.

## Git workflow

Per `AGENTS.md`: work on a new branch off `main` (or the worktree branch you were given), never on `main` itself. Commit with strict Conventional Commits, ending each message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Don't merge or push. Suggested branch `onboarding-two-steps`, commits `docs(spec): fold special folders into the notebook step of onboarding` then `feat(onboarding): two steps with a stepper and customize folders`.

## Steps

### Step 1: Update the spec first

In `docs/spec.md` §17:

- "one overlay of three steps" becomes "one overlay of two steps", and "shown as a timeline at its top" becomes "shown as a numbered stepper at its top".
- Merge item 2 into item 1. After the copy-settings sentence, add: `Below the result, a closed "Customize folders" section names the three Special folders, for Attachments, the Archive and the Trash. They default to …` (keep the rest of the old item 2's text verbatim). End with: `It opens by itself when a name has a problem.`
- In item 1, "that fills the next two steps" becomes "that fills the folders and the next step".
- Renumber Appearance to 2.

**Verify**: `grep -n "two steps" docs/spec.md` finds 1 match, and `grep -n "2. \*\*Folders" docs/spec.md` finds none.

### Step 2: Two steps and a real stepper

- `const STEPS = ['Notebook', 'Appearance'];`. `next`, the `useEffect` and the Continue/Add Notebook label all use `STEPS.length`, so they adapt. Check each.
- Replace the `<ol>` body. Keep the `<ol>` (the Enter guard relies on it) and keep each step a `Button` with the same `disabled`/`aria-current`/`onClick` logic. Change only how it looks:

```tsx
<ol className="flex items-center gap-3 m-0 mb-6 p-0 list-none text-label">
  {STEPS.map((label, i) => (
    <li key={label} className="flex items-center gap-3">
      {i > 0 && <span aria-hidden className="w-8 h-px bg-rule" />}
      <Button
        type="button"
        className={`gap-2 ${i === step ? 'text-ink disabled:opacity-100' : 'text-pencil disabled:opacity-100'}`}
        aria-current={i === step ? 'step' : undefined}
        disabled={i >= step}
        onClick={() => setStep(i)}
      >
        <span
          aria-hidden
          className={`inline-flex size-5 items-center justify-center rounded-full text-label ${
            i === step
              ? 'bg-ink text-paper'
              : i < step
                ? 'bg-highlight text-ink'
                : 'border border-solid border-rule'
          }`}
        >
          {i < step ? <Check size={12} strokeWidth={2} aria-hidden /> : i + 1}
        </span>
        {label}
      </Button>
    </li>
  ))}
</ol>
```

A finished step shows a check and stays clickable (as today, `disabled={i >= step}`). The current step is ink-filled. A later step is outlined. `disabled:opacity-100` keeps future steps legible rather than faded.

**Verify**: `pnpm typecheck` exits 0, and `pnpm test -- onboarding` passes.

### Step 3: Folders move into step 0 behind "Customize folders"

- Add `const [folders, setFolders] = useState(false);` and `const showFolders = folders || problems.some(Boolean);`.
- Add the shadcn Collapsible: `pnpm dlx shadcn@latest add collapsible`. It writes `src/renderer/components/ui/collapsible.tsx` and imports from `radix-ui`, which is already a dependency (`package.json`), so `package.json` and the lockfile must not change. If the CLI changes either one, or touches any other existing file, revert those changes and STOP. Look at `components/ui/popover.tsx` for how this repo restyles a generated component. Collapsible has no visuals of its own, so it needs no restyling beyond a one-line comment at the top of the file, in the same style as popover's.
- Take the body of the old `step === 1 && survey` block (the `special.map(...)` list, unchanged) and render it **inside the `{survey && (...)}` part of step 0**, after the "Copy Settings from" row:

```tsx
<Collapsible open={showFolders} onOpenChange={setFolders}>
  <CollapsibleTrigger asChild>
    <Button type="button" className="mt-4 gap-1 text-pencil">
      {showFolders ? <ChevronDown {...ICON} /> : <ChevronRight {...ICON} />}
      Customize folders
    </Button>
  </CollapsibleTrigger>
  <CollapsibleContent>{/* the old special.map(...) list, unchanged */}</CollapsibleContent>
</Collapsible>
```

Import `{ Collapsible, CollapsibleContent, CollapsibleTrigger }` from `@/components/ui/collapsible`. Because `open` is `showFolders`, a problem keeps the section open even if the trigger is clicked. That is intended. Don't animate `CollapsibleContent`: the onboarding test forbids `animate-` and `transition` in this file, and DESIGN.md has no motion.

Define `const ICON = { size: 16, strokeWidth: 1.5, 'aria-hidden': true } as const;` at the top of the file, matching `App.tsx`. Remove the old `step === 1` block and its "Special folders" `h1`.

- Change the old `step === 2` block to `step === 1`.
- The `useEffect` previewing Appearance already keys off `STEPS.length - 1`, so leave it.

**Verify**: `grep -n "step === 2" src/renderer/OnboardingView.tsx` finds none. `grep -n "Customize folders" src/renderer/OnboardingView.tsx` finds 1 match. `git diff --stat -- package.json pnpm-lock.yaml` is empty. `pnpm typecheck` exits 0.

### Step 4: Make the chosen folder read as chosen

In step 0, once `survey` is set, the "Choose a folder…" button (bordered after plan 002) reads `Change…` instead. The survey line keeps its text. Keep it a single `Button`; only its label changes: `{survey ? 'Change…' : 'Choose a folder…'}`.

**Verify**: `pnpm test -- onboarding` passes.

### Step 5: Tests

Append to `src/renderer/onboarding.test.ts`, in the same source-reading style:

```ts
test('two steps, with the special folders folded into the first', () => {
  expect(source).toMatch(/const STEPS = \['Notebook', 'Appearance'\]/);
  expect(source).toContain('Customize folders');
  expect(source).toContain('<Collapsible open={showFolders}');
});
```

**Verify**: `pnpm test -- onboarding` shows 4 passed.

### Step 6: Look and walk through it

Run the visual command. In `01-onboarding.png`, the stepper must show a filled "1" circle before "Notebook", a rule line, and an outlined "2" before "Appearance". If you can run the app interactively (`pnpm dev` with no folder argument), walk the flow by hand. Choose an empty folder, open Customize folders, and type `.trash` into Archive: the section must stay open and Continue must be disabled. Then continue to Appearance, choose Dark (the window darkens), and go Back (step 1 shows a check).

**Verify**: `pnpm lint && pnpm format:check && pnpm test`, all exit 0.

## Test plan

- The new test in Step 5.
- The three existing tests in `onboarding.test.ts` must pass unchanged.
- Manual walkthrough in Step 6 (record in your report what you checked).

## Done criteria

- [ ] `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm format:check` exit 0
- [ ] `docs/spec.md` §17 describes two steps and Customize folders
- [ ] `01-onboarding.png` shows the numbered stepper
- [ ] Only the three in-scope files changed
- [ ] `plans/README.md` status row updated

## STOP conditions

- Any test outside `onboarding.test.ts` references the Folders step or `STEPS` (`grep -rn "Special folders\|'Folders'" src`). Report it rather than editing that test.
- Pressing Enter in a Customize folders input triggers Continue while a name has a problem. `blocked` should prevent it; if it doesn't, report it.
- `window.neuron.addNotebook` needs the user to have visited the folders (it shouldn't: the defaults come from `survey.special`).

## Maintenance notes

- `showFolders` is forced open by any problem. If someone adds validation to the folders, keep that rule or errors become invisible.
- The stepper styles live inline in Onboarding. If a second stepper appears, lift them into `components/ui` then, not now.
