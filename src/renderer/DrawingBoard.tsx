/**
 * The Drawing board (spec section 26): Excalidraw filling the window below the Launchbar. The only
 * file that imports Excalidraw, loaded with `lazy` on the first Drawing, so launch loads none of it.
 */
import {
  CaptureUpdateAction,
  Excalidraw,
  hashElementsVersion,
  restore,
  serializeAsJSON,
} from '@excalidraw/excalidraw';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import '@excalidraw/excalidraw/index.css';
import './drawingBoard.css';
import { useEffect, useRef, useState } from 'react';
import { objectOf } from '../shared/notebook';
import type { Scheme } from '../shared/theme';
import { drawingChanges, type autosave } from './autosave';
import { shownBackground, withOwnBackground } from './boardLook';
import { boardKey, cancels } from './boardKeys';
import type { Command } from './commands';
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

/** Once the scene has loaded, fits the drawing to the window, as Excalidraw's Shift+1 does, then calls `ready`. */
const fit = (api: ExcalidrawImperativeAPI, ready: () => void) => {
  const stop = api.onChange((elements, appState) => {
    if (appState.isLoading) return;
    stop();
    if (elements.length) api.scrollToContent(undefined, { fitToContent: true, animate: false });
    ready();
  });
};

type Scene = NonNullable<Parameters<typeof restore>[0]>;

/** A Drawing's text as a scene Excalidraw can load, or null when it is not one. */
const parse = (text: string) => objectOf(text) as Scene | null;

/** Excalidraw's background for a file that names none. */
const DEFAULT_BACKGROUND = '#ffffff';

/** The Drawing's own background. */
const ownBackground = (scene: Scene) => scene.appState?.viewBackgroundColor ?? DEFAULT_BACKGROUND;

/** `scene` as the board shows it: a plain white background is the Theme's canvas. */
const shown = (scene: Scene): Scene => ({
  ...scene,
  appState: { ...scene.appState, viewBackgroundColor: shownBackground(ownBackground(scene)) },
});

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
}) {
  const [changed] = useState(() => drawingChanges(saver, path));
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
  // undefined while reading, null when it is not a Drawing Excalidraw can load.
  const [scene, setScene] = useState<Scene | null>();
  // The Drawing's own background, which its file keeps; the board may show the Theme's canvas instead.
  const own = useRef(DEFAULT_BACKGROUND);
  const load = (next: Scene | null) => {
    if (next) own.current = ownBackground(next);
    setScene(next);
  };
  const board = useRef<ExcalidrawImperativeAPI | null>(null);
  // The bench waits for `data-drawing`: the canvas drawn and ready, as `data-note` is for the Editor.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    void saver
      .save()
      // Changes a failed save kept show in place of the file until a retry writes them (spec section 16).
      .then(() => saver.unsaved(path) ?? window.neuron.readDrawing(path))
      .then(
        (text) => {
          if (!live) return;
          changed.read(text);
          load(parse(text));
        },
        () => live && setScene(null),
      );
    return () => {
      live = false;
      // Leaving the Drawing, switching Tab, closing the Tab: only the Drawing on screen stays in memory.
      void saver.save().then(() => saver.left(path));
    };
  }, [path, saver, changed]);

  useEffect(() => {
    const reload = async () => {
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
      own.current = appState.viewBackgroundColor;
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
  }, [path, saver, changed, changedOnDisk, onConflicted]);

  if (scene === undefined) return null;
  if (scene === null)
    return <div className="p-6 text-center text-graphite">This Drawing can’t be read</div>;
  return (
    <div className="drawing-board h-full" data-drawing={ready ? path : undefined}>
      <Excalidraw
        initialData={shown(scene)}
        excalidrawAPI={(a) => {
          board.current = a;
          fit(a, () => setReady(true));
          setApi(a);
        }}
        UIOptions={UI}
        theme={scheme}
        viewModeEnabled={readOnly}
        renderTopRightUI={() => (
          <span className="self-center px-2 text-small text-pencil">{title}</span>
        )}
        onChange={(elements, appState, files) =>
          readOnly || // never written, or the `trashed` entry would go
          appState.isLoading ||
          changed(hashElementsVersion(elements), withOwnBackground(appState, own.current), () =>
            serializeAsJSON(elements, withOwnBackground(appState, own.current), files, 'local'),
          )
        }
      />
    </div>
  );
}
