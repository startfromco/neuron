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
