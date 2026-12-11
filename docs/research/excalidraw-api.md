# Excalidraw's file and editor API

Research for issue #78 (child of map #76, "Drawing board"). Read on 2026-12-11.

## Version and sources

All facts are for **`@excalidraw/excalidraw` 0.18.1**, the npm `latest` tag on the day of reading (`npm view @excalidraw/excalidraw dist-tags`). Peer dependencies: `react` and `react-dom` `^17.0.2 || ^18.2.0 || ^19.0.0`.

Sources, all first-party:

- The source at git tag `v0.18.1` (commit `a2ec2889`). A citation such as `components/App.tsx:2883` means
  `https://github.com/excalidraw/excalidraw/blob/v0.18.1/packages/excalidraw/components/App.tsx#L2883`.
  Paths that start with `dev-docs/` or `excalidraw-app/` are from the repo root of the same tag.
- The docs in the same tag (`dev-docs/docs/...`), which are the source of https://docs.excalidraw.com.
- The published npm tarball for 0.18.1, to check what the package really exports (`dist/types/excalidraw/index.d.ts`).

Where the docs and the source disagree, the source wins and the difference is noted. Section 6 lists what was not verified.

## 1. The `.excalidraw` file format

A `.excalidraw` file is plain JSON, pretty-printed with two spaces, MIME type `application/vnd.excalidraw+json` (`data/json.ts:43-69`, `constants.ts:221`; docs: `dev-docs/docs/codebase/json-schema.mdx`).

```json
{
  "type": "excalidraw",
  "version": 2,
  "source": "https://excalidraw.com",
  "elements": [],
  "appState": { "gridSize": 20, "gridStep": 5, "gridModeEnabled": false, "viewBackgroundColor": "#ffffff" },
  "files": {}
}
```

| Key | Value | Source |
| --- | --- | --- |
| `type` | Always `"excalidraw"`. The only key a loader requires. | `constants.ts:244-249`, `data/json.ts:112-123` |
| `version` | Schema version, currently `2`. | `constants.ts:320-323` |
| `source` | `window.EXCALIDRAW_EXPORT_SOURCE` if the host sets it, else `window.location.origin`. Read once when the module loads. | `constants.ts:251-252` |
| `elements` | Array of element objects, deleted ones removed. | `data/json.ts:53-56`, `element/index.ts:103-110` |
| `appState` | Only four keys are written: `gridSize`, `gridStep`, `gridModeEnabled`, `viewBackgroundColor`. | `appState.ts:184-186`, `appState.ts:231`, `appState.ts:249-279` |
| `files` | Map of file id to image data, only for images that a non-deleted element uses. | `data/json.ts:25-41`, `data/json.ts:61-65` |

Things that are **not** in the file: theme, zoom, scroll position, selection, the active tool, the name of the drawing (`appState.ts:143` shows `theme` with `export: false`; the other keys are the same).

The loader is lenient: `type` must be `"excalidraw"`, `elements` may be missing or an array, `appState` may be missing or an object. `version` and `source` are not checked (`data/json.ts:112-123`). Missing or old element fields are filled in by `restore()` (`data/restore.ts:752-769`).

### Elements

Every element has these fields (`element/types.ts:38-80`): `id`, `type`, `x`, `y`, `width`, `height`, `angle`, `strokeColor`, `backgroundColor`, `fillStyle`, `strokeWidth`, `strokeStyle`, `roundness`, `roughness`, `opacity`, `seed`, `version`, `versionNonce`, `index`, `isDeleted`, `groupIds`, `frameId`, `boundElements`, `updated`, `link`, `locked`, and an optional `customData` (free for the host to use).

Two of them matter for autosave (`element/mutateElement.ts:138-140`):

- `version`: an integer that goes up by one on each change to the element.
- `versionNonce`: a random integer that is replaced on each change.

### Images

An image is stored in two parts.

