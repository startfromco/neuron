/**
 * The Drawing board (spec section 26): Excalidraw filling the window below the Launchbar. The only
 * file that imports Excalidraw, loaded with `lazy` on the first Drawing, so launch loads none of it.
 */
import { Excalidraw, hashElementsVersion, serializeAsJSON } from '@excalidraw/excalidraw';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import '@excalidraw/excalidraw/index.css';
import './drawingBoard.css';
import { useEffect, useState } from 'react';
import type { Scheme } from '../shared/theme';
import { drawingChanges, type autosave } from './autosave';
import { boardKey, cancels } from './boardKeys';
import type { Command } from './commands';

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

/** Once the scene has loaded, fits the drawing to the window, as Excalidraw's Shift+1 does. */
const fit = (api: ExcalidrawImperativeAPI) => {
  const stop = api.onChange((elements, appState) => {
    if (appState.isLoading) return;
    stop();
    if (elements.length) api.scrollToContent(undefined, { fitToContent: true, animate: false });
  });
};

/**
 * Reads `path` once per mount, after any save still due, and shows it, titled `title`, in the
 * Notebook's `scheme`; leaving unmounts it, so returning re-reads with undo afresh. Real changes
 * autosave through `saver`; leaving saves at once.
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
  const [scene, setScene] = useState<object | null>();
  useEffect(() => {
    let live = true;
    void saver
      .save()
      .then(() => window.neuron.readDrawing(path))
      .then((text) => JSON.parse(text) as unknown)
      .then(
        (json) => live && setScene(json && typeof json === 'object' ? json : null),
        () => live && setScene(null),
      );
    return () => {
      live = false;
      void saver.save(); // leaving the Drawing, switching Tab, closing the Tab
    };
  }, [path, saver]);
  if (scene === undefined) return null;
  if (scene === null)
    return <div className="p-6 text-center text-graphite">This Drawing can’t be read</div>;
  return (
    <div className="drawing-board h-full">
      <Excalidraw
        initialData={scene}
        excalidrawAPI={(a) => {
          fit(a);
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
          changed(hashElementsVersion(elements), appState, () =>
            serializeAsJSON(elements, appState, files, 'local'),
          )
        }
      />
    </div>
  );
}
