import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { useEffect, useRef } from 'react';
import { titleOf } from '../shared/notebook';
import { linkContext, relink, type Context, type Links } from './links';
import { livePreview, noteTextStyle, toggleReadMode } from './livePreview';
import { finishParse, findIn, goCurrent, goSearch, searchInNote, setSearch } from './searchInNote';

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
      noteTextStyle,
      EditorView.editable.of(false),
      linkContext.init(() => context),
      finishParse.of(doc.length <= FULL_PARSE),
    ],
  }).update({ effects: [toggleReadMode.of(null), setSearch.of(query)] }).state;
}

/**
 * The Peek: Search's selected result, the Note in Read mode, at its first match, every match tinted.
 * It takes no clicks or keys; the cursor stays in Search's field.
 */
export function Peek({
  path,
  modified,
  query,
  links,
}: {
  path: string;
  /** When the Note last changed on disk, from the listing: a new time reads it again. */
  modified: number | undefined;
  query: string;
  /** What Links and images resolve against, for any Note. */
  links: Links;
}) {
  const host = useRef<HTMLDivElement>(null);
  // One view for every Note shown: a new selection swaps in its state.
  const view = useRef<EditorView | null>(null);
  // A new query re-highlights the shown view, and new links re-resolve it; only a new or changed Note is read again.
  const currentQuery = useRef(query);
  const currentLinks = useRef(links);

  useEffect(() => {
    let current = true;
    const el = host.current!;
    window.neuron.readNote(path).then(
      (doc) => {
        if (!current) return;
        const state = peekState(doc, currentQuery.current, { ...currentLinks.current, path });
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
  }, [path, modified]);

  // A Note added, removed or moved elsewhere: the shown Note's Links resolve afresh, unread.
  useEffect(() => {
    currentLinks.current = links;
    const v = view.current;
    const effect = v && host.current!.dataset.note === path && relink(v.state, path, links);
    if (effect) v.dispatch({ effects: effect });
  }, [links, path]);

  useEffect(
    () => () => {
      view.current?.destroy();
      view.current = null;
    },
    [],
  );

  useEffect(() => {
    currentQuery.current = query;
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
