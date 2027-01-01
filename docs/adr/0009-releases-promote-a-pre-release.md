# Releases promote a Pre-release, and CI builds both

A Pre-release is published each Friday, and a Release is made on demand from the latest Pre-release's commit, never straight from `main`, so a Release only ships code that people could already install. GitHub Actions builds both, because a weekly schedule cannot depend on the owner's Mac being awake. This reverses the first plan of one channel built on the owner's Mac. The process follows [t3code](https://github.com/pingdotgg/t3code/blob/main/docs/operations/03_release.md)'s.

The version changes once per Release. It is worked out from the commits since the last one, and committed to `main` after publishing.

## Considered Options

- **Release whatever is on `main`**: quicker, but nobody would have run that build. An urgent fix instead starts a Pre-release by hand and promotes it.
- **Bump the version on every merge**: we did this with a local `post-merge` hook, and dropped it. It missed merges made on GitHub, and used up 44 version numbers before anything was released.
- **Always take the next patch, as t3code does**: hides whether a Release adds features, which the Conventional Commits already say.

## Consequences

- A merge made after the latest Pre-release waits for the next one.
- The speed budgets were set on the reference Mac, so CI cannot judge them. A Release stays a draft until the owner has run `pnpm net` and `pnpm bench` on that commit.
- While that draft waits, no Pre-release is published. One would have newer code under a lower number, so publishing the draft would take people on it back.
