# Plan 002: Give Neuron real buttons: a filled default button and a bordered secondary one, recorded in DESIGN.md

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 3c1ec38..HEAD -- DESIGN.md src/renderer/components/ui/button.tsx src/renderer/OnboardingView.tsx src/renderer/onboarding.test.ts`
> If any in-scope file changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: plans/001-ui-screenshot-harness.md (for the visual check only)
- **Category**: direction (design system)
- **Planned at**: commit `3c1ec38`, 2026-12-12

## Why this matters

The product owner reviewed the app and said onboarding "has no buttons, it looks super ugly". The cause is a rule in `DESIGN.md`: _"Buttons have no fill or border at rest."_ So "Choose a folder…" renders as an underlined link and Continue, Cancel and Back render as bare words. A disabled Continue just looks like faded text, and nothing marks the default action. **The owner has decided** to replace that rule with Mac sheet style: an ink-filled default button with paper-coloured text, and a 1px graphite-bordered secondary button. Both stay greys only, so the No Hue Rule still holds. Without the DESIGN.md change, the next agent would "fix" the buttons back to bare words.

## Current state

- `DESIGN.md`. The rule to replace is in the `## Components` → `### Buttons` section:

```md
### Buttons

- **Character:** words and icons, not boxes. Buttons have no fill or border at rest.
- **Top bar:** icon buttons in graphite, 6px corners, 4px by 12px padding, 16px apart so their Shortcut hints have room. The current View is lit: ink on highlight.
  ...
- **Text buttons:** "Undo" and similar are plain words, underlined, in the surrounding colour.
- **Focus:** a 2px ink ring, 1px out, on every control reached by keyboard.
```

Its YAML front matter has a `components:` map (for example `top-bar-button:` with `textColor`, `rounded` and `padding`). New components get an entry there too. Colour tokens: `ink` is `#1c1c1a` (night `#e4e4df`), `paper` is `#fafaf8` (night `#1b1b1a`), and `graphite` is `#666660` (night `#989892`). Radii: `row` is 6px.

- `src/renderer/components/ui/button.tsx` (whole file today):

```tsx
// DESIGN.md: words and icons, not boxes; no fill or border at rest, no motion. Focus is the one global ring.
const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center whitespace-nowrap border-none bg-transparent p-0 text-inherit [font:inherit] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0',
  {
    variants: {
      size: {
        default: '',
        // The Launchbar: 4px by 12px around a 16px icon, 24px tall, 6px corners.
        bar: 'h-6 px-3 py-1 rounded-row',
        // The Toolbar: a 16px icon in a 28px square, 6px corners.
        icon: 'size-7 rounded-row',
      },
    },
    defaultVariants: { size: 'default' },
  },
);
```

`src/renderer/components/ui/toggle.tsx` reuses `buttonVariants({ size })`. It must keep working unchanged.

- Tailwind colour utilities available (from `src/renderer/theme.css`; the stock palette is cleared, so **only these exist**): `bg-ink`, `text-paper`, `border-graphite`, `bg-highlight`, `bg-code-paper`, `text-ink`, `text-pencil`, `text-graphite`, `border-rule`, `bg-sheet`. There is no `bg-black` and no hue.

- `src/renderer/OnboardingView.tsx`. The buttons to restyle:

```tsx
// line ~126
<Button type="button" className="underline" onClick={choose}>
  Choose a folder…
</Button>
...
// lines ~222-235
{/* Pulled out by the buttons' padding, so the last word ends on the fields' right edge. */}
<p className="flex justify-end gap-2 mt-6 mb-0 -mr-3" data-own-enter>
  <Button type="button" size="bar" onClick={onClose}>Cancel</Button>
  {step > 0 && (
    <Button type="button" size="bar" onClick={() => setStep(step - 1)}>Back</Button>
  )}
  <Button type="button" size="bar" disabled={blocked} onClick={next}>
    {step < STEPS.length - 1 ? 'Continue' : 'Add Notebook'}
  </Button>
</p>
```

- `src/renderer/App.tsx:1512-1515`. The no-Notebook page's own link-style button, inside `export function AddNotebook()`:

```tsx
<Button type="button" className="underline" onClick={start}>
  Choose a folder…
</Button>
```

- **A guard test you must keep passing:** `src/renderer/onboarding.test.ts` fails if `OnboardingView.tsx` contains the words `primary` or `destructive`, or any motion class:

```ts
test('no motion, no hue', () => {
  expect(source).not.toMatch(
    /animate-|transition|duration-|fade-|zoom-|slide-|primary|destructive/,
  );
});
```

So **name the variants `filled` and `bordered`**, never `primary`. Don't add `transition-*` classes: DESIGN.md says "No motion".

