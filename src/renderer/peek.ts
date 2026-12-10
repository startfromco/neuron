import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { linkContext, type Context } from './links';
import { livePreview, toggleReadMode } from './livePreview';
import { finishParse, searchInNote, setSearch } from './searchInNote';

/** How a Note's text is set, in the Editor and in the Peek. */
export const look = [
  EditorView.lineWrapping,
  EditorView.theme({
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.65' },
    '.cm-content': { padding: '0', caretColor: 'var(--text)' },
    '.cm-line': { padding: '0' },
  }),
];

// shortcut: above 200 KB the Peek tints matches without finishing the parse, so a few in hidden marks may be tinted, finish the parse off the main thread if that is noticed.
const FULL_PARSE = 200_000;

/** The Peek of a Note: Read mode, not editable, with Search in Note on `query` from its first match. */
export function peekState(doc: string, query: string, context: Context) {
  // shortcut: embedded Notes show empty here, read them in as the Editor does if that is missed.
  return EditorState.create({
    doc,
    extensions: [
      livePreview,
      searchInNote,
      look,
      EditorView.editable.of(false),
      linkContext.init(() => context),
      finishParse.of(doc.length <= FULL_PARSE),
    ],
  }).update({ effects: [toggleReadMode.of(null), setSearch.of(query)] }).state;
}
