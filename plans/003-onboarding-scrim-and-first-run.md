# Plan 003: Dim the page behind Onboarding and stop the first-run window from showing a second "Choose a folder…"

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 3c1ec38..HEAD -- src/renderer/components/ui/dialog.tsx src/renderer/OnboardingView.tsx src/renderer/App.tsx DESIGN.md`
> Plan 002 is expected to have changed `OnboardingView.tsx`, `App.tsx` (only the `AddNotebook` button) and `DESIGN.md`. Any other change in these files is drift: compare the excerpts below to the live code, and on a mismatch, STOP.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: plans/002-real-buttons-and-design-rule.md (uses `variant="filled"`)
- **Category**: direction (UX)
- **Planned at**: commit `3c1ec38`, 2026-12-12

## Why this matters

On first run the Onboarding sheet floats over the `AddNotebook` page with no dimming. That page has its own sentence and its own "Choose a folder…" button, both visible behind the sheet, so the user sees two competing calls to action and the sheet doesn't read as modal. Screenshots of the packaged app at this commit confirm it. Dimming the page and hiding its call to action while the sheet is open fixes both.

## Current state

- `src/renderer/components/ui/dialog.tsx`. The overlay is invisible on purpose; its comment says "No motion, no dimming":

```tsx
// A modal sheet: the page behind takes no pointer, focus or VoiceOver while it is open. No motion, no dimming.
...
function DialogContent({ className, ...props }: ComponentProps<typeof DialogPrimitive.Content>) {
  ...
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay data-slot="dialog-overlay" className="fixed inset-0 z-50" />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          'fixed left-1/2 z-50 -translate-x-1/2 border border-rule bg-sheet text-ink outline-none',
          className,
        )}
```

At this commit `DialogContent` is used by `OnboardingView.tsx` **and `PaletteView.tsx`** (the Command palette). **Only Onboarding gets the dim; the palette must stay undimmed.**

- `src/renderer/App.tsx`, `AddNotebook()` near the end of the file (the line numbers may have moved slightly after plan 002):

```tsx
/** A window with no Notebook yet: Onboarding opens by itself, and cancelling leaves this to reopen it. */
export function AddNotebook() {
  const [appearance, setAppearance] = useState<Settings['appearance'] | null>(null);
  useLook(STOCK, appearance ?? 'system');
  const [onboarding, start, stop] = useOnboarding(true);
  return (
    <div className="grid grid-rows-[40px_1fr] h-screen">
      <header className="relative flex justify-center items-center gap-1 [-webkit-app-region:drag]" />
      <main className="flex flex-col items-center justify-center gap-2 text-pencil">
        <p>Choose a folder of Notes to open as a Notebook, or an empty folder to start one.</p>
        <Button type="button" variant="filled" size="action" onClick={start}>
          {' '}
          {/* after plan 002 */}
          Choose a folder…
        </Button>
      </main>
      {onboarding && <Onboarding onAppearance={setAppearance} onClose={stop} />}
    </div>
  );
}
```

Note that the button actually opens Onboarding again; it doesn't open a folder picker. Its label is misleading.

- `src/renderer/OnboardingView.tsx` renders `<DialogContent className={`${COLUMN} top-14 ... rounded-palette shadow-palette`} ...>`.
- Tailwind has no stock colours (`--color-*: initial` in `src/renderer/theme.css`), so use an arbitrary value: `bg-[rgb(0_0_0/0.24)]`. Black at partial alpha is still grey, so the No Hue Rule holds.
- `src/renderer/onboarding.test.ts` forbids `animate-|transition|duration-|fade-|zoom-|slide-|primary|destructive` in `OnboardingView.tsx`. Don't add fade classes to the overlay.

## Commands you will need

| Purpose   | Command                                                                                                                                 | Expected on success                                |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Tests     | `pnpm test`                                                                                                                             | all pass (rerun once if one unrelated test flakes) |
| Typecheck | `pnpm typecheck`                                                                                                                        | exit 0                                             |
| Lint      | `pnpm lint`                                                                                                                             | exit 0                                             |
| Format    | `pnpm format` then `pnpm format:check`                                                                                                  | exit 0                                             |
| Visual    | `pnpm package && node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON bench/ui-shots.ts /tmp/neuron-ui-shots` | `01-onboarding.png`                                |

## Scope

**In scope**:

- `src/renderer/components/ui/dialog.tsx`
- `src/renderer/OnboardingView.tsx` (pass the new prop only)
- `src/renderer/App.tsx` (`AddNotebook` only)
- `DESIGN.md` (one sentence under Components, where the palette and dialogs are described; search for `dimming` or `scrim`)

**Out of scope**:

- The Command palette. It stays undimmed; it is not a decision sheet.
- Any change to `useOnboarding` or to what Cancel does.

## Git workflow

Per `AGENTS.md`: work on a new branch off `main` (or the worktree branch you were given), never on `main` itself. Commit with strict Conventional Commits, ending each message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Don't merge or push: the user reviews the branch first. Suggested branch `onboarding-scrim`, commit `feat(onboarding): dim the window behind the sheet and drop the duplicate call to action`.

## Steps

### Step 1: An opt-in dim on `DialogContent`

Add a `dim?: boolean` prop, destructured out before spreading `props`. Apply it as `className={cn('fixed inset-0 z-50', dim && 'bg-[rgb(0_0_0/0.24)]')}` on the Overlay. Change the top comment to: "No motion. Dimmed only when `dim` is set (Onboarding), so the window behind reads as out of reach."

**Verify**: `pnpm typecheck`, exit 0.

### Step 2: Use it in Onboarding

Add `dim` to the `<DialogContent ...>` in `OnboardingView.tsx`.

**Verify**: `pnpm test -- onboarding`, all pass.

### Step 3: Quiet the AddNotebook page while the sheet is open

In `AddNotebook`, render the `<main>` content only when `!onboarding`. Keep the `<main>` element so the grid keeps its shape. While Onboarding is closed (after Cancel), the page shows:

```tsx
<p>Neuron opens a folder of Markdown Notes as a Notebook.</p>
<Button type="button" variant="filled" size="action" onClick={start}>
  Add Notebook…
