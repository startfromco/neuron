# Plan 001: Add a screenshot harness that photographs every View of the packaged app

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 5f5866a..HEAD -- bench/ src/main/main.ts`
> If any of those files changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: dx
- **Planned at**: commit `5f5866a`, 2026-12-12

## Why this matters

Neuron's UI is reviewed by hand, and the UI plans 002–007 all change how the app looks. Unit tests can't tell whether a button looks like a button. This plan adds one script that launches the packaged app with a throwaway profile and Notebook, opens each View and writes a PNG for each. Every later UI plan uses it as its visual check, and a human can flip through the PNGs in seconds.

## Current state

- `bench/editor-e2e.ts` already launches the packaged app over the Chrome DevTools Protocol (CDP) and takes screenshots. It is the exemplar: copy its launch, CDP and cleanup code. The key parts as they are today (`bench/editor-e2e.ts:1-60`):

```ts
// Drives the packaged app's Editor with real key events over DevTools: ...
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { explorerState } from '../src/main/explorer-state.ts';

const app = resolve('out/Neuron-darwin-arm64/Neuron.app/Contents/MacOS/Neuron');
const shots = resolve(process.argv[2] ?? join(tmpdir(), 'neuron-editor-shots'));
mkdirSync(shots, { recursive: true });
const support = mkdtempSync(join(tmpdir(), 'neuron-e2e-support-'));
const notebook = mkdtempSync(join(tmpdir(), 'neuron-e2e-'));
...
const child = spawn(app, [notebook, `--user-data-dir=${support}`, '--remote-debugging-port=0'], {
  env: { ...process.env, NEURON_BENCH: '1' },
});
// On any exit, a crash included: an app left running logs into a closed pipe and shows an EPIPE dialog.
process.on('exit', () => {
  child.kill('SIGKILL');
  rmSync(notebook, { recursive: true, force: true });
  rmSync(support, { recursive: true, force: true });
});
...
const port = await new Promise<string>((ok) =>
  child.stderr.on('data', (d: Buffer) => {
    const m = /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(d.toString());
    if (m) ok(m[1]!);
  }),
);
...
const send = (method: string, params: object = {}) => ...  // JSON-RPC over the page's WebSocket
const evaluate = async (expression: string) => ...          // Runtime.evaluate, returnByValue
```

- `--user-data-dir=<dir>` moves the app's state out of `~/Library/Application Support/Neuron` (comment at `src/main/main.ts:67`). Always pass it, so the user's real Notebook list is never touched.
- **With no Notebook argument the app opens Onboarding.** Launch it with only `--user-data-dir` and `--remote-debugging-port=0`.
- Don't wait for `neuron:usable` on stdout. The window with no Notebook may never print it. Poll the DOM instead, as shown in Step 1.
- Shortcuts are Commands in `src/renderer/commands.ts`. The ones the script uses: `Mod+Shift+E` Explorer, `Mod+P` Command palette, `Mod+Shift+P` Search, `Mod+,` Settings, `Escape` Put away. Fire them with a synthetic `keydown` on `document.activeElement ?? document.body`, as `bench/editor-e2e.ts:62-64` does.
- `bench/README.md:81-85` documents `editor-e2e.ts`. Add a matching paragraph for the new script.
- This approach has already been proven: a throwaway version of the script produced correct screenshots of Onboarding, an empty Notebook, the Explorer, a Note, the palette, Search and Settings at this commit.

## Commands you will need

| Purpose     | Command                                                                                                                 | Expected on success                                 |
| ----------- | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Install     | `pnpm install`                                                                                                          | exit 0                                              |
| Package     | `pnpm package`                                                                                                          | exit 0, `out/Neuron-darwin-arm64/Neuron.app` exists |
| Run harness | `node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON bench/ui-shots.ts /tmp/neuron-ui-shots` | prints one `shot <name>` line per PNG, exit 0       |
| Typecheck   | `pnpm typecheck`                                                                                                        | exit 0                                              |
| Lint        | `pnpm lint`                                                                                                             | exit 0                                              |
| Format      | `pnpm format:check`                                                                                                     | exit 0                                              |

## Scope

**In scope** (the only files you should modify):

- `bench/ui-shots.ts` (create)
- `bench/README.md` (add one paragraph)

**Out of scope**:

- `bench/editor-e2e.ts`: don't refactor it into a shared helper. Duplicating about 40 lines is fine, and changing it risks the existing e2e gate.
- Anything under `src/`.
- Screenshot diffing or golden images. That's deliberately deferred: the PNGs are for eyes, not assertions.

## Git workflow

Per `AGENTS.md`: work on a new branch off `main` (or the worktree branch you were given), never on `main` itself. Commit there with strict Conventional Commits — `type(scope): description`, lowercase imperative, no trailing period — ending each message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Do not merge into `main` and do not push: the user reviews the branch first. Suggested branch: `ui-shots`. Suggested commits: `feat(bench): screenshot every View of the packaged app`.

## Steps

### Step 1: Write `bench/ui-shots.ts`

Structure it like `bench/editor-e2e.ts`: top-level `await`, `node:` imports, and typed with `--experimental-strip-types`, so no enums or namespaces. Behaviour:

1. `shots = resolve(process.argv[2] ?? join(tmpdir(), 'neuron-ui-shots'))`, then `mkdirSync(shots, { recursive: true })`.
2. Write a `launch(args: string[])` helper. It spawns the app with `[...args, '--user-data-dir=<fresh mkdtemp>', '--remote-debugging-port=0']`, finds the DevTools port from stderr, waits for `/json/list` to show a `page`, opens its WebSocket and returns `{ evaluate, shot, key, close }`:
   - `shot(name)` waits 400ms, calls `Page.captureScreenshot` with `{ format: 'png' }`, writes `join(shots, name + '.png')` and logs `shot ${name}`.
   - `key(k, { meta, shift })` dispatches a `keydown` with `bubbles: true, cancelable: true` on `document.activeElement ?? document.body`.
   - `until(expr)` polls `evaluate(expr)` every 50ms, up to 10s, and throws on timeout.
   - `close()` kills the child with SIGKILL and removes the temp dirs. Also register this on `process.on('exit')`, as the exemplar does.
3. **Run A, Onboarding.** `launch([])`, then `until("!!document.querySelector('[role=dialog]')")`, then `shot('01-onboarding')`, then close.
4. **Run B, empty Notebook.** Make an empty temp dir and `launch([dir])`. Wait `until("document.querySelector('header') !== null")` plus 1000ms, then `shot('02-empty-notebook')`, then close.
5. **Runs C and D, a populated Notebook, once with `appearance: 'light'` and once with `'dark'`.** Create the temp Notebook with:
   - `Welcome.md` containing a heading, **bold**, a `[[Projects/Plan]]` link, a done and an undone task, a quote and a fenced code block.
   - `Projects/Plan.md`.
   - `Note 0.md` … `Note 7.md`.
   - `.neuron/settings.json` containing `{"appearance":"light"}` for C or `{"appearance":"dark"}` for D. Each run gets its own Notebook dir.

   Then, with suffix `-light` or `-dark`:
   - `key('E', {meta, shift})`, then `shot('03-explorer-<s>')`.
   - Open `Welcome` (these selectors worked in the throwaway proof): `evaluate("[...document.querySelectorAll('[role=treeitem],[role=option],button')].find(e => e.textContent.trim().startsWith('Welcome'))?.click()")`, then `key('Enter')`, then `until("!!document.querySelector('.cm-content')")`, then `shot('04-note-<s>')`.
   - `key('p', {meta})`, then `shot('05-palette-<s>')`, then `key('Escape')`.
   - `key('P', {meta, shift})`, then `shot('06-search-<s>')`, then `key('Escape')`.
   - `key(',', {meta})`, then `shot('07-settings-<s>')`.

6. `process.exit(0)` at the end, and exit 1 if any `until` throws.

**Verify**: `pnpm package && node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON bench/ui-shots.ts /tmp/neuron-ui-shots && ls /tmp/neuron-ui-shots | wc -l`. Expect 12 lines of `shot …`, then `12`.

### Step 2: Look at the PNGs

Open `/tmp/neuron-ui-shots/04-note-light.png` and `04-note-dark.png`. One must have a light background and the other a dark one, and both must show the "Welcome" Note.

**Verify**: if both are the same appearance, the settings file wasn't applied. That's a STOP condition.

### Step 3: Document it

In `bench/README.md`, after the `editor-e2e.ts` paragraph (around line 81–85), add a short paragraph in the same voice. It should say that `ui-shots.ts` photographs Onboarding, an empty Notebook and each View in light and dark, and that it runs after `pnpm package`. Include the command in a fenced block, as the neighbouring paragraph does.

**Verify**: `pnpm format:check && pnpm lint && pnpm typecheck`, all exit 0.

## Test plan

There are no unit tests: this script _is_ a test tool. The verification is Step 1's file count and Step 2's visual check.

## Done criteria

- [ ] `bench/ui-shots.ts` exists, and running it after `pnpm package` writes exactly 12 PNGs and exits 0
- [ ] `04-note-light.png` is light and `04-note-dark.png` is dark
- [ ] `pnpm typecheck`, `pnpm lint` and `pnpm format:check` exit 0
- [ ] `git status` shows only `bench/ui-shots.ts` and `bench/README.md` changed
- [ ] `plans/README.md` status row updated

## STOP conditions

- `.neuron/settings.json` with only `appearance` doesn't change the appearance, or the app reports the file as invalid. Report what Settings showed.
- Any `until` times out twice for the same View. Report which selector failed. Don't loosen it to a bare sleep without saying so.
- The app writes anything under `~/Library/Application Support/Neuron`. Check its modification time before and after. That means `--user-data-dir` didn't take.

## Maintenance notes

- When a View's shortcut changes in `commands.ts`, update the key the script presses.
- Plans 002–007 name specific PNGs from this script as their visual check. Keep the file names stable.
- Golden-image diffing was deferred on purpose: the greys are close enough that pixel diffs would mostly flag font antialiasing.
