# Plan 008: Stop the wall-clock timing tests failing under full-suite load

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 5f5866a..HEAD -- src/renderer/livePreview.test.ts src/renderer/explorer.test.ts`
> Any change is drift: compare it to the excerpt below, and on a mismatch, STOP.

## Status

- **Priority**: P1 (every other plan's `pnpm test` gate runs into it)
- **Effort**: S
- **Risk**: LOW (test-only change)
- **Depends on**: none
- **Category**: tests / DX
- **Planned at**: commit `5f5866a`, 2026-12-12

## Why this matters

`pnpm test` (Vitest 5, 39 files, 464 tests, files run in parallel workers) fails intermittently in one place. Two tests in `src/renderer/livePreview.test.ts` time 30 keystrokes on a 100 KB Note and assert the median is under 8 ms:

- line 222: "a keystroke in a 100 KB Note redraws the preview well inside a frame"
- line 400: "a keystroke in a 100 KB Note of tables redraws well inside a frame"

Observed on 2026-12-12: during a full-suite run, the first test got `expected 9.10 to be less than 8`. Run alone (`pnpm test -- livePreview`), the file passed 3 out of 3 times. The cause is CPU contention from the other workers, not slow code. The helper already uses a best-of-runs design for exactly this reason ("a busy machine slows a run but never speeds one"), but 3 runs aren't enough while the rest of the suite is hammering the CPU.

**Revision 1 (after the first execution):** with best-of-10 in place, the two keystroke tests passed all five full-suite runs. Run 3 then failed a different single-shot timing test: `src/renderer/explorer.test.ts` "unfolding a Folder in a 10,000-Note Notebook takes well under 16 ms" got `expected 18.92 to be less than 16` (line 167). It has the same cause and needs the same fix, so it is now in scope (Step 1b). The other two wall-clock tests, `peek.test.ts:57` (50 ms) and `search.test.ts:104` (200 ms), have wide margins and weren't seen failing; leave them alone.

The 8 ms budget is a real product guard (half a 60 Hz frame) and must stay. The fix is to give the minimum more chances, not to loosen the bar.

## Current state

`src/renderer/livePreview.test.ts:193-216`:

```ts
/**
 * The median time of 30 keystrokes at the end of `start`, redrawing about a screenful, best of 3
 * runs: a busy machine (the rest of the suite in parallel) slows a run but never speeds one.
 */
function keystrokeMs(start: EditorState) {
  ensureSyntaxTree(start, start.doc.length, 5000);
  let best = Infinity;
  for (let run = 0; run < 3 && best >= 8; run++) {
    let s = start;
    const times: number[] = [];
    for (let i = 0; i < 30; i++) {
      const t = performance.now();
      s = s.update({
        changes: { from: s.doc.length, insert: 'x' },
        selection: { anchor: s.doc.length + 1 },
      }).state;
      s.field(preview);
      inline(s, [{ from: s.doc.length - 3000, to: s.doc.length }]);
      times.push(performance.now() - t);
    }
    best = Math.min(best, times.sort((a, b) => a - b)[15]!);
  }
  return best;
}
```

Callers: only lines 222 and 400, both `expect(keystrokeMs(s)).toBeLessThan(8);`. Note the loop already exits early as soon as one run is under 8 ms, so on an idle machine extra allowed runs cost nothing.

## Commands you will need

| Purpose        | Command                                                                                     | Expected on success |
| -------------- | ------------------------------------------------------------------------------------------- | ------------------- |
| One file       | `pnpm test -- livePreview`                                                                  | all pass            |
| Full suite ×10 | `for i in $(seq 1 10); do pnpm test >/tmp/neuron-t$i.log 2>&1; echo "run $i exit $?"; done` | ten `exit 0` lines  |
| Typecheck      | `pnpm typecheck`                                                                            | exit 0              |
| Lint           | `pnpm lint`                                                                                 | exit 0              |
| Format         | `pnpm format` then `pnpm format:check`                                                      | exit 0              |

## Scope

**In scope**: `src/renderer/livePreview.test.ts`, the `keystrokeMs` helper only (lines 193-216); `src/renderer/explorer.test.ts`, the unfold test only (lines 151-168).

**Out of scope**:

- The 8 ms threshold at lines 222 and 400, and the 16 ms one in `explorer.test.ts`. Don't raise them.
- `peek.test.ts` and `search.test.ts` timing tests.
- `vitest` config, worker counts, or `package.json` scripts. Don't serialise the suite.
- Vitest `retry` options: a retry hides real regressions on every test it covers; the best-of loop is the house pattern.
- Any source file (`livePreview.ts` etc.). This plan doesn't optimise the code.

## Git workflow

Per `AGENTS.md`: a new branch off `main` (or the worktree branch you were given), never `main` itself. Strict Conventional Commits, ending the message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Don't merge or push. Suggested branch `test/steady-timing`, commits `test(live-preview): take the best of more runs so suite load can't fail the frame budget` and `test(explorer): time the unfold as the best of several runs`.

