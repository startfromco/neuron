/**
 * The Drawing board (spec section 26): Excalidraw filling the window below the Launchbar. The only
 * file that imports Excalidraw, loaded on demand on the first Drawing, so launch loads none of it.
 */
import {
  CaptureUpdateAction,
  Excalidraw,
  getCommonBounds,
  getNonDeletedElements,
  hashElementsVersion,
  restore,
  serializeAsJSON,
  zoomToFitBounds,
} from '@excalidraw/excalidraw';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import '@excalidraw/excalidraw/index.css';
import './drawingBoard.css';
import { useEffect, useRef, useState } from 'react';
import { objectOf } from '../shared/notebook';
import type { Scheme } from '../shared/theme';
import { drawingChanges, type autosave } from './autosave';
import {
  keptBackground,
  ownBackground,
  shownBackground,
  svgOverBackground,
  withOwnBackground,
} from './boardLook';
import { boardKey, cancels } from './boardKeys';
import type { Command } from './commands';
import { readDrawingText } from './drawingLoader';
import { drawingDiskChanged } from './outside';

declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string;
  }
}

// The fonts ship as `fonts/` beside index.html; the documented "/" is the disk root on a file:// page.
window.EXCALIDRAW_ASSET_PATH = new URL('./', location.href).href;

/** Excalidraw's own file handling is off: Neuron alone reads and writes Drawings. */
const UI = {
  canvasActions: {
    loadScene: false,
    saveToActiveFile: false,
    export: false as const,
    saveAsImage: false,
    clearCanvas: false,
    toggleTheme: false,
  },
};

/** Once the scene has loaded, fits the drawing to the window when not already pre-fitted, then calls `ready`. */
const fit = (api: ExcalidrawImperativeAPI, fitted: boolean, ready: () => void) => {
  const stop = api.onChange((elements, appState) => {
    if (appState.isLoading) return;
    stop();
    if (!fitted && elements.length)
      api.scrollToContent(undefined, { fitToContent: true, animate: false });
    ready();
  });
};

type Scene = NonNullable<Parameters<typeof restore>[0]>;
type RestoredScene = Scene & { __neuronRestored?: boolean };
type Viewport = { width: number; height: number };

/** A Drawing's text as a scene Excalidraw can load, or null when it is not one. */
const parse = (text: string) => objectOf(text) as Scene | null;

/**
 * `scene` as the board shows it: a plain white background is the Theme's canvas, and when the host
 * dimensions are known we pass them as initial viewport size and pre-fit `scrollX`, `scrollY` and
 * `zoom` so Excalidraw allocates the static canvas once at final size without a throwaway pass or
 * a duplicate `restore()`.
 */
const shown = (scene: Scene, viewport?: Viewport): { data: RestoredScene; fitted: boolean } => {
  const viewBackgroundColor = shownBackground(ownBackground(scene.appState?.viewBackgroundColor));
  const size =
    viewport && viewport.width > 0 && viewport.height > 0
      ? { width: viewport.width, height: viewport.height }
      : {};
  if (!size.width || !scene.elements?.length)
    return {
      data: { ...scene, appState: { ...scene.appState, ...size, viewBackgroundColor } },
      fitted: false,
    };
  const restored = restore(scene, null, null, { repairBindings: true });
  const elements = getNonDeletedElements(restored.elements);
  if (!elements.length)
    return {
      data: {
        ...restored,
        appState: { ...restored.appState, ...size, viewBackgroundColor },
        __neuronRestored: true,
      },
      fitted: false,
    };
  const { appState } = zoomToFitBounds({
    bounds: getCommonBounds(elements),
    appState: {
      ...restored.appState,
      ...size,
      offsetTop: 0,
      offsetLeft: 0,
    },
    fitToViewport: false,
  });
  return {
    data: {
      ...restored,
      appState: {
        ...restored.appState,
        ...size,
        viewBackgroundColor,
        scrollX: appState.scrollX,
        scrollY: appState.scrollY,
        zoom: appState.zoom,
      },
      __neuronRestored: true,
    },
    fitted: true,
  };
};

/** A copied `item` with its PNG, if it has one, drawn over `background`. */
async function pngOverBackground(item: ClipboardItem, background: string) {
  if (!item.types.includes('image/png')) return item;
  const image = await createImageBitmap(await item.getType('image/png'));
  const canvas = new OffscreenCanvas(image.width, image.height);
  const context = canvas.getContext('2d')!;
  context.fillStyle = background;
  context.fillRect(0, 0, image.width, image.height);
  context.drawImage(image, 0, 0);
  return new ClipboardItem({ 'image/png': await canvas.convertToBlob({ type: 'image/png' }) });
}

/** The scene as it stands, in-progress stroke included, as a file with its `own` background. */
const serialize = (api: ExcalidrawImperativeAPI, own: string) =>
  serializeAsJSON(
    api.getSceneElementsIncludingDeleted(),
    withOwnBackground(api.getAppState(), own),
    api.getFiles(),
    'local',
  );

