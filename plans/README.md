# Plans: UI polish and onboarding

Written by an `/improve` advisory pass on 2026-12-12 at `16019f7`, then reconciled the same day at commit `3c1ec38`. In between, the Settings rework landed (zoom, font section with installed-font picker and size slider, shortcut filter, per-row problems), and DESIGN.md/AGENTS.md gained the shadcn Rule. Reconciling meant:

- restamping every plan and fixing its line numbers;
- rewriting plan 007's Settings part: the Shortcut guidance and font units already exist, and `Field` has a new signature;
- switching plan 005's disclosure to a shadcn Collapsible. Scope: **UI/UX only**, prompted by "UX still sucks… the onboarding has no buttons, it looks super ugly". Each plan is self-contained. Executors start from the plan file alone.

Decisions the product owner made during the review:

- **Buttons: Mac sheet style.** An ink-filled default button and a 1px graphite-bordered secondary, used in dialogs, Onboarding and empty states. The top bar, Toolbar and Tab list keep their icons. This replaces DESIGN.md's "no fill or border at rest" rule (plan 002).
- **Spec §17 may change**: Onboarding goes from three steps to two (plan 005).
- **No New Note button in the top bar** (decided 2026-12-12). DESIGN.md's "Command before chrome" rule stands, and ⌘N plus the palette cover it. Plan 006 keeps the hover labels, the divider and the Notebook name.
- **Explorer header** (requested 2026-12-12, Explorer review at `205a088`): New Note, New Folder, Expand all and Collapse all as icons above the Explorer, like Obsidian. This is the product owner's exception to "Command before chrome"; the top-bar decision above still stands (plan 011).
- **Folder count wording:** "108 items", "1 item", "empty", the words VoiceOver already reads (plan 010). In the request, "each file should" was a typo, not a request.

## Execution order

