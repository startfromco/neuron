import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { Compartment, EditorState, type Text } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { addTag, frontmatterEnd, removeTag, tags } from '../shared/frontmatter';
import type { Files } from '../shared/notebook';
import { attachments } from './attachments';
import type { autosave } from './autosave';
import { TAG } from '../shared/search-query';
import { typeName } from './explorer';
import {
  followLink,
  headingLine,
  openAttachment,
  linkContext,
  links,
  setLinkContext,
  type Followed,
} from './links';
import {
  bodyStart,
  embedsIn,
  livePreview,
  readMode,
  setEmbeds,
  toggleReadMode,
} from './livePreview';
import { titleOf } from './navigation';
import { findIn, goSearch, searchInNote, setSearch, stepSearch } from './searchInNote';

const extensions = [
  livePreview,
  searchInNote,
  links,
  history(),
  // Esc belongs to the window: it puts the Note away rather than collapsing the selection.
  keymap.of([...defaultKeymap.filter((binding) => binding.key !== 'Escape'), ...historyKeymap]),
  EditorView.lineWrapping,
  EditorView.theme({
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.65' },
    '.cm-content': { padding: '0', caretColor: 'var(--text)' },
    '.cm-line': { padding: '0' },
  }),
];

// Each shown state gets the listener and Link following for the path it shows under, so a new Note keeps its state once written.
const listen = new Compartment();
const create = (doc: string) =>
  EditorState.create({
    doc,
    selection: { anchor: Math.max(frontmatterEnd(doc), 0) },
    // Where Links resolve from is set as the state shows, so a written new Note follows its new path.
    extensions: [extensions, linkContext, listen.of([])],
  });

type Props = {
  path: string;
  /** Each Open note's editor state, kept while its Tab is open, so switching back keeps text, cursor and undo. */
  states: Map<string, EditorState>;
  onUnreadable: (path: string) => void;
  saver: ReturnType<typeof autosave>;
  /** The Note that shows and its view, for changes from outside; null while none shows. */
  liveRef: RefObject<{ path: string; view: EditorView } | null>;
  /** Every change to the text. */
  onEdit: (path: string, doc: Text) => void;
  /** A new Note not yet written: it starts empty, with its Title ready to type. */
  unwritten: boolean;
  /** A Title typed, on Enter or leaving the Title (and Esc for a new Note): it writes a new Note and renames a written one. */
  onTitle: (path: string, title: string) => void;
  /** Opens Search in Note filled with `query` when `path` is shown; a new object each time (Search uses this). */
  find?: { path: string; query: string };
  /** Every Note in the Notebook, by path, which Links resolve against. */
  notes: readonly string[];
  /** The Notebook's other files, which Embeds resolve against; null until read. */
  files: Files | null;
  /** Reads the Notebook's files again, after a paste or drop saved one. */
  onAttached: () => Promise<unknown>;
  /** Where the last followed Link lands. */
  jump: Jump | null;
  onFollow: (link: Followed, from: string) => void;
  /** Online-only: "Downloading…" shows until its text has been read. */
  online: boolean;
};

const contextOf = (path: string, notes: readonly string[], files: Files | null) => ({
  path,
  notes,
  files: files?.files,
  root: files?.root,
});
const stale = (state: EditorState, path: string, notes: readonly string[], files: Files | null) => {
  const c = state.field(linkContext, false);
  return c?.notes !== notes || c.files !== files?.files || c.path !== path;
};

/** A followed Link's Note, opened at its heading, or at the top. */
export type Jump = { path: string; heading: string | null };

/** What React shows for `state`: the tag row, and Search in Note's field (null when closed). */
type Row = { tags: string[]; read: boolean; search: { query: string; count: string } | null };

function rowOf(state: EditorState): Row {
  const found = findIn(state);
  return {
    tags: tags(state.sliceDoc(0, state.field(bodyStart))),
    read: state.field(readMode),
    search: found && {
      query: found.query,
      count: !found.query
        ? ''
        : found.matches.length
          ? `${found.current + 1} of ${found.matches.length}`
          : 'No matches',
    },
  };
}
const sameRow = (a: Row, b: Row) =>
  a.read === b.read &&
  a.tags.join('\n') === b.tags.join('\n') &&
  a.search?.query === b.search?.query &&
  a.search?.count === b.search?.count;

/** Opens Search in Note (keeping its query if already open, unless given one) and focuses its field. */
function openSearch(v: EditorView, field: RefObject<HTMLInputElement | null>, query?: string) {
  goSearch(v, setSearch.of(query ?? findIn(v.state)?.query ?? ''));
  requestAnimationFrame(() => field.current?.select());
}

