import type { EditorState } from '@codemirror/state';
import { useCallback, useEffect, useReducer, useState, type MouseEvent } from 'react';
import type { ExplorerState } from '../shared/notebook';
import { Editor } from './Editor';
import { Explorer } from './ExplorerView';
import { reduce, restore, titleOf, type Action } from './navigation';
import { Search } from './SearchView';

const SAVE_PAUSE = 300;

/** The window's keys (spec section 12) that act wherever focus is. */
function action(e: KeyboardEvent): Action | undefined {
  const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
  if (e.key === 'Escape' && plain) return { type: 'esc' };
  if (e.metaKey && e.shiftKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'f')
    return { type: 'search' };
  if (e.metaKey && !e.ctrlKey && !e.altKey && /^[1-9]$/.test(e.key))
    return { type: 'switchTo', n: Number(e.key) };
  if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key === 'w')
    return { type: 'close' };
  if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'Tab')
    return { type: 'step', by: e.shiftKey ? -1 : 1 };
}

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
export function App({ saved }: { saved: ExplorerState }) {
  const [nav, dispatch] = useReducer(reduce, saved, (s) => restore(s.tabs, s.selected));
  const [states] = useState(() => new Map<string, EditorState>());
  const showing = nav.active === null ? null : nav.tabs[nav.active]!;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const a = e.defaultPrevented ? undefined : action(e); // the Editor or Explorer used it
      if (!a) return;
      e.preventDefault();
      dispatch(a);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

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
      </header>
      <main className="pane">
        <Explorer
          saved={saved}
          selected={nav.selected}
          onSelect={onSelect}
          onOpen={onOpen}
          covered={showing !== null || nav.search}
        />
        {/* Under Search the Editor unmounts; its state is kept in `states` and it takes focus again on return. */}
        {showing !== null && !nav.search && (
          <Editor path={showing} states={states} onUnreadable={onUnreadable} />
        )}
        {nav.search && <Search query={nav.query} onQuery={onQuery} onOpen={onOpen} />}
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
    </div>
  );
}
