import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { useCallback, useEffect, useRef } from 'react';
import type { autosave } from './autosave';
import {
  followLink,
  headingLine,
  linkContext,
  links,
  setLinkContext,
  type Followed,
} from './links';
import { livePreview, toggleReadMode } from './livePreview';
import { titleOf } from './navigation';

// Search in Note adds its extensions here.
const extensions = [
  livePreview,
  links,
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
  /** Every Note in the Notebook, by path, which Links resolve against. */
  notes: readonly string[];
  /** Where the last followed Link lands. */
  jump: Jump | null;
  onFollow: (link: Followed, from: string) => void;
};

/** A followed Link's Note, opened at its heading, or at the top. */
export type Jump = { path: string; heading: string | null };

/** The Editor View: the Title on its own line, then the Note in CodeMirror. */
export function Editor({ path, states, onUnreadable, saver, notes, jump, onFollow }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  const latest = useRef({ notes, jump, onFollow });
  const landed = useRef<Jump | null>(null);
  useEffect(() => {
    latest.current = { notes, jump, onFollow };
  });

  /** Moves to the followed Link's heading, or the top, once per follow. */
  const land = useCallback((v: EditorView, path: string) => {
    const j = latest.current.jump;
    if (!j || j === landed.current || j.path !== path) return;
    landed.current = j;
    const line = j.heading === null ? null : headingLine(v.state, j.heading);
    const at = line === null ? 0 : v.state.doc.line(line).from;
    v.dispatch({
      selection: { anchor: at },
      effects: EditorView.scrollIntoView(at, { y: 'start' }),
    });
  }, []);

  useEffect(() => {
    const v = new EditorView({ parent: host.current! });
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
      const { notes } = latest.current;
      if (state.field(linkContext, false)?.notes !== notes)
        state = state.update({ effects: setLinkContext.of({ path, notes }) }).state;
      v.setState(state);
      land(v, path);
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
            extensions: [
              extensions,
              linkContext.init(() => ({ path, notes: latest.current.notes })),
              followLink.of((link) => latest.current.onFollow(link, path)),
              EditorView.updateListener.of((u) => {
                if (u.docChanged) saver.edited(path, u.state.doc);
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
      delete el.dataset.note;
      void saver.save(); // switching Tab, Esc, closing the Tab
    };
  }, [path, states, onUnreadable, saver, land]);

  // The Notebook changed: Links in the showing Note resolve afresh.
  useEffect(() => {
    const v = view.current!;
    if (host.current!.dataset.note === path && v.state.field(linkContext, false)?.notes !== notes)
      v.dispatch({ effects: setLinkContext.of({ path, notes }) });
  }, [notes, path]);

  // A Link to a heading in the Note that already shows.
  useEffect(() => {
    if (jump && host.current!.dataset.note === jump.path) land(view.current!, jump.path);
  }, [jump, land]);

  return (
    <div className="editor">
      <div className="page">
        <h1 className="note-title">{titleOf(path)}</h1>
        <div ref={host} />
      </div>
    </div>
  );
}
