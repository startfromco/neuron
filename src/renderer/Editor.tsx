import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { Compartment, EditorState, type Text } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { useEffect, useRef } from 'react';
import type { autosave } from './autosave';
import { typeName } from './explorer';
import { titleOf } from './navigation';

// Plain text for now; live preview and Search in Note add their extensions here.
const extensions = [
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
  EditorState.create({ doc, extensions: [extensions, listen.of([])] });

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

/** The Editor View: the Title on its own line, then the Note in CodeMirror. */
export function Editor({ path, states, onUnreadable, saver, onEdit, unwritten, onTitle }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  const title = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const v = new EditorView({ parent: host.current! });
    view.current = v;
    return () => v.destroy();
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
        <div ref={host} />
      </div>
    </div>
  );
}
