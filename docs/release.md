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

## Each release

1. On `main`, with a clean tree, check `version` in `package.json`. Every merge into `main` sets it already: the `post-merge` hook in `.githooks` (switched on by `pnpm install`) runs `pnpm bump`. That goes through the commits since the version last changed, oldest first, and bumps once per commit: major for a breaking change (`!` or a `BREAKING CHANGE:` footer), minor for a `feat`, and patch for a `fix` or `perf`. It commits the change as `chore(release): set version to <version>`. Run `pnpm bump` yourself after a merge the hook missed, such as one made on GitHub.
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

## The update check

At launch, once the window is usable, Neuron asks `api.github.com/repos/<repository in package.json>/releases/latest` (10 second timeout). When that release's tag is a higher plain version than the app's, Settings shows a quiet "update available" line. A failed or offline check shows nothing. The "Check for updates" Command asks again and opens Settings. Neuron never updates itself.