1. An element of `type: "image"` with `fileId`, `status` (`"pending" | "saved" | "error"`), `scale` and `crop` (`element/types.ts:144-154`).
2. An entry in the top-level `files` map, keyed by that `fileId` (`types.ts:92-120`):

```json
"files": {
  "3cebd7720911620a3938ce77243696149da03861": {
    "id": "3cebd7720911620a3938ce77243696149da03861",
    "mimeType": "image/png",
    "dataURL": "data:image/png;base64,iVBORw0KGgo...",
    "created": 1690295874454,
    "lastRetrieved": 1690295874454
  }
}
```

- The image bytes are **inline, as a base64 data URL** in `dataURL`. There is no side file and no link to a file on disk. The `.excalidraw` file is self-contained.
- Allowed `mimeType` values: `image/svg+xml`, `image/png`, `image/jpeg`, `image/gif`, `image/webp`, `image/bmp`, `image/x-icon`, `image/avif`, `image/jfif`, or `application/octet-stream` (`constants.ts:204-214`, `types.ts:93-96`).
- The file id is by default the SHA-1 hex digest of the original file, so the same picture inserted twice is stored once. A host can replace this with the `generateIdForFile` prop (`data/blob.ts:242-254`, `components/App.tsx:9738-9740`).
- On insert, an image is scaled down so its longer side is at most 1440 px (SVG is not resized), then rejected if still over 4 MiB (`constants.ts:312-314`, `components/App.tsx:9752-9767`).
- When a file with no `status` is loaded, image elements get `status: "pending"` (`data/restore.ts:288-294`).

## 2. Loading and saving

### Setup

- Import the component and its stylesheet: `import { Excalidraw } from "@excalidraw/excalidraw"` and `import "@excalidraw/excalidraw/index.css"` (`package.json` `exports`).
- The component fills 100% of the width and height of its container, so the container needs a size (`README.md`, "Dimensions of Excalidraw").
- **Fonts come from a CDN by default** (`https://esm.run/@excalidraw/excalidraw/dist/prod`). For an app that must work offline, copy `node_modules/@excalidraw/excalidraw/dist/prod/fonts` into the served assets and set `window.EXCALIDRAW_ASSET_PATH` to that path before the component loads (`README.md`, "Self-hosting fonts"; `fonts/ExcalidrawFontFace.ts:153-160`).

### Load

- **`initialData` prop**: an object, a promise, or a function that returns either. Its shape is the file's own JSON (`elements`, `appState`, `files`), plus optional `scrollToContent: boolean` and `libraryItems` (`types.ts:485-506`, `data/types.ts:32-47`). So `initialData={JSON.parse(fileText)}` loads a file. The editor runs `restore()` on it itself and adds nothing to the undo history (`components/App.tsx:2289-2350`).
- `initialData` is read **once**, when the component mounts. Changing the prop later does nothing; the memo check skips it on purpose (`index.tsx:153-208`). To show a different file, remount (a React `key`) or use the API below.
- **`loadFromBlob(blob, localAppState, localElements, fileHandle?)`**: exported helper that parses a `Blob`, checks it, and returns restored `{ elements, appState, files }`. It throws `Error: invalid file` on anything else (`data/blob.ts:121-197`).
- **`excalidrawAPI` prop**: a callback that receives the imperative API once (`types.ts:506`, `types.ts:762-819`). To swap the content of a mounted editor:
  - `api.updateScene({ elements, appState, captureUpdate })` replaces elements and merges `appState`. It does **not** take `files` (`components/App.tsx:3885-3950`).
  - `api.addFiles(BinaryFileData[])` adds image data (`components/App.tsx:3835`).
  - `api.history.clear()` clears undo; `api.resetScene()` empties the scene.
  - `captureUpdate` is one of `CaptureUpdateAction.IMMEDIATELY` (undoable now), `NEVER` (never undoable; use for loading), `EVENTUALLY` (the default) (`store.ts:40-71`).

### Save

