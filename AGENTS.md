# AGENTS.md

## Agent skills

### Issue tracker

Issues live in GitHub Issues on `startfromco/neuron` (via `gh`). See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Git workflow

Before starting any task, pull `main` (`git fetch origin main`, then bring local `main` up to `origin/main`), and cut the task's branch from that: `main` moves fast, and work built on an old one has to be ported before it can merge. Every piece of work happens on its own branch off `main` and is committed there. Never commit to `main` directly, and never merge a branch into `main` until the user has reviewed it and said to. After a branch is merged into `main`, delete the local branch (`git branch -d <branch>`).

Commit messages follow strict [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/): `type(scope): description`, lowercase imperative description, no trailing period, footers such as `Refs: #<issue>` last.

## Commands

pnpm (version pinned in `packageManager`), Node 22.12 or later. Run `pnpm install` first.

- Dev: `pnpm dev <notebook folder>` (Electron Forge with Vite; the folder is the app's first argument)
- Test: `pnpm test` (Vitest; tests sit beside the code as `*.test.ts`; a test with a fixed time limit goes in a `*.timing.test.ts`, which runs by itself after the rest)
- Lint: `pnpm lint` (Oxlint)
- Typecheck: `pnpm typecheck` (TypeScript 7, `tsc --noEmit`)
- Format: `pnpm format` to write, `pnpm format:check` to check (Oxfmt)
- On GitHub: lint, typecheck, format check and tests run on every pull request and on every push to `main` (`.github/workflows/checks.yml`)
- Package: `pnpm package` (Electron Forge, Apple silicon) → `out/Neuron-darwin-arm64/Neuron.app`
- Pre-release: GitHub publishes one each Friday (`.github/workflows/release.yml`); to try the whole thing without publishing, `gh workflow run release.yml --ref <branch> -f trial=true` (see `docs/release.md`)
- Release: `gh workflow run release.yml -f kind=Release` promotes the latest Pre-release to a draft, which the owner checks and publishes; `pnpm release --dry-run` only builds and zips the app on this Mac (see `docs/release.md`)
- Release notes: `pnpm --silent notes --version <number> --from <ref> --to <ref>` writes those of any range of commits to stdout
- Regression net: `pnpm net` packages the app and drives it through what a person does, checking disk and screen (not per commit; see `bench/README.md`)
- Budgets: `pnpm bench:notebook` writes the 10,000-Note test Notebook to the OS temp dir; `pnpm bench` packages the app and runs the budget checks (not per commit; see `bench/README.md`); `pnpm bench:online <Notebook in Dropbox>` times opening an online-only Note

Code layout: `src/main` (main process; the only place that touches files), `src/preload` (exposes `window.neuron`), `src/renderer` (React; every action is a Command: add one entry to `commands` in `src/renderer/commands.ts` and it gets its Shortcut and a palette row), `src/shared` (types used by more than one). Every control is a shadcn/ui component in `src/renderer/components/ui`, added with `pnpm dlx shadcn@latest add <component>` and restyled to `DESIGN.md`; no hand-rolled controls or bare native widgets (`<select>` included: a dropdown is the shadcn Select, or Popover and Command where it is searched). Build on the shadcn components already there: compose them into what is needed, and never write an atomic component from scratch.
