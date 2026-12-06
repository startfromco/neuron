# AGENTS.md

## Agent skills

### Issue tracker

Issues live in GitHub Issues on `startfromco/neuron` (via `gh`). See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Git workflow

Until v1 ships, commit straight to `main`. Every commit lands on `main`: no feature branches, no PRs.

Commit messages follow strict [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/): `type(scope): description`, lowercase imperative description, no trailing period, footers such as `Refs: #<issue>` last.

## Commands

npm, Node 22.12 or later. Run `npm install` first.

- Dev: `npm run dev -- <notebook folder>` (Electron Forge with Vite; the folder is the app's first argument)
- Test: `npm test` (Vitest; tests sit beside the code as `*.test.ts`)
- Lint: `npm run lint` (Oxlint)
- Typecheck: `npm run typecheck` (TypeScript 7, `tsc --noEmit`)
- Format: `npm run format` to write, `npm run format:check` to check (Oxfmt)
- Package: `npm run package` (Electron Forge, Apple silicon) → `out/Neuron-darwin-arm64/Neuron.app`
- Release: `npm run release -- --dry-run` to try, `npm run release -- --tap <tap checkout>` for real (see `docs/release.md`)
- Budgets: `npm run bench:notebook` writes the 10,000-Note test Notebook to the OS temp dir; `npm run bench` packages the app and runs the budget checks (not per commit; see `bench/README.md`)

Code layout: `src/main` (main process; the only place that touches files), `src/preload` (exposes `window.neuron`), `src/renderer` (React; every action is a Command: add one entry to `commands` in `src/renderer/commands.ts` and it gets its Shortcut and a palette row), `src/shared` (types used by more than one).