- **`serializeAsJSON(elements, appState, files, "local")`** returns the exact text of a `.excalidraw` file as described in section 1. The `"database"` type is the same but leaves out `files` (`data/json.ts:43-69`). It is exported from the package root (`index.tsx:238`, checked in the 0.18.1 tarball).
- Get the three arguments from the `onChange` callback, or at any time from `api.getSceneElements()`, `api.getAppState()`, `api.getFiles()` (`types.ts:762-775`).
- `files` from `onChange` and `getFiles()` holds every image added in the session, including ones whose element was deleted. `serializeAsJSON(..., "local")` drops the unused ones (`data/json.ts:25-41`).

### `onChange` and autosave

- Signature: `onChange(elements, appState, files)` (`types.ts:498-502`). `elements` **includes deleted elements** (`components/App.tsx:2705`).
- It is called at the end of **every `componentDidUpdate`** of the editor, that is, after every React update of the editor for any reason: a pointer move that changes hover state, a selection, a scroll, a zoom, an open menu, as well as real edits (`components/App.tsx:2876-2885`). The docs say the same: "Every time component updates" (`dev-docs/docs/@excalidraw/excalidraw/api/props/props.mdx`, `onChange`). There is no built-in throttle.
- It is not called while the initial data is loading (`components/App.tsx:2878-2882`).
- The API has a second way to listen: `api.onChange(cb)` returns an unsubscribe function and fires at the same moment (`types.ts:792-798`, `components/App.tsx:2884`).
- There is **no "content changed" or "dirty" event** in the public API of 0.18.1 (`types.ts:497-586`, `types.ts:762-819`).

How a host can tell a real change from a selection or scroll change:

- **`hashElementsVersion(elements)`**, exported, returns a 32-bit hash of every element's `versionNonce`, in order. It changes when any element is added, edited, deleted or reordered, and stays the same for selection, scroll, zoom and hover (`element/index.ts:65-76`).
- `getSceneVersion(elements)` (the sum of `version`) is also exported but is marked `@deprecated unsafe, use hashElementsVersion instead` (`element/index.ts:59-63`).
- The hash does not cover the four saved `appState` keys (`viewBackgroundColor`, `gridSize`, `gridStep`, `gridModeEnabled`). Compare those too, or the canvas background colour change is missed.
- New image data needs no extra check: an image cannot appear without a new image element, which changes the hash.
- During a drag or a freehand stroke the hash changes on every pointer move, so the host still needs a debounce. Excalidraw's own app saves from `onChange` with a 300 ms debounce and no change check (`excalidraw-app/App.tsx:614-653`, `excalidraw-app/data/LocalData.ts:100-116`, `excalidraw-app/app_constants.ts:2`).

## 3. Read-only mode, theme, colours

### Read-only

- **`viewModeEnabled` prop** (`boolean`). When the prop is given, the host controls view mode and the user cannot toggle it (`components/App.tsx:2168-2170`, `components/App.tsx:2791-2793`; docs `props.mdx`, `viewModeEnabled`).
- In view mode: the shape toolbar, the properties panel, undo/redo buttons and the library button are not rendered (`components/LayerUI.tsx:242-246`, `components/LayerUI.tsx:342-348`, `element/showSelectedShapeActions.ts:5-19`, `components/footer/Footer.tsx`); only actions marked `viewMode: true` answer the keyboard (`actions/manager.tsx:110-112`); tool letter keys, arrow-key moves and Enter do nothing (`components/App.tsx:4299-4301`). The user can still pan, zoom, search and open the main menu and help.
- **`zenModeEnabled` prop** is not read-only. It only hides most of the interface with a transition; the drawing can still be edited (`components/LayerUI.tsx`, `zen-mode` classes).

### Theme