/** A stroke, shape, text or drag in progress: unsaved changes, though not yet a change to the scene. */
const busy = (api: ExcalidrawImperativeAPI | null) => {
  const s = api?.getAppState();
  return !!(
    s &&
    (s.newElement ||
      s.multiElement ||
      s.editingTextElement ||
      s.resizingElement ||
      s.selectedElementsAreBeingDragged)
  );
};

/**
 * Reads `path` once per mount, after any save still due (or shows what a failed save kept), titled `title`, in the
 * Notebook's `scheme`; leaving unmounts it, so returning re-reads with undo afresh. Real changes
 * autosave through `saver`; leaving saves at once. Changed outside Neuron, or refused by a save
 * (`changedOnDisk`), it reloads in place keeping zoom and scroll, first keeping unsaved changes as a
 * Conflicted copy it passes to `onConflicted` (spec section 26).
 * One in `unwritten` is new and has no file yet: it starts blank, and `onDrawn` hears each real change.
 * A `readOnly` Drawing (archived or trashed) opens in view mode, so its file is never rewritten.
 */
export default function DrawingBoard({
  path,
  title,
  scheme,
  saver,
  commands,
  onRun,
  onAway,
  readOnly,
  changedOnDisk,
  onConflicted,
  unwritten,
  onDrawn,
  initialRead,
}: {
  path: string;
  title: string;
  scheme: Scheme;
  saver: ReturnType<typeof autosave>;
  /** Neuron's Commands whose Shortcuts work now, with the overrides applied. */
  commands: Command[];
  /** Runs a Command whose Shortcut stays Neuron's on the board. */
  onRun: (c: Command) => void;
  /** Puts the Drawing away: Esc when Excalidraw has nothing to cancel. */
  onAway: () => void;
  readOnly: boolean;
  changedOnDisk: Set<(path: string) => void>;
  onConflicted: (copy: string) => void;
  /** New Drawings with no file yet; the same set always. */
  unwritten: ReadonlySet<string>;
  onDrawn: (path: string) => void;
  /** Single-use scene text & host size prefetched while the Drawing board chunk loaded. */
  initialRead?: { path: string; text: string | null; viewport?: Viewport };
}) {
  const initial = initialRead?.path === path ? initialRead : undefined;
  const [changed] = useState(() => {
    const c = drawingChanges(saver, path);
    if (initial?.text != null) c.read(initial.text);
    return c;
  });
  const [api, setApi] = useState<ExcalidrawImperativeAPI>();
  // Document capture, so Excalidraw's container never sees Neuron's keys; Neuron's own Shortcut
  // listener (document, bubble) does not either, so this runs the Command itself.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target;
      const inside = t instanceof Element && t.closest('.excalidraw') !== null; // portals included
      if (!inside && t !== document.body) return; // the palette, a dialog: theirs
      const what = boardKey(e, commands, () => inside && !!api && cancels(api.getAppState()));
      if (!what) return;
      e.preventDefault();
      e.stopPropagation();
      if (what === 'away') onAway();
      else if (what !== 'dead') onRun(what);
    };
    document.addEventListener('keydown', key, true);
    return () => document.removeEventListener('keydown', key, true);
  }, [api, commands, onRun, onAway]);
  const host = useRef<HTMLDivElement>(null);
  const sizeOf = () => {
    const rect = host.current?.getBoundingClientRect();
    return rect ? { width: rect.width, height: rect.height } : undefined;
  };
  // undefined while reading, null when it is not a Drawing Excalidraw can load.
  const [prepared, setPrepared] = useState<
    { data: Scene; fitted: boolean; own: string } | null | undefined
  >(() => {
    if (initial === undefined) return undefined;
    if (initial.text === null) return null;
    const parsed = parse(initial.text);
    if (!parsed) return null;
    return {
      ...shown(parsed, initial.viewport),
      own: ownBackground(parsed.appState?.viewBackgroundColor),
    };
  });
  // The Drawing's own background, which its file keeps; the board may show the Theme's canvas instead.
  const own = useRef(prepared?.own ?? ownBackground(undefined));
  const load = (next: Scene | null) => {
    if (next) {
      const bg = ownBackground(next.appState?.viewBackgroundColor);
      own.current = bg;
      setPrepared({ ...shown(next, sizeOf()), own: bg });
    } else {
      setPrepared(null);
    }
  };
  /** The board's `state` as its file keeps it; a background changed on the board becomes its own. */
  const kept = <S extends { viewBackgroundColor: string }>(state: S) => {
    own.current = keptBackground(own.current, state.viewBackgroundColor);
    return withOwnBackground(state, own.current);
  };
  // Excalidraw's own copies of the Drawing (its menu's "Copy to clipboard as PNG" and "as SVG") take
  // the background the board shows. While that is the Theme's canvas, they get the Drawing's own.
  useEffect(() => {
    const clipboard = navigator.clipboard;
    const write = clipboard.write.bind(clipboard);
    const writeText = clipboard.writeText.bind(clipboard);
    const theirs = [Object.hasOwn(clipboard, 'write'), Object.hasOwn(clipboard, 'writeText')];
    const hidden = () => shownBackground(own.current) !== own.current;
    clipboard.write = async (items) =>
      write(
        hidden()
          ? await Promise.all(items.map((item) => pngOverBackground(item, own.current)))
          : items,
      );
    clipboard.writeText = (text) =>
      writeText(hidden() ? svgOverBackground(text, own.current) : text);
    return () => {
      // Back to the page's own: the browser's, unless something had replaced them before.
      if (theirs[0]) clipboard.write = write;
      else Reflect.deleteProperty(clipboard, 'write');
      if (theirs[1]) clipboard.writeText = writeText;
      else Reflect.deleteProperty(clipboard, 'writeText');
    };
  }, []);
  const board = useRef<ExcalidrawImperativeAPI | null>(null);
  // The bench waits for `data-drawing`: the canvas drawn and ready, as `data-note` is for the Editor.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    if (initial === undefined) {
      void readDrawingText(path, saver, unwritten, window.neuron.readDrawing).then(
        (text) => {
          if (!live) return;
          changed.read(text);
          load(parse(text));
        },
        () => live && setPrepared(null),
      );
    }
    return () => {
      live = false;
      // Leaving the Drawing, switching Tab, closing the Tab: only the Drawing on screen stays in memory.
      void saver.save().then(() => saver.left(path));
    };
  }, [path, saver, changed, unwritten, initial]);

  useEffect(() => {
    const reload = async () => {
      if (unwritten.has(path)) return; // a file of its name is not this Drawing's
      const disk = await window.neuron.readDrawing(path).catch(() => null);
      if (disk === null) return; // gone or moved: the Tab closes or follows
      const api = board.current;
      const outcome = drawingDiskChanged(saver, path, disk, busy(api));
      if (!outcome) return;
      if (outcome === 'conflict' && api) {
        const copy = await window.neuron
          .writeConflictedCopy(path, serialize(api, own.current))
          .catch(() => null);
        if (copy === null) return; // keep the unsaved drawing on the board rather than lose it
        onConflicted(copy);
      }
      const json = parse(disk);
      changed.read(disk);
      if (!json || !api) {
        // Unreadable: never written, so nothing unsaved is kept for it. Readable again: loads as on opening.
        if (!json) saver.opened(path, { key: '', toString: () => disk });
        board.current = null;
        load(json);
        return;
      }
      const { elements, appState, files } = restore(json, null, null);
      own.current = ownBackground(appState.viewBackgroundColor);
      api.updateScene({
        elements,
        // Zoom and scroll stay; a stroke in progress ends.
        appState: {
          viewBackgroundColor: shownBackground(own.current),
          gridSize: appState.gridSize,
          gridStep: appState.gridStep,
          gridModeEnabled: appState.gridModeEnabled,
          newElement: null,
          multiElement: null,
          editingTextElement: null,
          selectedElementIds: {},
        },
        captureUpdate: CaptureUpdateAction.NEVER,
      });
      api.addFiles(Object.values(files));
      api.history.clear();
      // The reloaded scene is the new baseline.
      changed(
        hashElementsVersion(api.getSceneElementsIncludingDeleted()),
        withOwnBackground(api.getAppState(), own.current),
        () => serialize(api, own.current),
      );
    };
    // One at a time, so the watcher and a refused save never both keep a copy.
    let checking = Promise.resolve();
    const check = () => void (checking = checking.then(reload));
    const refused = (p: string) => p === path && check();
    changedOnDisk.add(refused);
    const stop = window.neuron.onOutsideChanges(({ changed: paths }) => {
      if (paths.includes(path)) check();
    });
    return () => {
      stop();
      changedOnDisk.delete(refused);
    };
  }, [path, saver, changed, changedOnDisk, onConflicted, unwritten]);

  if (prepared === undefined) return <div ref={host} className="drawing-board h-full" />;
  if (prepared === null)
    return (
      <div ref={host} className="p-6 text-center text-graphite">
        This Drawing can’t be read
      </div>
    );
  return (
    <div ref={host} className="drawing-board h-full" data-drawing={ready ? path : undefined}>
      <Excalidraw
        initialData={prepared.data}
        excalidrawAPI={(a) => {
          board.current = a;
          fit(a, prepared.fitted, () => setReady(true));
          setApi(a);
        }}
        UIOptions={UI}
        theme={scheme}
        viewModeEnabled={readOnly}
        renderTopRightUI={() => (
          <span className="self-center px-2 text-small text-pencil">{title}</span>
        )}
        onChange={(elements, appState, files) => {
          // Read-only: never written, or the `trashed` entry would go.
          if (readOnly || appState.isLoading) return;
          const state = kept(appState);
          // Plain white chosen on the board shows as the Theme's canvas too, as it does on opening.
          const show = shownBackground(own.current);
          if (appState.viewBackgroundColor !== show)
            board.current?.updateScene({
              appState: { viewBackgroundColor: show },
              captureUpdate: CaptureUpdateAction.NEVER,
            });
          const real = changed(hashElementsVersion(elements), state, () =>
            serializeAsJSON(elements, state, files, 'local'),
          );
          if (real) onDrawn(path);
        }}
      />
    </div>
  );
}
