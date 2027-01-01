# Releasing Neuron

Neuron ships unsigned, for Apple silicon, as a zip on GitHub that a Homebrew tap points at (spec section 19). There are two kinds of version: a **Pre-release** comes out each Friday, or sooner by hand, from the head of `main`; a **Release** is made when the owner decides, from the code of a Pre-release ([ADR 0009](adr/0009-releases-promote-a-pre-release.md)).

GitHub builds both, with [`release.yml`](../.github/workflows/release.yml), and [`after-release.yml`](../.github/workflows/after-release.yml) finishes a Release once its draft is published. Each has its own cask, `neuron` and `neuron@pre`; a Mac has one or the other, with the same app data.

## One-time setup

Done once by an owner of `startfromco`, with [`scripts/setup-release.sh`](../scripts/setup-release.sh). It opens each page, says what to choose, asks before it changes a repo's rules, and ends by checking that everything works without committing to either `main`. It is safe to run again.

| What | What it is for |
| --- | --- |
| The tap, [`startfromco/homebrew-tap`](https://github.com/startfromco/homebrew-tap) | Holds the casks Homebrew installs from, and nowhere else does: `Casks/neuron.rb` for Releases, `Casks/neuron@pre.rb` for Pre-releases |
| The GitHub App `startfromco-release`, installed on `neuron` and `homebrew-tap` only, with Contents: read and write | Gives GitHub Actions a one-hour token to push to both repos |
| A bypass for the App in the ruleset on each repo's `main` | Lets it push the version commit and the casks without a pull request |
| Secrets `RELEASE_APP_ID` and `RELEASE_APP_PRIVATE_KEY` in `startfromco/neuron` | Let a workflow act as the App |
| Secret `XAI_API_KEY` in `startfromco/neuron` | Lets Grok write the release notes, paid from prepaid credit at [console.x.ai](https://console.x.ai/team/default/billing) |

To replace a key, make the new one, run the script again and give it the new one when it asks. Once its checks pass, delete the old one where it was made:

- **App private key**: the [App's settings](https://github.com/organizations/startfromco/settings/apps/startfromco-release), under Private keys (or Credentials, then Key pairs).
- **Grok key**: the [API keys page](https://console.x.ai/team/default/api-keys).

## Versions

A Release has a plain number, `1.47.0`. A Pre-release has the number of the Release it leads to, then the UTC date and the run that built it: `1.47.0-pre.20270115.12`. Tags are the same text, with no `v`. `package.json` changes once per Release, not when a branch merges.

`node --experimental-strip-types scripts/next-version.ts` prints the next Release's number. It looks at the commits since the last Release, and only the biggest change counts, once: major for a breaking change (`!` or a `BREAKING CHANGE:` footer), minor for a `feat`, patch for a `fix` or `perf`. Before the first Release, it is the version already in `package.json`. The top of the script lists its options: a Pre-release's number, a version given by hand, and how it says there is nothing to release.

A `post-merge` hook used to bump the version. A clone from that time still has the setting that turned it on; clear it with `git config --unset core.hooksPath`.

## Pre-releases

The [Release workflow](https://github.com/startfromco/neuron/actions/workflows/release.yml) makes one. Each step works on the commit and version the first one settles, and a failure in the first five publishes nothing.

**Before the first one**, merge the tap's pull request from `feat/neuron-pre`, which adds the cask. If you forget, the Tap job says so: merge it, then **Re-run failed jobs**.

1. **Plan**: the commit, its version and the version before it, or that there is nothing to do.
2. **Checks**: the same lint, typecheck, format check and tests as on a pull request.
3. **Build**: packages the app on a Mac with the version put into `package.json` for that build alone, zips it, then opens the app from the zip on a throwaway Notebook.
4. **Notes**: everything since the version before, whichever kind it is ([Release notes](#release-notes)). With no summary from Grok it goes on with the plain list, and the run carries a warning.
5. **Publish**: uploads the zip to a draft, then makes it public in one step, as a pre-release and never as the latest.
6. **Tap**: writes the version and sha256 into `Casks/neuron@pre.rb`, as the GitHub App. It never goes back to an older version.

People then get it with `brew install --cask startfromco/tap/neuron@pre`, or `brew upgrade --cask neuron@pre`.

Runs that can publish wait for each other. The run's page shows the version, the zip's sha256, the notes and the change to the cask.

**Each Friday** it starts at 09:08 UTC, or some minutes later when GitHub is busy. It is skipped when no feature, fix or performance change has landed since the last version of either kind, while publishing is paused, and while the draft of a Release waits. GitHub turns a schedule off after 60 days with no activity in the repo; the workflow's page then has a button to turn it on again.

**By hand**, from `main`, at any time, paused or not:

```sh
gh workflow run release.yml
gh workflow run release.yml -f version=2.0.0   # lead to this Release in place of the worked-out one
```

Or use **Run workflow** on its page. With nothing new since the last version, or while the draft of a Release waits, it stops and says so.

**A trial** does everything but publish, and shows the change it would make to the cask. It can start from any branch, and waits for nothing:

```sh
gh workflow run release.yml --ref <branch> -f trial=true
gh workflow run release.yml -f trial=true -f kind=Release     # needs a Pre-release to promote
```

The zip (`app`) and `notes` stay on the run's page for 14 days. The number looks like any Pre-release's, but no tag or GitHub Release is ever made for it. To open a downloaded app, clear the browser's mark first: `xattr -dr com.apple.quarantine Neuron.app`. A pull request that changes how a version is made runs a trial by itself, without the Checks job, which it already has, and without Grok's key, so its notes are the plain list. One from a fork runs none.

**To pause the Friday run**, set the repo variable `PAUSE_PRERELEASE` to `true`; any other value lets it run again.

```sh
gh variable set PAUSE_PRERELEASE --body true
```

## Releases

A Release is the code of the latest Pre-release, whatever `main` holds by then. GitHub builds it and leaves a draft; you check it, then publish it.

1. **Merge the tap's pull request**, for the first Release only: the one from `feat/neuron`, which adds its cask.
2. **Promote** the latest Pre-release:

   ```sh
   gh workflow run release.yml -f kind=Release
   gh workflow run release.yml -f kind=Release -f version=2.0.0   # in place of the Pre-release's number
   ```

   It runs the same checks and build, writes notes of everything since the last Release, and stops when there is no newer Pre-release. Only people who can write to the repo see the draft.
3. **Read the notes** in the draft and edit them there if needed. The run's page says when they have no summary.
4. **Check that commit on the reference Mac**, on battery. The run's page has these commands with the version and commit filled in:

   ```sh
   git fetch origin
   git worktree add --detach ../neuron-<version> <commit>
   cd ../neuron-<version>
   pnpm install
   pnpm bench:notebook
   pnpm net
   pnpm bench
   ```

   If either fails, delete the draft, merge a fix, publish a Pre-release and promote that one.
5. **Publish the draft** on the [Releases page](https://github.com/startfromco/neuron/releases), with **Set as the latest release** ticked.
6. **See it through.** Publishing starts [After a Release](https://github.com/startfromco/neuron/actions/workflows/after-release.yml), which writes the version into both casks and commits it to `main` as `chore(release): prepare <version>`. Then `brew install --cask startfromco/tap/neuron` gets it, or `brew upgrade --cask neuron`.

While the draft waits, nothing else is published: a Pre-release made in between would have newer code under a lower number, and publishing the draft would take people on it back to older code. Publish the draft or delete it to carry on. A finished draft is never replaced, since you may have edited it.

If a Release is published all the same without the newest Pre-release's code, `neuron@pre` stays where it is, and the run says why.

To build and zip the app on your own Mac, publishing nothing: `pnpm release --dry-run`. The zip goes into `out/`, and its sha256 is printed.

## Release notes

`pnpm --silent notes --version <version> --from <ref> --to <ref> > notes.md` writes the notes of any range of commits: what to read before updating, up to seven highlights, a count of the other fixes, and the full list folded below. A Pre-release's cover everything since the version before, whichever kind it is; a Release's, everything since the last Release.

Until the first Release there is nothing to compare one to, so the first Pre-release and the first Release both use [`packaging/first-version.md`](../packaging/first-version.md), written by hand. A run that needs it stops without it. By hand: leave out `--from` and add `--highlights <file>`.

Grok writes the highlights, with the key in `XAI_API_KEY`. With no key or no good answer the notes hold the plain list instead. The command still succeeds, says why on stderr, and in a workflow sets the step's output `summary` to `missing` (otherwise `ok`). The header of [`scripts/notes.ts`](../scripts/notes.ts) has the other settings.

## When something goes wrong

### A bad version is out

Never replace a public version's files: Homebrew checks them against the cask, and people already have them.

1. **Point the tap back** at the last good version. Nothing moves a cask back by itself, so this is a pull request, here for `neuron`:

   ```sh
   git clone https://github.com/startfromco/homebrew-tap.git && cd homebrew-tap
   git switch -c fix/neuron-back
   git log --oneline -- Casks/neuron.rb            # find the commit of the last good version
   git restore --source <commit> Casks/neuron.rb
   git diff                                        # only version and sha256 should differ
   git commit -am "fix: point neuron back at <last good version>"
   gh pr create --fill
   ```

   Do the same for `Casks/neuron@pre.rb` when it has the bad version or its code: a Release updates both. `brew upgrade` then takes people back too. Do not re-run a Tap job of the bad version afterwards: it would put it back.
2. **Mark its notes as withdrawn**: edit it on the Releases page and put `**Withdrawn.** <why, and which version to use>` at the top. For a Release, also make the last good one the latest again, so that Neuron stops offering the bad one: `gh release edit <last good version> --latest`. Neuron on a Pre-release goes on naming it until step 3.
3. **Ship the fix under a higher number**: merge it, start a Pre-release by hand, and promote it if the bad version was a Release. That moves the casks on again.

### macOS refuses to open the app

Neuron is unsigned. Its casks clear the quarantine mark after install with Homebrew's `postflight_steps`. If Homebrew ever stops running that step, this does the same by hand:

```sh
xattr -dr com.apple.quarantine /Applications/Neuron.app
```

### A run fails

Before Publish is done nothing is public. Something passing, such as GitHub being slow: **Re-run failed jobs**. It keeps the version, and replaces the draft marked `(unfinished)` that an earlier try left. The message on the run's page says what else is wrong:

- **The code, or its tests**: merge a fix into `main` and start a new run, for a Release after a new Pre-release. Re-running the old one would build the old commit. Delete an `(unfinished)` draft it left.
- **"not higher than"**: a version given by hand was higher than what the commits now lead to. Start a run by hand with a `version` at least as high.
- **"already public with another zip"**: a public version's files are never replaced. Start a new run, which gets a new number.
- **"the draft of … is waiting"**, or **"a draft of … is already there"**: publish that draft, or delete it, then start again.
- **"came out after this run started"**: a newer Pre-release is out. Promote that one with a new run.
- **"GitHub refused to make a version of …"**: GitHub lets a workflow make a version only of a commit whose workflow files match `main`'s. Start a new Pre-release, then promote that one.

Publish passed but a later job failed: the version is public and stays so. Each of these can be run again alone, and does nothing when its part is done.

- **Tap**: "has no … yet" names the tap's pull request to merge. A sign-in error means the App or its secrets: run the [one-time setup](#one-time-setup) again. Then **Re-run failed jobs**.
- **Version on main**: the same. Later versions do not depend on it, as they count from tags.

## The update check

At launch, once the window is usable, Neuron asks GitHub for the versions published in the repository named in package.json (10 second timeout). When it finds a newer one that suits the version running, Settings shows a quiet "update available" line:

| Running | Told about | Asks | Command in the line |
| --- | --- | --- | --- |
| Release | A newer Release only | `releases/latest` | `brew upgrade --cask neuron` |
| Pre-release | The newest version of either kind | `releases?per_page=100` | `brew upgrade --cask neuron@pre` |

Drafts and tags that are not version numbers of Neuron are ignored. A failed or offline check shows nothing. The "Check for updates" Command asks again and opens Settings. Neuron never updates itself.