- **`theme` prop**: `"light"` or `"dark"` (`THEME.LIGHT`, `THEME.DARK`; `constants.ts:158-161`). Default is light. When given, it wins over `initialData.appState.theme`, and the theme toggle in the main menu is hidden unless `UIOptions.canvasActions.toggleTheme` is `true` (`index.tsx:78-83`, `components/App.tsx:2283-2285`, `components/App.tsx:2816-2818`; docs `props.mdx`, `theme`).
- There is no "follow the system" value in this prop. The host passes the resolved theme.
- Dark mode adds the class `theme--dark` to the `.excalidraw` container (`components/App.tsx:2820-2823`).
- **The canvas is not redrawn in dark colours.** Dark mode applies the CSS filter `invert(93%) hue-rotate(180deg)` to the `<canvas>` elements (`css/theme.scss:172-173`, `css/styles.scss:121-129`, `constants.ts:272`). The stored colours do not change: a drawing with `viewBackgroundColor: "#ffffff"` shows as about `#121212` in dark mode. So a host cannot give the dark canvas an exact background colour by CSS; the file stores one background colour and the filter derives the dark one.
- Theme is not saved in the file (section 1).

### Custom colours

- The interface (not the drawing) is styled by CSS variables set on `.excalidraw` and `.excalidraw.theme--dark`. A host overrides them with a selector of higher specificity, for example `.your-app .excalidraw { --color-primary: red; }` (docs: `dev-docs/docs/@excalidraw/excalidraw/customizing-styles.mdx`).
- The documented ones: `--color-primary`, `--color-primary-darker`, `--color-primary-darkest`, `--color-primary-light`, `--color-primary-contrast-offset`.
- The full list is `css/theme.scss` (268 lines). Useful ones: `--island-bg-color` (panels and toolbar), `--default-bg-color`, `--color-surface-high|mid|low|lowest`, `--color-on-surface` (text and icons), `--default-border-color`, `--sidebar-bg-color`, `--popup-bg-color`, `--button-hover-bg` (`css/theme.scss:4-160` for light, `css/theme.scss:172-266` for dark). The docs warn that most of these are not meant to be overridden, so they are not a stable API.
- The canvas background colour is per drawing: `appState.viewBackgroundColor`, default `#ffffff` (`appState.ts:103`). The host can set it through `initialData.appState` or `updateScene`.

## 4. Which parts of the interface can be hidden or replaced

There are three mechanisms: the `UIOptions` prop, child components, and render props.

### `UIOptions` (`types.ts:614-632`, defaults `constants.ts:282-295`)

| Option | Default | Effect when `false` |
| --- | --- | --- |
| `canvasActions.loadScene` | `true` | Hides "Open" in the main menu and turns off ⌘O. |
| `canvasActions.saveToActiveFile` | `true` | Hides "Save" in the main menu and turns off ⌘S. |
| `canvasActions.export` | `{ saveFileToDisk: true }` | `false` hides "Save to..." and the JSON export dialog. Or pass `{ saveFileToDisk, onExportToBackend, renderCustomUI }` to change the dialog. |
| `canvasActions.saveAsImage` | `true` | Hides "Export image..." and its dialog. |
| `canvasActions.clearCanvas` | `true` | Hides "Reset the canvas". |
| `canvasActions.changeViewBackgroundColor` | `true` | Hides the canvas background picker. |
| `canvasActions.toggleTheme` | `null` | `null` means: show the toggle only when no `theme` prop is given. |
| `tools.image` | `true` | Hides the image tool in the toolbar. |
| `dockedSidebarBreakpoint` | number | Width above which the sidebar can dock. |

Each `canvasActions` key also gates the keyboard shortcut of the action with the same name (`actions/manager.tsx:84-91`). `UIOptions.welcomeScreen` is deprecated and does nothing (`types.ts:630-631`).

### Child components (exported from the package root, `index.tsx:272-283`)

The editor renders a default for some of these and uses the host's one instead when the host renders it as a child (`components/hoc/withInternalFallback.tsx`, `components/LayerUI.tsx:380-410`).