</Button>
```

"Add Notebook…" names what actually happens: it reopens the sheet. Keep `text-pencil` on `<main>`. The filled button sets its own paper text.

**Verify**: `grep -n "Add Notebook…" src/renderer/App.tsx` finds 1 match.

### Step 4: Record it in DESIGN.md

In the elevation paragraph that begins `Flat by default. The page and the top bar are one surface` (about `DESIGN.md:229`), append: `Onboarding dims the window behind it with black at 24%, the one scrim in Neuron; other sheets and the palette don't dim.`

**Verify**: `grep -n "24%" DESIGN.md` finds 1 match.

### Step 5: Look

Run the visual command. In `01-onboarding.png`, the area around the sheet must be visibly darker and no text may show behind it.

**Verify**: `pnpm lint && pnpm format:check && pnpm test`, all exit 0.

## Test plan

- In `src/renderer/onboarding.test.ts` (it already reads the source as text in `source`), add one test: `expect(source).toMatch(/<DialogContent[^>]*\bdim\b/)`. Follow the existing tests' style in that file.

## Done criteria

- [ ] `pnpm test` exits 0, including the new `dim` assertion
- [ ] `pnpm typecheck`, `pnpm lint` and `pnpm format:check` exit 0
- [ ] `grep -c "Choose a folder…" src/renderer/App.tsx` gives 0
- [ ] `01-onboarding.png` shows a dimmed background with no second call to action
- [ ] Only the in-scope files changed (`git status`)
- [ ] `plans/README.md` status row updated

## STOP conditions

- Another `DialogContent` user turns out to need the dim too, or the dim appears on it. The prop must be opt-in; report it if it isn't.
- The overlay hides the sheet. The overlay and content are both `z-50`, and the content must come later in the DOM. If the sheet looks dimmed itself, report it rather than juggling z-indexes.

## Maintenance notes

- If Neuron ever gets more decision sheets (for example a confirm dialog), decide in DESIGN.md whether they dim too. Don't let them inherit it silently.
- Plan 005 restructures the Onboarding steps and keeps `dim`.
