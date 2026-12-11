/**
 * The Drawing board (spec section 26): Excalidraw filling the window below the Launchbar. The only
 * file that imports Excalidraw, loaded with `lazy` on the first Drawing, so launch loads none of it.
 */
import { Excalidraw } from '@excalidraw/excalidraw';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import '@excalidraw/excalidraw/index.css';
import './drawingBoard.css';
import { useEffect, useState } from 'react';
import type { Scheme } from '../shared/theme';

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
 * Reads `path` once per mount and shows it, titled `title`, in the Notebook's `scheme`; leaving
 * unmounts it, so returning re-reads with undo afresh. Nothing is written: saving is a later ticket.
 */
export default function DrawingBoard({
  path,
  title,
  scheme,
}: {
  path: string;
  title: string;
  scheme: Scheme;
}) {
  // undefined while reading, null when it is not a Drawing Excalidraw can load.
  const [scene, setScene] = useState<object | null>();
  useEffect(() => {
    let live = true;
    window.neuron
      .readDrawing(path)
      .then((text) => JSON.parse(text) as unknown)
      .then(
        (json) => live && setScene(json && typeof json === 'object' ? json : null),
        () => live && setScene(null),
      );
    return () => {
      live = false;
    };
  }, [path]);
  if (scene === undefined) return null;
  if (scene === null)
    return <div className="p-6 text-center text-graphite">This Drawing can’t be read</div>;
  return (
    <div className="drawing-board h-full">
      <Excalidraw
        initialData={scene}
        excalidrawAPI={fit}
        UIOptions={UI}
        theme={scheme}
        renderTopRightUI={() => (
          <span className="self-center px-2 text-small text-pencil">{title}</span>
        )}
      />
    </div>
  );
}