- **`<MainMenu>`**: rendering one replaces the whole default menu (`components/LayerUI.tsx:85-109`). The host picks items from `MainMenu.DefaultItems.*` (`LoadScene`, `SaveToActiveFile`, `Export`, `SaveAsImage`, `SearchMenu`, `Help`, `ClearCanvas`, `ToggleTheme`, `ChangeCanvasBackground`, `Socials`) and adds its own with `MainMenu.Item`, `MainMenu.ItemLink`, `MainMenu.ItemCustom`, `MainMenu.Group`, `MainMenu.Separator` (`components/main-menu/MainMenu.tsx`). The hamburger button is always rendered, even for an empty `<MainMenu />`; it has the class `main-menu-trigger`. The default menu includes a group of links to Excalidraw's GitHub, X and Discord.
- **`<WelcomeScreen>`**: off by default. It shows only if the host renders it, and only on an empty canvas (`components/App.tsx:1597-1603`; docs `children-components/welcome-screen.mdx`). Nothing to hide.
- **`<Footer>`**: adds host content to the centre of the footer. It does not replace the zoom, undo/redo or help buttons (`components/footer/Footer.tsx`).
- **`<Sidebar>`, `<DefaultSidebar>`, `<DefaultSidebar.Trigger>`**: add a host sidebar, or change the default one (the library).
- **`<LiveCollaborationTrigger>`**: not rendered unless the host renders it.

### Render props

- **`renderTopRightUI(isMobile, appState)`**: host content at the top right, left of the library button (`components/LayerUI.tsx:341`).
- **`renderCustomStats`**: extra rows in the stats panel.
- **`UIOptions.canvasActions.export.renderCustomUI`**: extra content in the JSON export dialog.

### Not controlled by any prop

For these the only tools are view mode or CSS on the class named. CSS on internal classes is not a stable API.

| Part | Class | Note |
| --- | --- | --- |
| Shape toolbar | `.shapes-section` | Hidden only in view mode. Tools cannot be removed one by one, except the image tool. |
| Main menu button | `.main-menu-trigger` | Always rendered. |
| Library button | `.default-sidebar-trigger` | Rendered in edit mode (`components/LayerUI.tsx:391-407`). |
| Help button ("?") | `.help-icon` | Always rendered in the footer (`components/footer/Footer.tsx`, `components/HelpButton.tsx:12`). The `?` key also opens help. |
| Zoom and undo/redo buttons | (footer) | Always rendered; undo/redo hidden in view mode. |

The command palette (`⌘/`, `⌘⇧P`) is **not part of the package's interface**: the component is not exported from the package root and the editor does not render it; only Excalidraw's own app does (`index.tsx`, the 0.18.1 `index.d.ts`, `excalidraw-app/App.tsx:937`).

## 5. Keyboard shortcuts

### Where it listens

- By default (`handleKeyboardGlobally={false}`) the `keydown` handler is a React `onKeyDown` on the editor's container `<div class="excalidraw" tabIndex={0}>`. Shortcuts work only while focus is inside the editor (`components/App.tsx:1557-1560`, `index.tsx:40`).
- With `handleKeyboardGlobally={true}` the same handler is added to `document` instead (`components/App.tsx:2582-2585`).
- `autoFocus` (default `false`) focuses the container on mount (`components/App.tsx:2480-2482`).
- Always on `document`, whatever the setting: `keyup`, `copy`, `cut`, `paste`. The clipboard handlers return early unless `document.activeElement` is inside the editor (`components/App.tsx:2599-2600`, `components/App.tsx:2664-2667`, `components/App.tsx:2920-2926`, `components/App.tsx:3004-3009`). During a pointer drag, extra `keydown`/`keyup` listeners sit on `window` (`components/App.tsx:6645-6648`).
- When a shortcut matches an action, the handler calls `preventDefault()` and `stopPropagation()` (`actions/manager.tsx:120-121`). When nothing matches, the event carries on to the host.
- In a text field or while editing text on the canvas, all shortcuts except Escape are skipped (`components/App.tsx:4247-4256`).

