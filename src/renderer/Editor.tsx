import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { Compartment, EditorState, type Text } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { useEffect, useRef, useState } from 'react';
import { addTag, frontmatterEnd, removeTag, tags } from '../shared/frontmatter';
import type { autosave } from './autosave';
import { typeName } from './explorer';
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

// Each shown state gets the listener for the path it shows under, so a new Note keeps its state once written.
const listen = new Compartment();
const create = (doc: string) =>
  EditorState.create({
    doc,
    selection: { anchor: Math.max(frontmatterEnd(doc), 0) },
    extensions: [extensions, listen.of([])],
  });

type Props = {
  path: string;
  /** Each Open note's editor state, kept while its Tab is open, so switching back keeps text, cursor and undo. */
  states: Map<string, EditorState>;
  onUnreadable: (path: string) => void;
  saver: ReturnType<typeof autosave>;
  /** Every change to the text. */
  onEdit: (path: string, doc: Text) => void;
  /** A new Note not yet written: it starts empty, with its Title ready to type. */
  unwritten: boolean;
  /** A Title typed for the new Note, on Enter, Esc or leaving the Title. */
  onTitle: (path: string, title: string) => void;
};

type Row = { tags: string[]; read: boolean };

/** What the tag row shows for `state`. */
function rowOf(state: EditorState): Row {
  return { tags: tags(state.sliceDoc(0, state.field(bodyStart))), read: state.field(readMode) };
}
const sameRow = (a: Row, b: Row) => a.read === b.read && a.tags.join('\n') === b.tags.join('\n');

/** The Editor View: the Title on its own line, the tag row, then the Note in CodeMirror. */
export function Editor({ path, states, onUnreadable, saver, onEdit, unwritten, onTitle }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  const title = useRef<HTMLInputElement>(null);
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
      v.dispatch({
        effects: listen.reconfigure(
          EditorView.updateListener.of((u) => {
            if (!u.docChanged) return;
            states.set(path, u.state); // kept current, so a new Note is written with its latest text
            onEdit(path, u.state.doc);
          }),
        ),
      });
      sync(state);
      setAdding(false);
      if (title.current) title.current.select();
      else v.focus();
      el.dataset.note = path; // the budget harness waits for this
    };
    const kept = states.get(path);
    if (kept) show(kept);
    else if (unwritten) {
      const state = create('');
      states.set(path, state);
      show(state);
    } else
      window.neuron.readNote(path).then(
        (doc) => {
          if (!current) return;
          const state = create(doc);
          saver.opened(path, state.doc);
          states.set(path, state);
          show(state);
        },
        () => current && onUnreadable(path),
      );
    return () => {
      current = false;
      // A new Note's state is kept on every edit, and once written App puts its Frontmatter in it.
      if (el.dataset.note === path && !unwritten) states.set(path, v.state);
      delete el.dataset.note;
      void saver.save(); // switching Tab, Esc, closing the Tab
    };
  }, [path, unwritten, states, onUnreadable, saver, onEdit]);

  const commitTitle = (input: HTMLInputElement) => {
    const typed = input.value.trim();
    if (typed && typed !== titleOf(path)) onTitle(path, typed);
    else input.value = titleOf(path);
  };

  return (
    <div className="editor">
      <div className="page">
        {unwritten ? (
          <input
            ref={title}
            key={path}
            className="note-title"
            aria-label="Title"
            defaultValue={titleOf(path)}
            onChange={(e) => typeName(e.currentTarget)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') commitTitle(e.currentTarget); // and Esc puts the Note away
              if (e.key !== 'Enter') return;
              e.preventDefault();
              commitTitle(e.currentTarget);
              view.current!.focus();
            }}
            onBlur={(e) => commitTitle(e.currentTarget)}
          />
        ) : (
          <h1 className="note-title">{titleOf(path)}</h1>
        )}
        {/* A new Note gets its Frontmatter once written, so tags wait until then. */}
        {!unwritten && (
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
        )}
        <div ref={host} />
      </div>
    </div>
  );
}