| Order | Plan                                                                                    | Status                                                                                                       | Depends on                         |
| ----- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| 0     | [008 — Steady live-preview timing tests](008-stabilise-livepreview-timing-test.md)      | DONE (merged in `9c37d75`)                                                                                   | – (unblocks every test gate)       |
| 1     | [001 — UI screenshot harness](001-ui-screenshot-harness.md)                             | DONE (merged in `3f7554c`)                                                                                   | –                                  |
| 2     | [002 — Real buttons + DESIGN.md rule](002-real-buttons-and-design-rule.md)              | DONE (merged in `d78c280`; its test reads the source because vitest has no `@/` alias)                       | 001 (visual check)                 |
| 3     | [003 — Onboarding scrim + first-run page](003-onboarding-scrim-and-first-run.md)        | DONE (merged in `f1ee5ed`)                                                                                   | 002                                |
| 4     | [004 — Empty Notebook state](004-empty-notebook-state.md)                               | DONE (merged in `75dce94`; block wrapped in `absolute inset-0` like the Places block)                        | 002                                |
| 5     | [005 — Onboarding: two steps + stepper](005-onboarding-stepper-two-steps.md)            | DONE (merged in `e1b4d58`; the merge carried `fix/copy-polish`'s folder-status wording into the Collapsible) | 002, 003                           |
| 6     | [006 — Top bar labels + Notebook name](006-top-bar-labels-and-new-note.md)              | DONE (merged in `0114e1b`)                                                                                   | 002                                |
| 7     | [007 — Settings polish + small bugs](007-settings-and-small-ui-bugs.md)                 | DONE (merged in `22bcd2c`)                                                                                   | – (land last; shares `App.tsx`)    |
| 8     | [009 — Steady Peek and Search timing tests](009-steady-peek-and-search-timing-tests.md) | DONE (merged in `d535adb`)                                                                                   | – (same pattern as 008)            |
| 9     | [010 — Explorer rows polish](010-explorer-rows-polish.md)                               | DONE (merged in `5930d40`)                                                                                   | –                                  |
| 10    | [011 — Explorer header](011-explorer-header.md)                                         | DONE (merged in `77ef94c`; every header button checked in a Split in the packaged app)                       | 010 (both edit `ExplorerView.tsx`) |

Statuses: TODO → IN PROGRESS → DONE / BLOCKED (with a one-line reason).

```
001 ──► 002 ──┬──► 003 ──► 005
              ├──► 004
              └──► 006
007 (independent; land after the others to avoid App.tsx conflicts)
009 (independent; test-only)
010 ──► 011 (Explorer review, 2026-12-12 at `205a088`)
```

Each plan works on its own branch off `main` per `AGENTS.md`, and nothing merges until the user has reviewed it. Plans 003–006 assume 002 is already on the branch they start from.

## Verification baseline (at `3c1ec38`)

- `pnpm test`: 39 files, 464 tests. **One known flaky test:** `src/renderer/livePreview.test.ts` "a keystroke in a 100 KB Note redraws the preview well inside a frame" asserts wall-clock time `< 8` ms. It failed under full-suite load (9.10 ms) and passed 3/3 run alone. If it, or its table twin at line ~400, fails, rerun once before treating it as a regression. Plan 008 fixes this.
- `pnpm typecheck`: clean.
- Visual: after plan 001, `pnpm package` and then `bench/ui-shots.ts` write 12 PNGs, which every later plan uses as its visual check.

## Findings behind the plans (vetted against the packaged app's screenshots)

1. No real buttons anywhere a decision is made: Continue, Cancel and Back are bare words, "Choose a folder…" is an underlined link, and a disabled Continue looks like faded text. → 002
2. Onboarding has no scrim, and the first-run page's own "Choose a folder…" shows behind the sheet as a second call to action. → 003
3. An empty Notebook is a blank window with no New Note and no hint of ⌘N or ⌘P. → 004
4. The "Special folders" step asks for jargon up front, and the step timeline is three grey disabled words. → 005
5. Top-bar icons have no hover labels, New Drawing sits among the View switchers, and the Notebook shows only as one letter. → 006 (a New Note button was considered and rejected)
6. Settings: Theme is free text although a list exists, Editor width has no unit, and Shortcuts show only raw `Mod+…`. The palette shows `Search Notes for ''`, and Copy Path uses the Share icon. → 007
7. No way to see the UI without a human clicking through it. → 001
8. `livePreview.test.ts` keystroke timing tests fail under full-suite load (9.10 ms vs an 8 ms budget); they pass alone. → 008
9. `peek.test.ts` "a 1 MB Note shows with every match tinted inside the 50 ms budget" failed once under full-suite load during the 005 review, then passed 3/3. It failed again in the 006 review. Same cause as finding 8; `search.test.ts:104` (200 ms) has the same shape. Earlier in the 003 review an unrecorded test failed once, probably one of these two. → 009 (both tests)

10. Explorer review (2026-12-12, measured in the packaged app at `205a088`): scrolled to the end, the last row sits 24px above the window's rounded bottom edge (`paddingEnd: 24`; Favourites has the same); the Folder chevron is a thin 12px, stroke 1.5; each Sideline sits 7px left of its parent Folder's chevron, and the indent step is 24px, not the 18px DESIGN.md says; a Folder shows a bare count ("108"). → 010
11. No on-screen New Note or New Folder in the Explorer, and no way to unfold or fold every Folder at once. → 011

## Considered and rejected / deferred

- **Sort control and "Reveal active file" in the Explorer header** (in the user's Obsidian reference image). Not asked for; spec §8 says "No sort control".

- **Changing the top bar's lit state back to "ink on highlight".** Rejected. The 2px bar was a deliberate change (`e24f95b`), so DESIGN.md is stale and plan 006 updates the doc instead.
- ~~Font picker in Settings~~: landed on main before reconciliation (the Font section uses installed fonts).
- **Press-to-record Shortcut capture.** Deferred. Plan 007 only renders the keys.
- **Dimming the Command palette.** Rejected: the palette isn't a decision sheet, and DESIGN.md keeps it light.
- **Sample Notes or a tour.** Rejected: spec §17 says "No tour, no sample Notes". Plan 004's empty state teaches instead.
- **Investigate (low confidence):** a short ink bar appeared at the top-left of the Search View in one screenshot (around x 500–590, y 80). It's unidentified. It may be the lit-bar pseudo-element leaking or a Search UI element. **Reproduced** by plan 001's harness in `06-search-light.png` (a short ink bar under the top bar, above the Search field's left half). It still needs a cause before anything can be planned.

## Not audited

Security, performance, dependencies, test coverage and non-UI correctness were out of scope for this pass. Within the UI, the editor's own Markdown rendering, Excalidraw drawings, Split Panes and VoiceOver walkthroughs weren't reviewed in depth.