### ⌘ shortcuts the editor claims (macOS; ⌘ is Ctrl elsewhere)

From the `keyTest` of each action (`actions/*.ts(x)`) and from `onKeyDown` (`components/App.tsx:4045-4560`). "View" says whether it also fires in view mode.

| Keys | What it does | View | Source |
| --- | --- | --- | --- |
| ⌘Z | Undo | no | `actions/actionHistory.tsx:65` |
| ⌘⇧Z | Redo | no | `actions/actionHistory.tsx:104` |
| ⌘S | Save to the active file (browser file picker if none) | no | `actions/actionExport.tsx:188` |
| ⌘⇧S | Save to disk as a new file (browser file picker) | yes | `actions/actionExport.tsx:227` |
| ⌘O | Open a file (browser file picker) | no | `actions/actionExport.tsx:278` |
| ⌘⇧E | Open the image export dialog | yes | `components/App.tsx:4263-4271` |
| ⌘F | Open the search sidebar (find text on canvas) | yes | `actions/actionToggleSearchMenu.ts:54` |
| ⌘K | Add or edit a link on the selected element | no | `actions/actionLink.tsx:32` |
| ⌘P | **Swallowed**: `preventDefault()` and a toast that points to the command palette shortcut. Checked before the view mode test, so it happens in view mode too. | yes | `components/App.tsx:4212-4225` |
| ⌘A | Select all | no | `actions/actionSelectAll.ts:56` |
| ⌘X, ⌘C, ⌘V | Cut, copy, paste (copy and paste through the clipboard events) | not checked | `actions/actionClipboard.tsx:117`, `components/App.tsx:2599`, `components/App.tsx:2664` |
| ⌘⇧V | Paste as plain text | no | `components/App.tsx:4227-4236` |
| ⌘⌥C, ⌘⌥V | Copy styles, paste styles | no | `actions/actionStyles.ts:59`, `actions/actionStyles.ts:165` |
| ⌘D | Duplicate selection | no | `actions/actionDuplicateSelection.tsx:89` |
| ⌘G, ⌘⇧G | Group, ungroup | no | `actions/actionGroup.tsx:186`, `actions/actionGroup.tsx:291` |
| ⌘⇧L | Lock or unlock selection (only with a selection) | no | `actions/actionElementLock.ts:73` |
| ⌘[, ⌘] | Send backward, bring forward | no | `actions/actionZindex.tsx:34`, `actions/actionZindex.tsx:64` |
| ⌘⌥[, ⌘⌥] | Send to back, bring to front | no | `actions/actionZindex.tsx:93`, `actions/actionZindex.tsx:131` |
| ⌘⇧←↑→↓ | Align selection | no | `actions/actionAlign.tsx:78-180` |
| ⌘←↑→↓ | Create a flowchart node from the selection | no | `components/App.tsx:4106-4152` |
| ⌘⇧<, ⌘⇧> | Decrease, increase font size | no | `actions/actionProperties.tsx:728`, `actions/actionProperties.tsx:748` |
| ⌘+, ⌘-, ⌘0 | Zoom in, zoom out, reset zoom | yes | `actions/actionCanvas.tsx:159-245` |
| ⌘' | Toggle grid | yes | `actions/actionToggleGridMode.tsx:31` |
| ⌘Enter | Edit the points of a selected line or arrow | no | `components/App.tsx:4393-4411` |
| ⌘⌫, ⌘Delete | Open the "clear canvas" confirm dialog. Not gated by `canvasActions.clearCanvas`. | no | `components/App.tsx:4548-4553` |
| ⌘/, ⌘⇧P | Command palette. **Not active in the package**: only bound when the host renders the (unexported) `CommandPalette`, which listens on `window` in the capture phase. | n/a | `components/CommandPalette/CommandPalette.tsx:118-161` |

Not ⌘-based, but worth knowing:

