# Releasing Neuron

Neuron ships unsigned through a personal Homebrew tap (spec section 19). Each release is a zip of the Apple silicon app on a GitHub Release, and the tap's cask points at it. Releases are made on the user's Mac.

## Once: create the tap

1. Create the public GitHub repo `startfromco/homebrew-neuron` (the `homebrew-` prefix is what lets `brew tap startfromco/neuron` find it).
2. Clone it next to this repo, for example `git clone git@github.com:startfromco/homebrew-neuron.git ~/code/homebrew-neuron`.

`pnpm release` creates `Casks/neuron.rb` in it on the first run, from [`packaging/neuron.rb`](../packaging/neuron.rb).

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

## Release notes

`pnpm --silent notes --version <version> --from <ref> --to <ref> > notes.md` writes the notes of any range of commits: what to read before updating, up to seven highlights, a count of the other fixes, and the full list folded below. A first version has nothing to compare to: leave out `--from` and name a hand-written file with `--highlights <file>`.

Grok writes the highlights, with the key in `XAI_API_KEY`. With no key or no good answer the notes hold the plain list instead. The command still succeeds, says why on stderr, and in a workflow sets the step's output `summary` to `missing` (otherwise `ok`). The header of [`scripts/notes.ts`](../scripts/notes.ts) has the other settings.

## The update check

At launch, once the window is usable, Neuron asks `api.github.com/repos/<repository in package.json>/releases/latest` (10 second timeout). When that release's tag is a higher plain version than the app's, Settings shows a quiet "update available" line. A failed or offline check shows nothing. The "Check for updates" Command asks again and opens Settings. Neuron never updates itself.
