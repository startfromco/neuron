import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { Annotation, Compartment, EditorState, Transaction, type Text } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { addTag, frontmatterEnd, isFavourite, removeTag, tags } from '../shared/frontmatter';
import type { Files } from '../shared/notebook';
import { attachments } from './attachments';
import type { OpenNote } from './commands';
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
import { titleOf } from '../shared/notebook';
import { look, peekState } from './peek';
import { findIn, goCurrent, goSearch, searchInNote, setSearch, stepSearch } from './searchInNote';

const extensions = [
  livePreview,
  searchInNote,
  links,
  history(),
  // Esc belongs to the window: it puts the Note away rather than collapsing the selection.
  // Command+I is Format: Italic, not selecting the parent syntax.
  keymap.of([
    ...defaultKeymap.filter((binding) => binding.key !== 'Escape' && binding.key !== 'Mod-i'),
    ...historyKeymap,
  ]),
  look,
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

/** The view showing each Note: the same Note in both Panes is two views of one Tab, kept in step. */
const shownIn = new Map<EditorView, string>();
const mirrored = Annotation.define<boolean>();

/** Copies `view`'s typing into the other view of its Note, outside that view's undo. */
function mirror(trs: readonly Transaction[], view: EditorView) {
  const path = shownIn.get(view);
  for (const [other, p] of shownIn)
    if (other !== view && p === path)
      for (const tr of trs)
        if (tr.docChanged && !tr.annotation(mirrored))
          other.dispatch({
            changes: tr.changes,
            annotations: [mirrored.of(true), Transaction.addToHistory.of(false)],
            filter: false,
          });
}

type Props = {
  path: string;
  /** Its Pane has focus, so the Editor may take it. */
  focused: boolean;
  /** Each Open note's editor state, kept while its Tab is open, so switching back keeps text, cursor and undo. */
  states: Map<string, EditorState>;
  onUnreadable: (path: string) => void;
  /** An archived Note: it shows in Read mode only. */
  readOnly?: boolean;
  saver: ReturnType<typeof autosave>;
  /** The Note that shows and its view, for changes from outside; null while none shows. */
  liveRef: RefObject<({ path: string } & OpenNote) | null>;
  /** Every change to the text. */
  onEdit: (path: string, doc: Text) => void;
  /** A new Note not yet written: it starts empty, with its Title ready to type. */
  unwritten: boolean;
  /** A Title typed, on Enter or leaving the Title (and Esc for a new Note): it writes a new Note and renames a written one. */
  onTitle: (path: string, title: string) => void;
  /** Opens Search in Note filled with `query` when `path` is shown; a new object each time (Search uses this). */
  find?: { path: string; query: string };
  /** Every Note in the Notebook and in the Archive, by path, which Links resolve against. */
  notes: Notes;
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

type Notes = { notes: readonly string[]; archived: readonly string[] };
const contextOf = (path: string, { notes, archived }: Notes, files: Files | null) => ({
  path,
  notes,
  archived,
  files: files?.files,
  root: files?.root,
});
const stale = (
  state: EditorState,
  path: string,
  { notes, archived }: Notes,
  files: Files | null,
) => {
  const c = state.field(linkContext, false);
  return (
    c?.notes !== notes || c.archived !== archived || c.files !== files?.files || c.path !== path
  );
};

/** A followed Link's Note, opened at its heading, or at the top. */
export type Jump = { path: string; heading: string | null };

/** What React shows for `state`: the tag row, and Search in Note's field (null when closed). */
type Row = {
  tags: string[];
  favourite: boolean;
  read: boolean;
  search: { query: string; count: string } | null;
};

function rowOf(state: EditorState): Row {
  const found = findIn(state);
  const head = state.sliceDoc(0, state.field(bodyStart));
  return {
    tags: tags(head),
    favourite: isFavourite(head),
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
  a.favourite === b.favourite &&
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
  focused,
  states,
  onUnreadable,
  readOnly = false,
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
  const title = useRef<HTMLTextAreaElement>(null);
  const latest = useRef({ notes, files, onAttached, jump, onFollow, focused });
  const landed = useRef<Jump | null>(null);
  useEffect(() => {
    latest.current = { notes, files, onAttached, jump, onFollow, focused };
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
  const [row, setRow] = useState<Row>({
    tags: [],
    favourite: false,
    read: false,
    search: null,
  });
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
        mirror(trs, view);
      },
    });
    view.current = v;
    return () => v.destroy();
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
      shownIn.set(v, path);
      liveRef.current = { path, view: v, find: () => openSearch(v, field), readOnly };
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
      if (latest.current.focused) {
        if (unwritten && title.current) title.current.select();
        else v.focus();
      }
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
          const fresh = create(doc);
          const state = readOnly ? fresh.update({ effects: toggleReadMode.of(null) }).state : fresh;
          saver.opened(path, state.doc);
          states.set(path, state);
          show(state);
        },
        () => current && onUnreadable(path),
      );
    return () => {
      current = false;
      shownIn.delete(v);
      setShown(null);
      // A new Note's state is kept on every edit, and once written App puts its Frontmatter in it.
      if (el.dataset.note === path && !unwritten) states.set(path, v.state);
      if (liveRef.current?.path === path) liveRef.current = null;
      delete el.dataset.note;
      void saver.save(); // switching Tab, Esc, closing the Tab
    };
  }, [path, unwritten, readOnly, states, onUnreadable, saver, liveRef, onEdit, land]);

  // Switch Pane or a click brings focus back to the Note.
  useEffect(() => {
    if (focused && host.current!.dataset.note) view.current!.focus();
  }, [focused]);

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

  const commitTitle = (input: HTMLTextAreaElement) => {
    const typed = input.value.trim();
    if (typed && typed !== titleOf(path)) onTitle(path, typed);
    else input.value = titleOf(path);
  };

  return (
    <>
      {/* On top of the Explorer, one centred column as wide as the Settings say. */}
      <div className="editor absolute inset-0 overflow-auto bg-paper">
        <div className="mx-auto max-w-(--editor-width) px-4 pt-6 pb-[40vh] font-note text-(length:--text-size) leading-[1.65]">
          {/* A textarea, so a long Title wraps instead of running out of sight. */}
          <textarea
            ref={title}
            key={path}
            rows={1}
            className="note-title mx-0 mt-0 mb-4 block w-full resize-none border-0 bg-transparent p-0 text-inherit [font-family:inherit] text-title font-bold outline-none [field-sizing:content]"
            aria-label="Title"
            aria-multiline="false"
            defaultValue={titleOf(path)}
            readOnly={readOnly}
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
            // Plain muted `#tag` words, then a faint "+ tag".
            <div className="-mt-2.5 mb-6 flex flex-wrap items-baseline gap-2.5 text-small text-pencil">
              {row.tags.map((t) => (
                <span key={t} className="group">
                  #{t}
                  {!row.read && (
                    <button
                      type="button"
                      className="invisible ml-0.5 border-0 bg-transparent p-0 text-graphite [font:inherit] group-hover:visible focus-visible:visible"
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
                    className="w-[12ch] border-0 bg-transparent p-0 text-ink [font:inherit] outline-none"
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
                  <button
                    type="button"
                    className="border-0 bg-transparent p-0 text-graphite [font:inherit]"
                    onClick={() => setAdding(true)}
                  >
                    + tag
                  </button>
                ))}
              {/* The quiet labels, at the row's right end. */}
              <span className="ml-auto flex gap-2.5 text-graphite">
                {row.favourite && <span>Favourite</span>}
                {row.read && <span>Read mode</span>}
              </span>
            </div>
          )}
          {online && shown !== path && (
            <p className="downloading flex-none text-label text-pencil tabular-nums">
              Downloading…
            </p>
          )}
          <div ref={host} />
        </div>
      </div>
      {row.search && (
        // A small field floating at the Pane's top right.
        <div className="absolute top-3 right-4 flex w-[280px] items-center gap-2.5 rounded-float border border-rule bg-sheet px-2.5 py-[5px] text-small shadow-float">
          <input
            className="min-w-0 flex-1 border-0 bg-transparent p-0 text-ink [font:inherit] outline-none placeholder:text-graphite"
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
          <output className="text-pencil tabular-nums">{row.search.count}</output>
        </div>
      )}
    </>
  );
}