- **Escape**: finishes the current action (a line being drawn, text editing, crop). With nothing in progress the "finalize" action still matches, so Escape is consumed (`preventDefault` and `stopPropagation`) while focus is in the editor (`actions/actionFinalize.tsx:205`).
- `?` opens the help dialog (`actions/actionMenu.tsx:80`).
- ⌥Z zen mode, ⌥R view mode, ⌥S snap to objects, ⌥/ stats, ⇧⌥D toggle theme, ⇧⌥C copy as PNG (`actions/actionToggle*.tsx`, `actions/actionCanvas.tsx:478`, `actions/actionClipboard.tsx:246`). When the host passes the `viewModeEnabled` or `zenModeEnabled` prop, the matching toggle is host-controlled (docs `props.mdx`).
- Single keys pick tools and act on the selection: digits and letters for tools, `E` eraser, `H` hand, `F` frame, `K` laser, `Q` tool lock, `S` and `G` colour pickers, Delete and Backspace, arrow keys, Space to pan, ⇧1/⇧2/⇧3 zoom to fit, ⇧H/⇧V flip, PageUp/PageDown scroll (`components/App.tsx:4441-4560`, `actions/actionCanvas.tsx`, `actions/actionFlip.ts`).

The package's own table of shortcut labels is `actions/shortcuts.ts:57-118`.

### Can a host turn them off or intercept them?

- **There is no prop to disable, remap or filter shortcuts** in 0.18.1 (`types.ts:497-586`).
- The only built-in switches:
  - `UIOptions.canvasActions.loadScene: false` turns off ⌘O; `saveToActiveFile: false` turns off ⌘S; `toggleTheme: false` turns off ⇧⌥D (`actions/manager.tsx:84-91`). `clearCanvas: false` hides the menu item but ⌘⌫ still opens the confirm dialog (`components/App.tsx:4548-4553`). ⌘⇧S ("save to disk") has no switch, because its action name `saveFileToDisk` is not a `canvasActions` key.
  - `viewModeEnabled` turns off every editing shortcut (`actions/manager.tsx:110-112`, `components/App.tsx:4299-4301`).
  - Leaving `handleKeyboardGlobally` at `false` keeps all of it limited to when focus is in the editor.
- **Interception by the host (inference from how the DOM and React deliver events, not a documented Excalidraw API):** because the default handler is a bubble-phase React `onKeyDown` on the container, a host listener that runs earlier can take a key first and stop it: a native `keydown` listener on `window` or `document` with `{ capture: true }` that calls `stopPropagation()`, or a React `onKeyDownCapture` on a wrapper element. Excalidraw then never sees the key. This is the same technique Excalidraw's own command palette uses for ⌘/ (`components/CommandPalette/CommandPalette.tsx:157-159`).
- Without interception, a host shortcut on `window` in the bubble phase does **not** fire for a key the editor consumed (it calls `stopPropagation()`), and ⌘P is always swallowed while focus is in the editor.

## 6. Not verified

- Nothing was run. All of this is from reading the source and docs of 0.18.1; the package was not installed in this repo, and it was not tried with React 19.3, Vite 8 or Electron 45. The peer range allows React 19.
- The interception technique in section 5 is an inference and was not tested against the editor.
- How Electron menu accelerators interact with these handlers was not looked at.
- What ⌘S, ⌘⇧S and ⌘O do in Electron specifically (they call the browser file picker through `browser-fs-access`) was not tested.
- The single-key tool shortcuts were not listed one by one, and whether ⌘C copies in view mode was not checked.
- The CSS class names in section 4 are internal and can change in any release.
- The docs site and Context7 were not read separately; the docs cited are the `dev-docs` files in the `v0.18.1` tag, which may differ from what https://docs.excalidraw.com shows today. https://plus.excalidraw.com/docs/sdk was not read.
- The npm registry showed the package as modified on 2026-12-09 while the `v0.18.1` tag commit is from 2026-04-20; `latest` still pointed at 0.18.1. Pre-release tags (`next`, `rc`) were not examined.
