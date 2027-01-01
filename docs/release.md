# Releasing Neuron

Neuron ships unsigned through a personal Homebrew tap (spec section 19). Each release is a zip of the Apple silicon app on a GitHub Release, and the tap's cask points at it. Releases are made on the user's Mac.

## One-time setup

Done once by an owner of `startfromco`, with [`scripts/setup-release.sh`](../scripts/setup-release.sh). It opens each page, says what to choose, asks before it changes a repo's rules, and ends by checking that everything works without committing to either `main`. It is safe to run again.

| What | What it is for |
| --- | --- |
| The tap, [`startfromco/homebrew-tap`](https://github.com/startfromco/homebrew-tap) | Holds the cask, `Casks/neuron.rb`, that Homebrew installs from |
| The GitHub App `startfromco-release`, installed on `neuron` and `homebrew-tap` only, with Contents: read and write | Gives GitHub Actions a one-hour token to push to both repos |
| A bypass for the App in the ruleset on each repo's `main` | Lets it push the version commit and the cask without a pull request |
| Secrets `RELEASE_APP_ID` and `RELEASE_APP_PRIVATE_KEY` in `startfromco/neuron` | Let a workflow act as the App |
| Secret `XAI_API_KEY` in `startfromco/neuron` | Lets Grok write the release notes, paid from prepaid credit at [console.x.ai](https://console.x.ai/team/default/billing) |

To replace a key, make the new one, run the script again and give it the new one when it asks. Once its checks pass, delete the old one where it was made:

- **App private key**: the [App's settings](https://github.com/organizations/startfromco/settings/apps/startfromco-release), under Private keys (or Credentials, then Key pairs).
- **Grok key**: the [API keys page](https://console.x.ai/team/default/api-keys).

## Versions

A Release has a plain number, `1.47.0`. A Pre-release has the number of the Release it leads to, then the UTC date and the run that built it: `1.47.0-pre.20270115.12`. Tags are the same text, with no `v`. `package.json` changes once per Release, not when a branch merges.

`node --experimental-strip-types scripts/next-version.ts` prints the next Release's number. It looks at the commits since the last Release, and only the biggest change counts, once: major for a breaking change (`!` or a `BREAKING CHANGE:` footer), minor for a `feat`, patch for a `fix` or `perf`. Before the first Release, it is the version already in `package.json`. The top of the script lists its options: a Pre-release's number, a version given by hand, and how it says there is nothing to release.

A `post-merge` hook used to bump the version. A clone from that time still has the setting that turned it on; clear it with `git config --unset core.hooksPath`.

## Each release

1. On `main`, with a clean tree, work out the version ([Versions](#versions)) and set `version` in `package.json` to it.
2. Check that `gh auth status` is signed in to an account that can make Releases on `startfromco/neuron` and push to the tap.
3. Try it first: `pnpm release --dry-run`. It packages the app, zips it into `out/Neuron-<version>-arm64.zip`, prints its sha256, writes the cask to `out/neuron.rb` and prints the commands it would run to publish.
4. Release: `pnpm release --tap ~/code/homebrew-neuron` (or set `NEURON_TAP`). It:
   - packages the app with `pnpm package` (`out/Neuron-darwin-arm64/Neuron.app`);
   - zips it with `ditto -c -k --keepParent` (no DMG);
   - creates the GitHub Release `<version>` with the zip, tagging `main`'s head (`gh release create`);
   - writes the version and sha256 into the tap's `Casks/neuron.rb`, commits and pushes it.
5. If the README's "Upgrading" section names this version, paste that note into the GitHub Release's description (`gh release edit <version> --notes-file <file>`).

Users then install or update with:

```sh
brew install --cask startfromco/neuron/neuron
brew upgrade --cask neuron
```

The cask removes the `com.apple.quarantine` mark after install, so the unsigned app opens without Gatekeeper's warning. It uses a legacy `postflight` block, which Homebrew still allows in third-party taps; official taps now need `postflight_steps`, which has no step for this.

## Release notes

`pnpm --silent notes --version <version> --from <ref> --to <ref> > notes.md` writes the notes of any range of commits: what to read before updating, up to seven highlights, a count of the other fixes, and the full list folded below. A first version has nothing to compare to: leave out `--from` and name a hand-written file with `--highlights <file>`.

Grok writes the highlights, with the key in `XAI_API_KEY`. With no key or no good answer the notes hold the plain list instead. The command still succeeds, says why on stderr, and in a workflow sets the step's output `summary` to `missing` (otherwise `ok`). The header of [`scripts/notes.ts`](../scripts/notes.ts) has the other settings.

## The update check

At launch, once the window is usable, Neuron asks GitHub for the versions published in the repository named in package.json (10 second timeout). When it finds a newer one that suits the version running, Settings shows a quiet "update available" line:

| Running | Told about | Asks | Command in the line |
| --- | --- | --- | --- |
| Release | A newer Release only | `releases/latest` | `brew upgrade --cask neuron` |
| Pre-release | The newest version of either kind | `releases?per_page=100` | `brew upgrade --cask neuron@pre` |

Drafts and tags that are not version numbers of Neuron are ignored. A failed or offline check shows nothing. The "Check for updates" Command asks again and opens Settings. Neuron never updates itself.