/** The Editor View: the Title on its own line, the tag row, then the Note in CodeMirror. */
export function Editor({
  path,
  states,
  onUnreadable,
  saver,
  liveRef,
  onEdit,
  unwritten,
  onTitle,
  find,
  notes,
  files,
  onAttached,
  jump,
  onFollow,
  online,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  const title = useRef<HTMLInputElement>(null);
  const latest = useRef({ notes, files, onAttached, jump, onFollow });
  const landed = useRef<Jump | null>(null);
  useEffect(() => {
    latest.current = { notes, files, onAttached, jump, onFollow };
  });

  /** Moves to the followed Link's heading, or the top of the body, once per follow. */
  const land = useCallback((v: EditorView, path: string) => {
    const j = latest.current.jump;
    if (!j || j === landed.current || j.path !== path) return;
    landed.current = j;
    const line = j.heading === null ? null : headingLine(v.state, j.heading);
    const at = line === null ? v.state.field(bodyStart) : v.state.doc.line(line).from;
    v.dispatch({
      selection: { anchor: at },
      effects: EditorView.scrollIntoView(at, { y: 'start' }),
    });
  }, []);
  const field = useRef<HTMLInputElement>(null);
  const [shown, setShown] = useState<string | null>(null);
  const found = useRef<Props['find']>(undefined);
  const [row, setRow] = useState<Row>({ tags: [], read: false, search: null });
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
    // shortcut: a plain key handler; the Command palette ticket makes Command+E and Command+F Commands.
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (e.key === 'e') {
        e.preventDefault();
        v.dispatch({ effects: toggleReadMode.of(null) });
        if (!v.state.readOnly) v.focus();
      } else if (e.key === 'f') {
        e.preventDefault();
        openSearch(v, field);
      }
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
    const reading = new Set<string>();
    /** Reads embedded Notes in: an open one's latest text, else the file as saved. */
    const readEmbeds = (paths: string[]) => {
      for (const p of paths) {
        if (reading.has(p)) continue;
        reading.add(p);
        Promise.resolve(states.get(p)?.doc.toString() ?? window.neuron.readNote(p)).then(
          (text) => {
            reading.delete(p);
            if (current) v.dispatch({ effects: setEmbeds.of(new Map([[p, text]])) });
          },
          () => {}, // unreadable: it shows empty, and is not asked for again until shown again
        );
      }
    };
    const show = (state: EditorState) => {
      const { notes, files } = latest.current;
      if (stale(state, path, notes, files))
        state = state.update({ effects: setLinkContext.of(contextOf(path, notes, files)) }).state;
      v.setState(state);
      liveRef.current = { path, view: v };
      v.dispatch({
        effects: listen.reconfigure([
          followLink.of((link) => latest.current.onFollow(link, path)),
          openAttachment.of((file) => void window.neuron.openAttachment(file)),
          attachments(path, () => latest.current.onAttached()),
          EditorView.updateListener.of((u) => {
            readEmbeds(embedsIn(u.state, true));
            if (!u.docChanged) return;
            states.set(path, u.state); // kept current, so a new Note is written with its latest text
            onEdit(path, u.state.doc);
          }),
        ]),
      });
      readEmbeds(embedsIn(v.state)); // afresh each time it shows: embedded Notes may have been saved since
      sync(state);
      setAdding(false);
      land(v, path);
      if (unwritten && title.current) title.current.select();
      else v.focus();
      el.dataset.note = path; // the budget harness waits for this
      setShown(path);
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
      setShown(null);
      // A new Note's state is kept on every edit, and once written App puts its Frontmatter in it.
      if (el.dataset.note === path && !unwritten) states.set(path, v.state);
      if (liveRef.current?.path === path) liveRef.current = null;
      delete el.dataset.note;
      void saver.save(); // switching Tab, Esc, closing the Tab
    };
  }, [path, unwritten, states, onUnreadable, saver, liveRef, onEdit, land]);

  // The Notebook changed: Links and Embeds in the showing Note resolve afresh.
  useEffect(() => {
    const v = view.current!;
    if (host.current!.dataset.note === path && stale(v.state, path, notes, files))
      v.dispatch({ effects: setLinkContext.of(contextOf(path, notes, files)) });
  }, [notes, files, path]);

  // A Link to a heading in the Note that already shows.
  useEffect(() => {
    if (jump && host.current!.dataset.note === jump.path) land(view.current!, jump.path);
  }, [jump, land]);

  // Opens Search in Note for `find` once, as soon as its Note is shown, at the first match.
  useEffect(() => {
    if (!find || find === found.current || shown !== find.path) return;
    found.current = find;
    const v = view.current!;
    v.dispatch({ selection: { anchor: v.state.field(bodyStart) } });
    openSearch(v, field, find.query);
  }, [find, shown]);

  const commitTitle = (input: HTMLInputElement) => {
    const typed = input.value.trim();
    if (typed && typed !== titleOf(path)) onTitle(path, typed);
    else input.value = titleOf(path);
  };

  return (
    <>
      <div className="editor">
        <div className="page">
          <input
            ref={title}
            key={path}
            className="note-title"
            aria-label="Title"
            defaultValue={titleOf(path)}
            onChange={(e) => typeName(e.currentTarget)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !unwritten) {
                // Esc takes back what was typed in a written Note's Title, and the Note stays.
                e.preventDefault();
                e.currentTarget.value = titleOf(path);
                view.current!.focus();
                return;
              }
              if (e.key === 'Escape') commitTitle(e.currentTarget); // and Esc puts the Note away
              if (e.key !== 'Enter') return;
              e.preventDefault();
              commitTitle(e.currentTarget);
              view.current!.focus();
            }}
            onBlur={(e) => commitTitle(e.currentTarget)}
          />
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
          {online && shown !== path && <p className="downloading">Downloading…</p>}
          <div ref={host} />
        </div>
      </div>
      {row.search && (
        <div className="search-in-note">
          <input
            ref={field}
            aria-label="Search in Note"
            placeholder="Search in Note"
            value={row.search.query}
            onChange={(e) => goSearch(view.current!, setSearch.of(e.currentTarget.value))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                goSearch(view.current!, stepSearch.of(e.shiftKey ? -1 : 1));
              } else if (e.key === 'Escape') {
                e.preventDefault(); // Esc closes Search in Note, not the Note
                view.current!.dispatch({ effects: setSearch.of(null) });
                view.current!.focus();
              }
            }}
          />
          <output>{row.search.count}</output>
        </div>
      )}
    </>
  );
}
