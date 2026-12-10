import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { linkContext, type Context } from './links';
import { livePreview, toggleReadMode } from './livePreview';
import { searchInNote, setSearch } from './searchInNote';

/** How a Note's text is set, in the Editor and in Search's preview. */
export const look = [
  EditorView.lineWrapping,
  EditorView.theme({
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.65' },
    '.cm-content': { padding: '0', caretColor: 'var(--text)' },
    '.cm-line': { padding: '0' },
  }),
];

/** Search's preview of a Note: Read mode, not editable, with Search in Note on `query` from its first match. */
export function previewState(doc: string, query: string, context: Context) {
  // shortcut: embedded Notes show empty here, read them in as the Editor does if that is missed.
  return EditorState.create({
    doc,
    extensions: [
      livePreview,
      searchInNote,
      look,
      EditorView.editable.of(false),
      linkContext.init(() => context),
    ],
  }).update({ effects: [toggleReadMode.of(null), setSearch.of(query)] }).state;
}