/**
 * The Peek: Search's selected result, the Note in Read mode, at its first match, every match tinted.
 * It takes no clicks or keys; the cursor stays in Search's field.
 */
export function Peek({
  path,
  query,
  notes,
  files,
}: {
  path: string;
  query: string;
  notes: Notes;
  files: Files | null;
}) {
  const host = useRef<HTMLDivElement>(null);
  // One view for every Note shown: a new selection swaps in its state.
  const view = useRef<EditorView | null>(null);
  // A new query re-highlights the shown view; only a new Note is read again.
  const latest = useRef(query);

  useEffect(() => {
    let current = true;
    const el = host.current!;
    window.neuron.readNote(path).then(
      (doc) => {
        if (!current) return;
        const state = peekState(doc, latest.current, contextOf(path, notes, files));
        if (view.current) view.current.setState(state);
        else view.current = new EditorView({ parent: el, state });
        goCurrent(view.current);
        el.dataset.note = path; // the budget harness waits for this
      },
      () => {}, // unreadable: the Peek stays blank, and Enter reports it as usual
    );
    return () => {
      current = false;
      delete el.dataset.note;
      view.current?.setState(EditorState.create()); // blank until the next Note is read
    };
  }, [path, notes, files]);

  useEffect(
    () => () => {
      view.current?.destroy();
      view.current = null;
    },
    [],
  );

  useEffect(() => {
    latest.current = query;
    // Re-tint once typing settles, so a 1 MB Note shown doesn't cost every keystroke.
    const settled = setTimeout(() => {
      const v = view.current;
      if (v?.state.doc.length && findIn(v.state)?.query !== query) goSearch(v, setSearch.of(query));
    }, 150);
    return () => clearTimeout(settled);
  }, [query]);

  return (
    <div className="pointer-events-none mx-auto max-w-(--editor-width) px-4 pt-6 pb-[40vh] font-note text-(length:--text-size) leading-[1.65]">
      <div className="mb-4 text-title font-bold">{titleOf(path)}</div>
      <div ref={host} />
    </div>
  );
}
