# Plan 009: Stop the Peek and Search timing tests failing under full-suite load

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 07b805a..HEAD -- src/renderer/peek.test.ts src/main/search.test.ts`
> Any change is drift: compare it to the excerpts below, and on a mismatch, STOP.

## Status

- **Priority**: P1 (every plan's `pnpm test` gate runs into it)
- **Effort**: S
- **Risk**: LOW (test-only change)
- **Depends on**: none (plan 008 is merged and supplies the pattern)
- **Category**: tests / DX
- **Planned at**: commit `07b805a`, 2026-12-12

## Why this matters

`pnpm test` (Vitest, 40 files, 468 tests, files run in parallel workers) fails now and then on a test that times one call with the wall clock:

- `src/renderer/peek.test.ts:51`, "a 1 MB Note shows with every match tinted inside the 50 ms budget".

It failed once in each of three separate full-suite runs during the reviews of plans 005 and 006 (2026-12-12). Each time the next run passed. Run on its own, the file passes every time (5/5 on 2026-12-12, together with `search.test.ts`). The cause is CPU contention from the other Vitest workers, not slow code. A busy machine slows a run but never speeds one, so the fix is the same as plan 008's: time several runs, keep the fastest, and stop at the first one inside the budget.

`src/main/search.test.ts:95` ("a 1 MB Note matching a word on every line still gets its excerpt within the budget", 200 ms) has the same single-shot shape. It hasn't been caught failing, but one unrecorded failure in the 003 review was probably one of these two, so it gets the same treatment now rather than a third flake plan later.

The budgets are real product guards and must stay: 50 ms for opening a 1 MB Note in Peek, and 200 ms for a search excerpt (the comment records that FTS5's `snippet()` once took 1.6 s here). The fix gives the minimum more chances. It doesn't loosen the bar.

## Current state

`src/renderer/peek.test.ts:51-59`:

```ts
test('a 1 MB Note shows with every match tinted inside the 50 ms budget', () => {
  const para = 'A plan with **bold**, a [[Link]] and a #tag in a paragraph.\n\n';
  const doc = para.repeat(Math.ceil(1_000_000 / para.length));
  peekState(doc, 'plan', context); // warm up
  const start = performance.now();
  const s = peekState(doc, 'plan', context);
  expect(performance.now() - start).toBeLessThan(50);
  expect(findIn(s)!.matches.length).toBe(Math.ceil(1_000_000 / para.length));
});
```

`peekState` (in `src/renderer/peek.tsx:13`) builds a fresh `EditorState` from `doc` on every call and caches nothing, so calling it repeatedly redoes the full work each time.

`src/main/search.test.ts:95-110`:

```ts
test('a 1 MB Note matching a word on every line still gets its excerpt within the budget', async () => {
  await put(
    'Long.md',
    `${'sun over the quiet water and the long road home\n'.repeat(20_000)}the quiet lantern glows\n`,
  );
  await indexed();

  const start = performance.now();
  const [hit] = index.search('s', 0).hits;
  expect(performance.now() - start).toBeLessThan(200); // FTS5's snippet() took 1.6 s here
  expect(hit!.excerpt).toContain(`${MATCH_START}sun${MATCH_END} over the quiet water`);
  expect(hit!.excerpt.length).toBeLessThan(200);
  expect(index.search('quiet lant', 0).hits[0]!.excerpt).toContain(
    `the ${MATCH_START}quiet${MATCH_END} ${MATCH_START}lantern${MATCH_END} glows`,
  );
});
```

`index.search` (in `src/main/search.ts:251`) is synchronous and caches nothing: each call runs the SQL query and builds every excerpt with `excerptOf`. A repeat runs with SQLite's page cache warm, but the regression this test guards (excerpt-building CPU cost) is paid on every call.

### The house pattern to copy

Plan 008 put this into `src/renderer/explorer.test.ts:161-172`. Match it, including the comment wording:

```ts
visibleRows(big, unfolded); // warm up
// Best of up to 10 runs: the rest of the suite in parallel slows a run but never speeds one.
let took = Infinity;
let rows: ReturnType<typeof visibleRows> = [];
for (let run = 0; run < 10 && took >= 16; run++) {
  const start = performance.now();
  const next = press(visibleRows(big, s.unfolded), s, 'ArrowRight');
  rows = visibleRows(big, next.unfolded);
  took = Math.min(took, performance.now() - start);
}
expect(rows.length).toBe(10_100);
expect(took).toBeLessThan(16);
```

The loop exits as soon as one run is inside the budget, so on an idle machine it costs exactly one run.

## Commands you will need

| Purpose        | Command                                                                                     | Expected on success |
| -------------- | ------------------------------------------------------------------------------------------- | ------------------- |
| Two files      | `pnpm exec vitest run src/renderer/peek.test.ts src/main/search.test.ts`                    | all pass            |
| Full suite ×10 | `for i in $(seq 1 10); do pnpm test >/tmp/neuron-t$i.log 2>&1; echo "run $i exit $?"; done` | ten `exit 0` lines  |
| Typecheck      | `pnpm typecheck`                                                                            | exit 0              |
| Lint           | `pnpm lint`                                                                                 | exit 0              |
| Format         | `pnpm exec oxfmt --check src/renderer/peek.test.ts src/main/search.test.ts`                 | exit 0              |

`pnpm format:check` fails on `main` because of `.github/workflows/codeql.yml`, which is out of scope. Check only your two files, as in the table.

## Scope

**In scope**: `src/renderer/peek.test.ts`, the 1 MB test only (lines 51-59); `src/main/search.test.ts`, the 1 MB excerpt test only (lines 95-110).

**Out of scope**:

- The 50 ms and 200 ms thresholds. Don't raise them.
- The non-timing assertions in both tests (match count, excerpt contents and length, the `'quiet lant'` search). Keep them exactly as they are, run once, after the loop.
- `livePreview.test.ts` and `explorer.test.ts`: plan 008 already fixed them.
- Vitest config, worker counts, `package.json` scripts, and Vitest `retry` options. A retry hides real regressions; the best-of loop is the house pattern.
- Any source file (`peek.tsx`, `search.ts`, etc.). This plan doesn't optimise code.
- A shared helper for the loop. Two four-line loops don't justify one; match `explorer.test.ts`.

## Git workflow

Per `AGENTS.md`: a new branch off `main` (or the worktree branch you were given), never `main` itself. Strict Conventional Commits, ending the message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Don't merge or push. Suggested branch `test/steady-peek-search-timing`, commits `test(peek): time the 1 MB peek as the best of several runs` and `test(search): time the 1 MB excerpt as the best of several runs`.

## Steps

### Step 1: The Peek test

In `src/renderer/peek.test.ts`, replace these four lines (the warm-up and the single timing):

```ts
peekState(doc, 'plan', context); // warm up
const start = performance.now();
const s = peekState(doc, 'plan', context);
expect(performance.now() - start).toBeLessThan(50);
```

with this block. Its first line is still the untimed warm-up, now assigned so `s` always holds a state:

```ts
let s = peekState(doc, 'plan', context); // warm up
// Best of up to 10 runs: the rest of the suite in parallel slows a run but never speeds one.
let took = Infinity;
for (let run = 0; run < 10 && took >= 50; run++) {
  const start = performance.now();
  s = peekState(doc, 'plan', context);
  took = Math.min(took, performance.now() - start);
}
expect(took).toBeLessThan(50);
```

The `expect(findIn(s)!.matches.length)…` line stays after it, unchanged. `s` must be `let` with an inferred type (no annotation needed: the initial assignment gives it).

**Verify**: `grep -c "toBeLessThan(50)" src/renderer/peek.test.ts` gives 1; `grep -c "run < 10" src/renderer/peek.test.ts` gives 1; `pnpm exec vitest run src/renderer/peek.test.ts` passes.

### Step 2: The Search test

In `src/main/search.test.ts`, replace these three lines:

```ts
const start = performance.now();
const [hit] = index.search('s', 0).hits;
expect(performance.now() - start).toBeLessThan(200); // FTS5's snippet() took 1.6 s here
```

with:

```ts
// Best of up to 10 runs: the rest of the suite in parallel slows a run but never speeds one.
let took = Infinity;
let hit: ReturnType<typeof index.search>['hits'][number] | undefined;
for (let run = 0; run < 10 && took >= 200; run++) {
  const start = performance.now();
  [hit] = index.search('s', 0).hits;
  took = Math.min(took, performance.now() - start);
}
expect(took).toBeLessThan(200); // FTS5's snippet() took 1.6 s here
```

No warm-up call: the original timed a cold first query, and the first loop run still does. Keep every `expect` after it unchanged.

The type of `hit` comes from `index.search` itself, so no new import is needed (the file doesn't import `SearchHit`). The existing `hit!.excerpt` lines already handle `undefined`.

**Verify**: `grep -c "toBeLessThan(200); // FTS5" src/main/search.test.ts` gives 1; `pnpm exec vitest run src/main/search.test.ts` passes; `pnpm typecheck` exits 0.

### Step 3: Prove it under load

Run the full suite ten times in a row with the loop in the commands table (about a minute).

**Verify**: ten `exit 0` lines. If any run fails, open its log and find which test failed (`grep -E "FAIL|×" /tmp/neuron-t<N>.log`).

### Step 4: Gates

**Verify**: `pnpm typecheck && pnpm lint` exit 0, and the per-file oxfmt check in the commands table exits 0. If oxfmt complains, run `pnpm exec oxfmt src/renderer/peek.test.ts src/main/search.test.ts` and check again.

## Test plan

No new tests: this plan changes how two existing tests measure. The ten full-suite runs in Step 3 are the evidence.

## Done criteria

- [ ] All Verify commands above pass, including ten consecutive green full-suite runs
- [ ] `git status` shows only `src/renderer/peek.test.ts` and `src/main/search.test.ts` changed
- [ ] `git diff` shows only the best-of loops replacing the single timings, with thresholds and other assertions unchanged
- [ ] `plans/README.md` status row updated (unless your dispatcher maintains it)

## STOP conditions

- Either timing test still fails in any of the ten runs. The machine may be slower, or the code regressed. Report the measured values from the logs; don't raise the threshold or the run count.
- A test **other than** these two fails in Step 3. Report its name and message: it's a separate flake, out of scope.
- The drift check shows either test changed from the excerpts above.

## Maintenance notes

- After this plan, every wall-clock assertion in the suite uses the best-of pattern (`livePreview.test.ts`, `explorer.test.ts`, `peek.test.ts`, `search.test.ts`). Find any new one with `grep -rn "performance.now" src --include=*.test.ts`; a bare single measurement is a future flake.
- If one of these tests ever needs all 10 runs to pass, treat it as a real performance regression in `peek.tsx` or `search.ts`, not as a test problem.
