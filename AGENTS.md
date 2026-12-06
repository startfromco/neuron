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

## Agent skill for Notebooks

Neuron puts a skill in each Notebook's `.agents` folder that tells an outside agent how to use the Notebook and what the rules are. It ships with every Neuron update and refreshes itself in the Notebook.

Whenever a rule an outside agent must follow changes (Note file format, Properties, Links, reserved folders, archive and trash, Settings), update that skill in the same commit. A rule change without the skill change is unfinished.
