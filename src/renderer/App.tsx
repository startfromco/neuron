import type { EditorState } from '@codemirror/state';
import { useHotkeys } from '@tanstack/react-hotkeys';
import { useCallback, useEffect, useMemo, useReducer, useState, type MouseEvent } from 'react';
import type { ExplorerState, Folder } from '../shared/notebook';
import { commands, type Command, type Context } from './commands';
import { Editor } from './Editor';
import { Explorer } from './ExplorerView';
import { reduce, restore, titleOf } from './navigation';
import { notesOf } from './palette';
import { Palette } from './PaletteView';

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

/** The window: top bar, Tab list, and the Pane with the Explorer and the Editor on top of it. */
export function App({ saved }: { saved: ExplorerState }) {
  const [nav, dispatch] = useReducer(reduce, saved, (s) => restore(s.tabs, s.selected));
  const [states] = useState(() => new Map<string, EditorState>());
  const showing = nav.active === null ? null : nav.tabs[nav.active]!;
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

  if (showing && recent[0] !== showing)
    setRecent([showing, ...recent.filter((path) => path !== showing)]);

  const context: Context = { nav, dispatch, togglePalette: () => setPalette((open) => !open) };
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

  // shortcut: a quit within SAVE_PAUSE of the last change loses it; save on quit if that bites.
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

  return (
    <div className="window">
      <header className="top-bar">
        <button type="button" aria-label="Favourites" disabled>
          {icon(STAR)}
        </button>
        <button
          type="button"
          aria-label="Explorer"
          className={showing === null ? 'lit' : undefined}
          tabIndex={-1}
          onMouseDown={keepFocus}
          onClick={() => dispatch({ type: 'icon', view: 'explorer' })}
        >
          {icon(LIST)}
        </button>
        <button type="button" aria-label="Search" disabled>
          {icon(LENS)}
        </button>
      </header>
      <main className="pane">
        <Explorer
          tree={tree}
          saved={saved}
          selected={nav.selected}
          onSelect={onSelect}
          onOpen={onOpen}
          covered={showing !== null}
        />
        {showing !== null && <Editor path={showing} states={states} onUnreadable={onUnreadable} />}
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
          onClose={() => setPalette(false)}
        />
      )}
    </div>
  );
}
