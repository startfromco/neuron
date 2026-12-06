# Neuron

A macOS, local-first markdown notes app. A Notebook is a plain folder of markdown files. See [`docs/spec.md`](docs/spec.md).

## Requirements

- Apple silicon Mac.
- macOS 13 Ventura or later: the oldest version Electron 45 supports (Electron's own README, and `LSMinimumSystemVersion` 13.0 in the packaged app's `Info.plist`).
- Node.js 22.12 or later to build.

## Run

```sh
npm install
npm run dev -- ~/Notes
```

The packaged app takes the Notebook folder the same way:

```sh
npm run package
out/Neuron-darwin-arm64/Neuron.app/Contents/MacOS/Neuron ~/Notes
```
