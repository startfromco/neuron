import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { addTag, frontmatterEnd, removeTag, tags } from '../shared/frontmatter';
import type { autosave } from './autosave';
import { bodyStart, livePreview, readMode, TAG, toggleReadMode } from './livePreview';
import { titleOf } from './navigation';

// Search in Note adds its extensions here.
const extensions = [
  livePreview,
  history(),
  // Esc belongs to the window: it puts the Note away rather than collapsing the selection.
  keymap.of([...defaultKeymap.filter((binding) => binding.key !== 'Escape'), ...historyKeymap]),
  EditorView.lineWrapping,
  EditorView.theme({
    '&': { fontSize: '15px' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.65' },
    '.cm-content': { padding: '0', caretColor: 'var(--text)' },
    '.cm-line': { padding: '0' },
  }),
];

type Props = {
  path: string;
  /** Each Open note's editor state, kept while its Tab is open, so switching back keeps text, cursor and undo. */
  states: Map<string, EditorState>;
  onUnreadable: (path: string) => void;
  saver: ReturnType<typeof autosave>;
  /** The Note that shows and its view, for changes from outside; null while none shows. */
  liveRef: RefObject<{ path: string; view: EditorView } | null>;
};

type Row = { tags: string[]; read: boolean };

/** What the tag row shows for `state`. */
function rowOf(state: EditorState): Row {
  return { tags: tags(state.sliceDoc(0, state.field(bodyStart))), read: state.field(readMode) };
}
const sameRow = (a: Row, b: Row) => a.read === b.read && a.tags.join('\n') === b.tags.join('\n');

/** The Editor View: the Title on its own line, the tag row, then the Note in CodeMirror. */
export function Editor({ path, states, onUnreadable, saver, liveRef }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  const [row, setRow] = useState<Row>({ tags: [], read: false });
  const [adding, setAdding] = useState(false);
  const sync = (state: EditorState) =>
    setRow((was) => {
      const next = rowOf(state);
      return sameRow(was, next) ? was : next;
    });

  /** Rewrites only the Frontmatter, as one undoable change past the filter that guards it. */
  const editTags = (edit: (head: string) => string) => {
    const v = view.current!;
    const end = v.state.field(bodyStart);
    v.dispatch({
      changes: { from: 0, to: end, insert: edit(v.state.sliceDoc(0, end)) },
      filter: false,
    });
  };

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      dispatchTransactions(trs, view) {
        view.update(trs);
        sync(view.state);
      },
    });
    view.current = v;
    // shortcut: a plain key handler; the Command palette ticket makes Command+E a Command.
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.key !== 'e') return;
      e.preventDefault();
      v.dispatch({ effects: toggleReadMode.of(null) });
      if (!v.state.readOnly) v.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      v.destroy();
    };
  }, []);

  useEffect(() => {
    const v = view.current!;
    const el = host.current!;
    let current = true;
    const show = (state: EditorState) => {
      v.setState(state);
      liveRef.current = { path, view: v };
      sync(state);
      setAdding(false);
      v.focus();
      el.dataset.note = path; // the budget harness waits for this
    };
    const kept = states.get(path);
    if (kept) show(kept);
    else
      window.neuron.readNote(path).then(
        (doc) => {
          if (!current) return;
          const state = EditorState.create({
            doc,
            selection: { anchor: Math.max(frontmatterEnd(doc), 0) },
            extensions: [
              extensions,
              EditorView.updateListener.of((u) => {
                // The live path: the Note may have been renamed outside since.
                if (u.docChanged) saver.edited(liveRef.current?.path ?? path, u.state.doc);
              }),
            ],
          });
          saver.opened(path, state.doc);
          states.set(path, state);
          show(state);
        },
        () => current && onUnreadable(path),
      );
    return () => {
      current = false;
      if (el.dataset.note === path) states.set(path, v.state);
      if (liveRef.current?.path === path) liveRef.current = null;
      delete el.dataset.note;
      void saver.save(); // switching Tab, Esc, closing the Tab
    };
  }, [path, states, onUnreadable, saver, liveRef]);

  return (
    <div className="editor">
      <div className="page">
        <h1 className="note-title">{titleOf(path)}</h1>
        <div className="tag-row">
          {row.tags.map((t) => (
            <span key={t} className="tag">
              #{t}
              {!row.read && (
                <button
                  type="button"
                  className="tag-remove"
                  aria-label={`Remove tag ${t}`}
                  onClick={() => editTags((head) => removeTag(head, t))}
                >
                  ×
                </button>
              )}
            </span>
          ))}
          {!row.read &&
            (adding ? (
              <input
                className="tag-input"
                aria-label="New tag"
                ref={(el) => el?.focus()}
                onBlur={() => setAdding(false)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' && e.key !== 'Escape') return;
                  e.preventDefault(); // Esc closes the field, not the Note
                  const t = e.currentTarget.value.trim().replace(/^#/, '');
                  if (e.key === 'Enter' && TAG.exec(t)?.[0] === t)
                    editTags((head) => addTag(head, t));
                  setAdding(false);
                  view.current!.focus();
                }}
              />
            ) : (
              <button type="button" className="tag-add" onClick={() => setAdding(true)}>
                + tag
              </button>
            ))}
          {row.read && <span className="read-flag">Read mode</span>}
        </div>
        <div ref={host} />
      </div>
    </div>
  );
}
