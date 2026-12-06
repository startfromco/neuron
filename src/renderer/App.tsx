import type { EditorState, TransactionSpec } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { useHotkeys } from '@tanstack/react-hotkeys';
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type MouseEvent,
} from 'react';
import type { Folder, Opened } from '../shared/notebook';
import { autosave } from './autosave';
import { commands, type Command, type Context } from './commands';
import { Editor } from './Editor';
import { Explorer } from './ExplorerView';
import { reduce, restore, titleOf } from './navigation';
import { diskChanged } from './outside';
import { notesOf } from './palette';
import { Palette } from './PaletteView';
import { Search } from './SearchView';

const SAVE_PAUSE = 300;

// Tab list and top-bar clicks leave focus in the Pane.
const keepFocus = (e: MouseEvent) => e.preventDefault();

const icon = (d: string) => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <path d={d} fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
  </svg>
);
const STAR = 'M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z';
const LIST = 'M2.5 4h11M2.5 8h11M2.5 12h11';
const LENS = 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM10.2 10.2l3.3 3.3';

/** The window: top bar, Tab list, and the Pane with the Explorer, the Editor on top of it and Search on top of either. */
export function App({ saved }: { saved: Opened }) {
  const [nav, dispatch] = useReducer(reduce, saved, (s) => restore(s.tabs, s.selected));
  const [states] = useState(() => new Map<string, EditorState>());
  const showing = nav.active === null ? null : nav.tabs[nav.active]!;
  const [failed, setFailed] = useState(false);
  const [saver] = useState(() => autosave(window.neuron.writeNote, setFailed));
  const live = useRef<{ path: string; view: EditorView } | null>(null);
  const [conflicted, setConflicted] = useState<string | null>(null);
  const latest = useRef(nav);
  useEffect(() => {
    latest.current = nav;
  });
  const [tree, setTree] = useState<Folder | null>(saved.tree);
  const notes = useMemo(() => (tree ? notesOf(tree) : []), [tree]);
  const [palette, setPalette] = useState(false);
  // Recently opened Notes, newest first; at launch, the Tabs from the last opened.
  const [recent, setRecent] = useState(() => [...saved.tabs].reverse());

  // Draw from the saved list at once, then correct it from a fresh read.
  useEffect(() => {
    const draw = (next: Folder | null) => {
      if (!next) return;
      setTree(next);
      // Two frames: the Explorer is painted before the app counts as usable. Main heeds only the first.
      requestAnimationFrame(() => requestAnimationFrame(() => window.neuron.usable()));
    };
    draw(saved.tree);
    void window.neuron.rescan().then(draw);
  }, [saved]);

  useEffect(() => {
    const onBlur = () => void saver.save();
    window.addEventListener('blur', onBlur);
    const stop = window.neuron.onClosing(async () => {
      const { tabs, selected } = latest.current;
      await window.neuron.saveTabs({ tabs, selected });
      return saver.save();
    });
    return () => {
      window.removeEventListener('blur', onBlur);
      stop();
    };
  }, [saver]);

  // Notes changed outside Neuron (spec section 16): the Explorer redraws, Open notes follow, reload or keep a Conflicted copy.
  useEffect(() => {
    const stateOf = (path: string) =>
      live.current?.path === path ? live.current.view.state : states.get(path);
    const apply = (path: string, spec: TransactionSpec) => {
      if (live.current?.path === path) live.current.view.dispatch(spec);
      else states.set(path, states.get(path)!.update(spec).state);
      saver.opened(path, stateOf(path)!.doc);
    };
    return window.neuron.onOutsideChanges(async ({ tree, changed, removed, moved }) => {
      setTree(tree);
      for (const { from, to } of moved) {
        const state = stateOf(from);
        if (state) states.set(to, state);
        saver.renamed(from, to);
        dispatch({ type: 'rename', from, to });
      }
      for (const path of removed) {
        const state = stateOf(path);
        const saved = saver.saved(path);
        // Unsaved typing keeps the Tab; its next save puts the file back.
        if (!(state && saved && !state.doc.eq(saved))) dispatch({ type: 'closeTab', path });
      }
      for (const path of changed) {
        if (!stateOf(path)) continue; // not loaded: it reads the new text when shown
        const disk = await window.neuron.readNote(path).catch(() => null);
        const state = stateOf(path);
        const outcome =
          disk === null || !state ? null : diskChanged(state, saver.saved(path), disk);
        if (!outcome) continue;
        if (outcome.conflict !== null) {
          // shortcut: typing in the moment the copy is written goes with the reload; fine at keyboard speed.
          const copy = await window.neuron
            .writeConflictedCopy(path, outcome.conflict)
            .catch(() => null);
          if (copy === null) continue; // keep the typing in the Tab rather than lose it
          setConflicted(copy);
        }
        apply(path, diskChanged(stateOf(path)!, saver.saved(path), disk!)?.spec ?? {});
      }
    });
  }, [saver, states]);

  useEffect(() => {
    if (!conflicted) return;
    const timer = setTimeout(() => setConflicted(null), 8000);
    return () => clearTimeout(timer);
  }, [conflicted]);

  if (showing && recent[0] !== showing)
    setRecent([showing, ...recent.filter((path) => path !== showing)]);

  const context: Context = {
    nav,
    dispatch,
    togglePalette: () => setPalette((open) => !open),
    save: () => void saver.save(),
  };
  const applies = (c: Command) => !c.when || c.when(nav);
  const run = (c: Command) => {
    if (c.name !== 'Command palette') setPalette(false); // running a Command closes the palette
    c.run(context);
  };
  // Keys the Editor, the Explorer or the palette used are theirs (Esc, arrows, Enter).
  useHotkeys(
    commands.flatMap((c) =>
      c.shortcut
        ? [{ hotkey: c.shortcut, callback: () => run(c), options: { enabled: applies(c) } }]
        : [],
    ),
    { ignoreDefaultPrevented: true },
  );

  useEffect(() => {
    const timer = setTimeout(
      () => void window.neuron.saveTabs({ tabs: nav.tabs, selected: nav.selected }),
      SAVE_PAUSE,
    );
    return () => clearTimeout(timer);
  }, [nav.tabs, nav.selected]);

  useEffect(() => {
    for (const path of states.keys()) if (!nav.tabs.includes(path)) states.delete(path);
  }, [nav.tabs, states]);

  const onSelect = useCallback((path: string) => dispatch({ type: 'select', path }), []);
  const onOpen = useCallback((path: string) => dispatch({ type: 'open', path }), []);
  const onUnreadable = useCallback((path: string) => dispatch({ type: 'closeTab', path }), []);
  const onQuery = useCallback((text: string) => dispatch({ type: 'query', text }), []);

  return (
    <div className="window">
      <header className="top-bar">
        <button type="button" aria-label="Favourites" disabled>
          {icon(STAR)}
        </button>
        <button
          type="button"
          aria-label="Explorer"
          className={showing === null && !nav.search ? 'lit' : undefined}
          tabIndex={-1}
          onMouseDown={keepFocus}
          onClick={() => dispatch({ type: 'icon', view: 'explorer' })}
        >
          {icon(LIST)}
        </button>
        <button
          type="button"
          aria-label="Search"
          className={nav.search ? 'lit' : undefined}
          tabIndex={-1}
          onMouseDown={keepFocus}
          onClick={() => dispatch({ type: 'icon', view: 'search' })}
        >
          {icon(LENS)}
        </button>
        <button
          type="button"
          className="avatar"
          aria-label={`Notebook ${saved.name}`}
          title={saved.name}
          tabIndex={-1}
          onMouseDown={keepFocus}
          onClick={(e) => {
            const { left, bottom } = e.currentTarget.getBoundingClientRect();
            void window.neuron.notebookMenu({ x: Math.round(left), y: Math.round(bottom + 4) });
          }}
        >
          {Array.from(saved.name)[0]?.toUpperCase()}
        </button>
      </header>
      <main className="pane">
        <Explorer
          tree={tree}
          saved={saved}
          selected={nav.selected}
          onSelect={onSelect}
          onOpen={onOpen}
          covered={showing !== null || nav.search}
        />
        {/* Under Search the Editor unmounts (saving its Note); its state is kept in `states` and it takes focus again on return. */}
        {showing !== null && !nav.search && (
          <Editor
            path={showing}
            states={states}
            onUnreadable={onUnreadable}
            saver={saver}
            liveRef={live}
          />
        )}
        {nav.search && <Search query={nav.query} onQuery={onQuery} onOpen={onOpen} />}
        {failed && (
          <output className="save-notice">
            Couldn’t save. Your text is kept and saving will try again as you type.
          </output>
        )}
        {conflicted && (
          <output className="save-notice">
            Changed elsewhere: your typing is kept in “{titleOf(conflicted)}”.
          </output>
        )}
        <nav className="tab-list" aria-label="Tabs">
          {nav.tabs.map((path, i) => (
            <div key={path} className={i === nav.active ? 'tab active' : 'tab'}>
              <button
                type="button"
                className="tab-show"
                tabIndex={-1}
                aria-current={i === nav.active ? 'page' : undefined}
                onMouseDown={keepFocus}
                onClick={() => dispatch({ type: 'switchTo', n: i + 1 })}
              >
                <span className="tab-number">{i + 1}</span>
                {titleOf(path)}
              </button>
              <button
                type="button"
                className="tab-close"
                aria-label={`Close ${titleOf(path)}`}
                tabIndex={-1}
                onMouseDown={keepFocus}
                onClick={() => dispatch({ type: 'closeTab', path })}
              >
                ×
              </button>
            </div>
          ))}
        </nav>
      </main>
      {palette && (
        <Palette
          notes={notes}
          // The palette is open already; running it from there would only close it.
          commands={commands.filter((c) => c.name !== 'Command palette' && applies(c))}
          recent={recent}
          onOpen={(path) => {
            setPalette(false);
            dispatch({ type: 'open', path });
          }}
          onRun={run}
          onCreate={(title) => {
            setPalette(false);
            // shortcut: a refused Title (one holding : or #) does nothing visible; show why once the quiet line lands (#54).
            void window.neuron.createNote(title).then(async (path) => {
              setTree(await window.neuron.rescan());
              dispatch({ type: 'open', path });
            });
          }}
          onSearch={(text) => {
            setPalette(false);
            dispatch({ type: 'search' });
            dispatch({ type: 'query', text });
          }}
          onClose={() => setPalette(false)}
        />
      )}
    </div>
  );
}

/** A window with no Notebook yet: the add-a-Notebook step. Onboarding (#52) grows it to three steps. */
export function AddNotebook() {
  return (
    <div className="window">
      <header className="top-bar" />
      <main className="add-notebook">
        <p>Choose a folder of Notes to open as a Notebook.</p>
        <button type="button" onClick={() => void window.neuron.addNotebook()}>
          Choose a folder…
        </button>
      </main>
    </div>
  );
}
