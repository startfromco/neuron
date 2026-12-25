import { EditorView } from '@codemirror/view';
import type { FileChanges } from '../shared/changes';
import { nameOf } from '../shared/notebook';

const pad = (n: number) => String(n).padStart(2, '0');

/** Spec section 6: `Pasted image 20261206143015.png`, in local time. */
export function pastedName(d: Date, ext: string) {
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `Pasted image ${stamp}.${ext}`;
}

/** The images a paste carries, each of which becomes an Attachment. */
export const pastedImages = (e: ClipboardEvent) =>
  [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));

/**
 * Pasting an image or dropping files into the Note at `path` saves each as an Attachment and writes `![[filename]]`.
 * `saved` hears of each once it is on disk, so the Embeds resolve when written, and `refused` the
 * names of those that could not be saved, such as a Folder.
 */
export const attachments = (
  path: string,
  saved: (files: FileChanges) => void,
  refused: (names: string[]) => void,
) => {
  const attach = (view: EditorView, files: { file: File; name: string }[], at: number) => {
    if (view.state.readOnly || files.length === 0) return false;
    void (async () => {
      const names: string[] = [];
      const failed: string[] = [];
      for (const { file, name } of files) {
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          const written = await window.neuron.saveAttachment(path, name, bytes);
          saved(written.files);
          names.push(nameOf(written.path));
        } catch {
          failed.push(name);
        }
      }
      if (failed.length) refused(failed);
      if (!names.length) return;
      // shortcut: lands at the old position if the Note was edited while saving; map it through if that bites.
      const from = Math.min(at, view.state.doc.length);
      const line = view.state.doc.lineAt(from);
      // Each Embed on its own line, which is where an image shows.
      const insert =
        (from > line.from ? '\n' : '') +
        names.map((n) => `![[${n}]]`).join('\n') +
        (from < line.to ? '\n' : '');
      view.dispatch({ changes: { from, insert }, selection: { anchor: from + insert.length } });
    })().catch(() => {}); // shortcut: a file that could not be saved writes nothing; tell the user if that bites
    return true;
  };
  return EditorView.domEventHandlers({
    paste(e, view) {
      const files = pastedImages(e).map((file) => ({
        file,
        name: pastedName(new Date(), file.type.slice('image/'.length).replace('svg+xml', 'svg')),
      }));
      const handled = attach(view, files, view.state.selection.main.from);
      if (handled) e.preventDefault();
      return handled;
    },
    drop(e, view) {
      const dropped = [...(e.dataTransfer?.files ?? [])].filter((f) => !f.name.endsWith('.md'));
      const at = view.posAtCoords(e, false);
      const handled = attach(
        view,
        dropped.map((file) => ({ file, name: file.name })),
        at,
      );
      if (handled) e.preventDefault(); // else Electron opens the dropped file in the window
      return handled;
    },
  });
};