## Steps

### Step 1: Allow more runs

In `keystrokeMs`:

- Change `run < 3` to `run < 10`.
- Update the doc comment's "best of 3 runs" to "best of up to 10 runs, stopping at the first inside the budget". Keep the rest of the comment.

That is the whole code change: two edits in one function.

**Verify**: `grep -n "run < 10" src/renderer/livePreview.test.ts` finds 1 match; `grep -c "toBeLessThan(8)" src/renderer/livePreview.test.ts` gives 2; `pnpm test -- livePreview` passes.

### Step 1b: The Explorer unfold test

`src/renderer/explorer.test.ts:151-168` times a single run:

```ts
visibleRows(big, unfolded); // warm up
const start = performance.now();
const next = press(visibleRows(big, s.unfolded), s, 'ArrowRight');
const rows = visibleRows(big, next.unfolded);
const took = performance.now() - start;
expect(rows.length).toBe(10_100);
expect(took).toBeLessThan(16);
```

`press` and `visibleRows` are pure (`press` copies `s.unfolded` into a new Set), so the timed part can repeat. Replace the four lines from `const start` to `const took` with:

```ts
// Best of up to 10 runs: the rest of the suite in parallel slows a run but never speeds one.
let took = Infinity;
let rows: ReturnType<typeof visibleRows> = [];
for (let run = 0; run < 10 && took >= 16; run++) {
  const start = performance.now();
  const next = press(visibleRows(big, s.unfolded), s, 'ArrowRight');
  rows = visibleRows(big, next.unfolded);
  took = Math.min(took, performance.now() - start);
}
```

Keep both `expect` lines unchanged.

**Verify**: `grep -c "toBeLessThan(16)" src/renderer/explorer.test.ts` gives 1; `pnpm test -- explorer` passes.

### Step 2: Prove it under load

Run the full suite ten times (it takes about 2 s) in a row with the loop in the commands table.

**Verify**: ten `exit 0` lines. If any run fails, open its log and check which test failed.

### Step 3: Gates

**Verify**: `pnpm typecheck && pnpm lint && pnpm format:check`, all exit 0.

## Test plan

No new tests: this plan changes how an existing test measures. The ten full-suite runs in Step 2 are the evidence.

## Done criteria

- [ ] All Verify commands above pass, including ten consecutive green full-suite runs
- [ ] `git status` shows only `src/renderer/livePreview.test.ts` and `src/renderer/explorer.test.ts` changed
- [ ] `git diff` shows only the loop bound and doc comment in the first, and the best-of loop in the second
- [ ] `plans/README.md` status row updated

## STOP conditions

- A timing test still fails in any of the ten runs with best-of-10. The machine may be slower, or the code regressed. Report the measured values from the logs; don't raise the threshold or the run count further.
- A test **other than** these three fails in Step 2. Report it with its name and message: it's a separate flake, out of this plan's scope.

## Maintenance notes

- Any new wall-clock assertion in a unit test should reuse `keystrokeMs`'s best-of pattern, not a bare single measurement.
- If these tests ever need more than 10 runs to pass, treat it as a real performance regression and look at `livePreview.ts`, not the test.