## Commands you will need

| Purpose   | Command                                                                                                                                 | Expected on success                                                                                       |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Tests     | `pnpm test`                                                                                                                             | 461+ passed (one unrelated flake was seen once in 4 runs; if a test outside your files fails, rerun once) |
| Typecheck | `pnpm typecheck`                                                                                                                        | exit 0                                                                                                    |
| Lint      | `pnpm lint`                                                                                                                             | exit 0                                                                                                    |
| Format    | `pnpm format` then `pnpm format:check`                                                                                                  | exit 0                                                                                                    |
| Visual    | `pnpm package && node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON bench/ui-shots.ts /tmp/neuron-ui-shots` | `01-onboarding.png` written                                                                               |

## Suggested executor toolkit

- If an `impeccable` or `emil-design-eng` skill is available, use it only to sanity-check hover and pressed shading. Don't let it add motion or colour.

## Scope

**In scope**:

- `DESIGN.md` (Buttons section plus two front-matter component entries)
- `src/renderer/components/ui/button.tsx`
- `src/renderer/OnboardingView.tsx` (only the button `variant`/`className` props and the footer's negative margin)
- `src/renderer/App.tsx` (only the `AddNotebook` button at about line 1513)
- `src/renderer/components/ui/button.test.ts` (create)

**Out of scope**:

- The Launchbar, Toolbar and Tab list buttons in `App.tsx`/`Toolbar.tsx`. They stay as icons (plan 006 handles the top bar).
- `PRODUCT.md`. Its "no chrome" wording is about sidebars and toolbars, not dialog buttons.
- Any layout change to onboarding (plans 003 and 005).

## Git workflow

Per `AGENTS.md`: work on a new branch off `main` (or the worktree branch you were given), never on `main` itself. Commit there with strict Conventional Commits — `type(scope): description`, lowercase imperative, no trailing period — ending each message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Do not merge into `main` and do not push: the user reviews the branch first. Suggested branch: `real-buttons`. Suggested commits: `feat(ui): add filled and bordered buttons for dialogs and empty states` and `docs(design): replace the no-boxes button rule with mac sheet buttons`.

## Steps

### Step 1: Update DESIGN.md first

In `### Buttons`, replace the **Character** bullet with:

```md
- **Character:** icons and plain words in the chrome (top bar, Toolbar, Tab list); real buttons where a person must decide (dialogs, Onboarding, empty states). Greys only.
- **Filled (the default action):** ink fill, paper text, 6px corners, 28px tall, 0 14px padding, weight 500. One per surface at most. Hover steps the fill toward pencil; disabled is 40% opacity, never a different colour.
- **Bordered (other actions):** no fill, 1px graphite edge, ink text, same size and corners. Hover fills with code paper.
```

Keep the other bullets. Change the **Text buttons** bullet to read: `"Undo" in a notice and similar inline actions are plain words, underlined, in the surrounding colour. Never use one for the main action of a dialog.`

In the front-matter `components:` map, after `top-bar-button-lit`, add:

```yaml
button-filled:
  backgroundColor: '{colors.ink}'
  textColor: '{colors.paper}'
  rounded: '{rounded.row}'
  padding: '0 14px'
  height: '28px'
button-bordered:
  textColor: '{colors.ink}'
  rounded: '{rounded.row}'
  padding: '0 14px'
  height: '28px'
```

Also, under `## Do's and Don'ts` → `### Don't:`, no bullet forbids buttons, so leave that list alone.

**Verify**: `grep -n "no fill or border at rest" DESIGN.md` returns nothing, and `grep -c "button-filled\|button-bordered" DESIGN.md` gives `2` or more.

### Step 2: Add the variants to `button.tsx`

Add a `variant` axis next to `size`. The base classes keep `border-none bg-transparent`; the variants override them:

```tsx
variant: {
  plain: '',
  // DESIGN.md "Filled": the one default action of a dialog or empty state.
  filled: 'bg-ink text-paper font-medium enabled:hover:bg-pencil disabled:opacity-40',
  // DESIGN.md "Bordered": every other action beside it.
  bordered: 'border border-solid border-graphite text-ink enabled:hover:bg-code-paper disabled:opacity-40',
},
```

and a size for them:

```tsx
// Dialog and empty-state buttons: 28px tall, 14px sides, 6px corners.
action: 'h-7 px-3.5 rounded-row',
```

Set `defaultVariants: { size: 'default', variant: 'plain' }`. Destructure `variant` in `Button` and pass it to `buttonVariants({ size, variant, className })`. Update the file's top comment so it no longer says "no fill or border at rest". Instead say: "Plain by default (words and icons); `filled` and `bordered` for decisions, per DESIGN.md Buttons."

`border-none` in the base and `border` in `bordered` must not fight. `cn` uses `tailwind-merge`, so the later `border`/`border-solid` should win. Check this in Step 4's test.

`toggle.tsx` calls `buttonVariants({ size })` with no variant, so it gets `plain`. Leave it unchanged.

**Verify**: `pnpm typecheck` → exit 0.

### Step 3: Use them in Onboarding and AddNotebook

In `OnboardingView.tsx`:

- "Choose a folder…" becomes `<Button type="button" variant="bordered" size="action" onClick={choose}>`. Remove `className="underline"`. If plan 005 already ran and this button reads "Change…", apply the same change.
- In the footer, Cancel and Back get `variant="bordered" size="action"`, and Continue/Add Notebook gets `variant="filled" size="action"`. The bordered buttons now have their own edge, so remove the footer `<p>`'s `-mr-3` and its "Pulled out by the buttons' padding" comment. Keep `data-own-enter`.

In `App.tsx` `AddNotebook()`, the "Choose a folder…" button becomes `variant="filled" size="action"` with no `underline`.

**Verify**: `pnpm test -- onboarding` → all pass (this confirms no `primary` crept in). `grep -n 'className="underline"' src/renderer/OnboardingView.tsx src/renderer/App.tsx` → no matches.

### Step 4: Add a small guard test

Create `src/renderer/components/ui/button.test.ts`, modelled on the source-reading style of `src/renderer/onboarding.test.ts` plus a direct call:

```ts
import { expect, test } from 'vitest';
import { buttonVariants } from './button';

test('plain stays a word: no fill, no edge', () => {
  expect(buttonVariants()).toContain('bg-transparent');
  expect(buttonVariants()).toContain('border-none');
});

test('filled is ink on paper and bordered has a graphite edge, both greys only', () => {
  const filled = buttonVariants({ variant: 'filled', size: 'action' });
  expect(filled).toContain('bg-ink');
  expect(filled).toContain('text-paper');
  expect(filled).not.toContain('bg-transparent');
  const bordered = buttonVariants({ variant: 'bordered', size: 'action' });
  expect(bordered).toContain('border-graphite');
  expect(bordered).not.toContain('border-none');
});
```

**Verify**: `pnpm test -- button` → 2 passed. If the `not.toContain('bg-transparent')`/`'border-none'` assertions fail, `buttonVariants` isn't running through `cn`/tailwind-merge. Then wrap the export: `cn(buttonVariants(...))` in the component is already merged, so change the test to `cn(buttonVariants(...))` (import `cn` from `@/lib/utils`) and confirm it passes. Don't edit `utils.ts`.

### Step 5: Look at it

Run the visual command. Open `/tmp/neuron-ui-shots/01-onboarding.png`. Continue must be an ink-filled box (disabled, so 40% opacity), Cancel must be a bordered box, and "Choose a folder…" must be a bordered box. Open `02-empty-notebook.png` (if plan 003 hasn't run, this is the onboarding sheet again). Check text contrast on the filled button in both appearances: ink on paper is the body-text pair, so it clears 4.5:1 by construction.

**Verify**: `pnpm lint && pnpm format:check && pnpm test` → all exit 0.

## Test plan

- `src/renderer/components/ui/button.test.ts`: the 2 tests in Step 4.
- The existing `src/renderer/onboarding.test.ts` must still pass unchanged.

## Done criteria

- [ ] `grep -n "no fill or border at rest" DESIGN.md src/renderer/components/ui/button.tsx` → no matches
- [ ] `grep -c "variant=\"filled\"" src/renderer/OnboardingView.tsx` → 1
- [ ] `pnpm test` exits 0, including the 2 new button tests
- [ ] `pnpm typecheck`, `pnpm lint` and `pnpm format:check` exit 0
- [ ] `01-onboarding.png` shows boxed buttons
- [ ] `git status` shows changes only to the in-scope files
- [ ] `plans/README.md` status row updated

## STOP conditions

- `pnpm test -- onboarding` fails on the "no motion, no hue" test. You introduced `primary` or a transition class somewhere. Fix it, but if the regex itself seems to need changing, stop and report.
- tailwind-merge doesn't let `border` override `border-none` (the bordered button shows no edge in the PNG). Report it rather than removing `border-none` from the base, because every icon button depends on it.
- You find another place that asserts "no border on buttons" (for example a test or lint rule outside `onboarding.test.ts`).

## Maintenance notes

- Only dialogs, Onboarding and empty states use `filled`/`bordered`. A reviewer should reject them in the top bar, Toolbar or Tab list, which stay icon-only by DESIGN.md.
- "One filled button per surface" is the rule that keeps this calm. Check it in review.
- Plans 003, 004 and 005 depend on these variants.
