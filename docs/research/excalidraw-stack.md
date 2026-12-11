# Excalidraw in Neuron's stack

Research for [#77](https://github.com/startfromco/neuron/issues/77), part of [Map: Drawing board (#76)](https://github.com/startfromco/neuron/issues/76). Checked on 2026-12-11.

## Answer

`@excalidraw/excalidraw` 0.18.1 (MIT) fits. It typechecks, builds and runs with React 19.3.1, Vite 8.4.1, TypeScript 7.0.2 and Electron 45.6.1, loads lazily with nothing added to launch, and runs with the network blocked once its fonts are shipped in the app. It needs one change to the content security policy (`data:` in `img-src`). There is no blocker. Three things to know before building:

1. The documented `window.EXCALIDRAW_ASSET_PATH = "/"` is wrong for a `file://` page; use an absolute URL.
2. SVG export cannot subset fonts under Neuron's policy, so an exported SVG with text embeds whole font files (about 198 KB against 16 KB in the test).
3. It adds about 21 MB to the app, of which 12.7 MB is one CJK handwriting font that can be left out.

## How this was checked

Two kinds of evidence, marked in each section:

- **Sources**: the npm registry, the Excalidraw repo and its docs, and the code in the published package.
- **Measured**: a scratch app outside this repo with Neuron's exact pins (`react` 19.3.1, `react-dom` 19.3.1, `vite` 8.4.1, `@vitejs/plugin-react` 6.3.1, `typescript` 7.0.2, pnpm 12.21.0), `base: './'`, and an `index.html` carrying Neuron's policy verbatim. It was built with `vite build` and loaded with `loadFile` in Electron 45.6.1, with every non-`file:` request cancelled and logged, and `securitypolicyviolation` events collected. The test opened the board, added shapes, text in four fonts and an image, then exported SVG and PNG.

The scratch app is not Neuron: no Electron Forge, no asar, no fuses, no Tailwind. See "Not verified".

## Version and licence

| | | Source |
| --- | --- | --- |
| Current version | 0.18.1, published 2026-04-20 (`latest`) | `npm view @excalidraw/excalidraw version time` |
| Before it | 0.18.0, published 2025-03-10 | same |
| What 0.18.1 is | A security patch: Mermaid XSS fix (CVE-2025-54881), via `@excalidraw/mermaid-to-excalidraw` 2.2.2 | [v0.18.1 release notes](https://github.com/excalidraw/excalidraw/releases/tag/v0.18.1) |
| Licence | MIT | `npm view ... license`; [repo](https://github.com/excalidraw/excalidraw) licence field |
| Pre-releases | `next` is `0.18.0-02fbf77`, published 2026-12-09; builds land several times a week | `npm view ... dist-tags time` |

Stable releases are rare (two in 21 months) while `master` moves daily. `master` has already replaced the old Radix packages with `radix-ui` 1.4.3 and moved to `mermaid-to-excalidraw` 3.6.0 ([`packages/excalidraw/package.json`](https://github.com/excalidraw/excalidraw/blob/master/packages/excalidraw/package.json)); none of that is in 0.18.1.

## Fit with the stack

**React 19.3.** Sources: the peer range is `react` and `react-dom` `^17.0.2 || ^18.2.0 || ^19.0.0`, so 19.3.1 is inside it. Measured: the board rendered and its API worked under 19.3.1.

One warning on install: the dependency `@radix-ui/react-tabs` 1.0.2 and twelve Radix packages under it declare `react` `^16.8 || ^17.0 || ^18.0`, so `pnpm install` reports unmet peers. It is a warning, not a failure, and nothing broke in the test, but the tabbed parts of the UI (the sidebar) were not exercised.

**Vite 8.** Measured: `vite build` succeeded in under a second with no config beyond `plugin-react`. The package is ESM only (`"type": "module"`), with `exports` for `.` and `./index.css`, and ships its own code-split chunks, which Vite keeps as separate files.

**TypeScript 7.** Measured: `tsc --noEmit` passes with `skipLibCheck: true`, which Neuron's `tsconfig.json` already sets, and with `vite/client` in `types` (also already set; it is what declares the `.css` import). With `skipLibCheck: false` the package's own `.d.ts` files give 45 errors (missing `@excalidraw/math`, `@excalidraw/utils/*` and `browser-fs-access` types), so that setting must stay on.

**Electron 45.** Measured: runs in a renderer loaded with `loadFile`, no Node integration and no preload needed. The component reads and writes no files itself when driven through its API (`initialData`, `onChange`, `serializeAsJSON`), so file access can stay in `src/main`.

**Install weight.** Adds 278 packages to `node_modules` in the scratch app, including `sass` and `cross-env`, which the package lists as runtime dependencies. They are not bundled into the app.

## Running offline

Sources: fonts are the only thing the package fetches on its own. Each font URL is resolved against `window.EXCALIDRAW_ASSET_PATH` if set, then against a fallback, `https://esm.sh/@excalidraw/excalidraw@0.18.1/dist/prod/` (`ExcalidrawFontFace.createUrls` in `dist/dev/chunk-4FTI6OG3.js`). The [README](https://github.com/excalidraw/excalidraw/blob/master/packages/excalidraw/README.md#self-hosting-fonts) says to copy `node_modules/@excalidraw/excalidraw/dist/prod/fonts` to where the app serves static files and set `window.EXCALIDRAW_ASSET_PATH` to that path.

Measured:

- With the fonts copied to Vite's `public/fonts` and the asset path set, every font loaded from disk and **no request left the app**, in both the run with Neuron's policy and a run with no policy at all. The CDN fallback is only tried when the local file fails.
- Without the asset path, every font request went to `esm.sh`, was blocked by the policy, and text fell back to a system font. So the setting is required, not optional.

**The asset path must be an absolute URL.** The README's `"/"` is resolved against `window.location.origin` (`normalizeBaseUrl` in the same file). In the packaged app the page is a `file://` URL, whose origin is `file://`, so `"/"` would point at the root of the disk. This was read from the code, not run. What the test used, and what worked:

```ts
window.EXCALIDRAW_ASSET_PATH = new URL('./', location.href).href;
```

It has to be set before the board first renders. The fonts must sit in a `fonts/` folder beside `index.html` in the renderer build.

**Other network features in the package.** Read from the code, not exercised: the library browser links to `libraries.excalidraw.com`, and embeds load `youtube.com`, `vimeo.com`, `figma.com` and others in iframes. Neither happens without a user action, and the policy's `default-src 'self'` blocks them. Live collaboration is not in the npm package.

## Content security policy

Neuron sets one policy, in `index.html` (nothing in `src/main` adds or changes headers):

```
default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' neuron-file:
```

Measured under exactly that policy:

| What | Result | Needed |
| --- | --- | --- |
| Scripts, styles, lazy chunks, fonts from disk | Work | Nothing |
| Icons that Excalidraw's CSS and code load as `data:image/svg+xml` | Blocked; 7 image errors in the run, this and the next row together | Add `data:` to `img-src` |
| An image placed on the canvas (kept as a data URL) | Blocked; the image does not draw | The same `data:` |
| PNG export | Works | Nothing |
| SVG export | Works, but font subsetting is skipped (below) | `'unsafe-eval'` to fix; not recommended |
| Fallback font URLs at `esm.sh` | Blocked, as wanted; 230 console errors, no request made | Nothing; it is noise |

With `img-src 'self' neuron-file: data: blob:` the image errors went away. `data:` is what the errors named; `blob:` was added in the same run and not tested on its own, so it may not be needed.

**SVG export and `unsafe-eval`.** To embed fonts in an exported SVG, Excalidraw cuts each font down to the glyphs used, with WebAssembly builds of woff2 and HarfBuzz. The woff2 glue code calls `new Function`, which the policy blocks. Adding `'wasm-unsafe-eval'` to `script-src` did not help; only `'unsafe-eval'` would. When blocked, Excalidraw logs "Skipped glyph subsetting" and embeds the whole font files instead, so the export still succeeds but is larger: 197,586 bytes under Neuron's policy against 16,237 with no policy, for the same seven-element scene. Electron warns against `unsafe-eval`, so the sensible choice is to keep the policy and accept larger SVGs, or export PNG.

The font-subsetting worker also failed to start in every run, with or without a policy ("Failed to use workers for subsetting, falling back to the main thread", then `document is not defined`). That is a bundling fault, not a policy one, and the main-thread fallback worked when eval was allowed.

## App size

Measured from the scratch build (bytes on disk, not compressed):

| Part | Size | Files |
| --- | --- | --- |
| JavaScript from Excalidraw, all chunks | about 7.5 MB | 141 |
| of which: loaded when the board opens | 1.09 MB | 5 |
| of which: 54 translation files (English is separate, 601 bytes) | 1.1 MB | 54 |
| of which: font subsetting (WebAssembly inlined) | 1.8 MB | 1 |
| of which: everything else, almost all Mermaid and its dependencies (by subtraction) | about 3.5 MB | about 80 |
| CSS | 142 KB | 1 |
| UI font (Assistant), bundled by the CSS | 81 KB | 4 |
| Canvas fonts, copied to `fonts/` | 13.1 MB | 234 |
| of which: Xiaolai, the CJK handwriting font | 12.7 MB | 209 |
| **Total added** | **about 21 MB** | |
| Total without Xiaolai | about 8.2 MB | |

For scale, an existing local build of `Neuron.app` is 253 MB with a 976 KB `app.asar`; that build may not be current. The published tarball is larger than any of this (46.8 MB unpacked) because it also holds a development build and type declarations, which are not shipped.

Leaving out the Xiaolai folder is the one cheap saving: Chinese, Japanese and Korean text in the hand-drawn font would fall back to a system font. Dropping Mermaid or the translations would need build aliasing and was not tried.

## Lazy loading

Measured:

- With the board behind `lazy(() => import('./Board'))`, where `Board` is the only file that imports `@excalidraw/excalidraw` and its CSS, the page loaded two files at launch: `index.html` and the shell's own script (222,609 bytes, which is React and the test shell). No Excalidraw file was requested and `index.html` had no `modulepreload` links.
- Opening the board then loaded 10 files, 1.30 MB in all: the board chunk, its CSS, three UI font files and a few small chunks. Mermaid, the translations and the font-subsetting chunk were not loaded.
- From the click to the board's API being ready took 351 to 386 ms over three runs of the production build on this Mac (an Apple silicon machine, not the reference Mac, with a hidden window).

So launch is unaffected as long as nothing outside the lazy boundary imports the package, including its types as values. `import type` from it is safe.

## What a build would need

1. Add `@excalidraw/excalidraw` at 0.18.1, pinned like the rest.
2. One component that imports `Excalidraw` and `@excalidraw/excalidraw/index.css`, loaded with `React.lazy`, in a container with a height.
3. Copy `dist/prod/fonts` into the renderer build as `fonts/` (Vite's `public/` folder is the documented way), with or without `Xiaolai`.
4. Set `window.EXCALIDRAW_ASSET_PATH = new URL('./', location.href).href` before the board renders.
5. Add `data:` to `img-src` in `index.html`.

## Not verified

- **Inside Neuron itself.** Nothing was added to this repo. Electron Forge's Vite plugin, asar packaging, the asar integrity fuse and Tailwind's CSS alongside Excalidraw's were not tested together. Neuron's renderer already loads from the asar over `file://`, so fonts beside `index.html` should load the same way.
- **In development.** Only the production build was run. Under `pnpm dev` the page is served from the Vite dev server, where the asset path expression above resolves to the server's root; that should work with `public/fonts` but was not run.
- **`"/"` as the asset path on `file://`.** Judged wrong from the code; not run.
- **`blob:` in `img-src`.** Not isolated from `data:`.
- **The full UI.** The test drove the API. Menus, the sidebar tabs (the Radix packages with the React 18 peer range), the library, image paste and drag-and-drop were not clicked through.
- **Launch time in Neuron's own bench.** The claim rests on the request log, not on `pnpm bench`.
- **Memory.** Not measured against the 400 MB budget.
- **The docs sites.** `docs.excalidraw.com` and `plus.excalidraw.com/docs/sdk` were not fetched; the self-hosting text was read from the README and `dev-docs/docs/@excalidraw/excalidraw/installation.mdx` in the repo, which those sites are built from.
