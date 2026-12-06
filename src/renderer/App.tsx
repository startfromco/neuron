import type { EditorState } from '@codemirror/state';
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type MouseEvent,
} from 'react';
import { brokenPath, notesIn, resolve } from '../shared/links';
import type { Folder, Opened } from '../shared/notebook';
import { autosave } from './autosave';
import { Editor, type Jump } from './Editor';
import { Explorer } from './ExplorerView';
import type { Followed } from './links';
import { reduce, restore, titleOf, type Action } from './navigation';

const SAVE_PAUSE = 300;

/** The window's keys (spec section 12) that act wherever focus is. */
function action(e: KeyboardEvent): Action | undefined {
  const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
  if (e.key === 'Escape' && plain) return { type: 'esc' };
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

/** The window: top bar, Tab list, and the Pane with the Explorer and the Editor on top of it. */
export function App({ saved }: { saved: Opened }) {
  const [nav, dispatch] = useReducer(reduce, saved, (s) => restore(s.tabs, s.selected));
  const [states] = useState(() => new Map<string, EditorState>());
  const showing = nav.active === null ? null : nav.tabs[nav.active]!;
  const [failed, setFailed] = useState(false);
  const [saver] = useState(() => autosave(window.neuron.writeNote, setFailed));
  const latest = useRef(nav);
  const [tree, setTree] = useState<Folder | null>(saved.tree);
  const notes = useMemo(() => (tree ? notesIn(tree) : []), [tree]);
  const latestNotes = useRef(notes);
  const [jump, setJump] = useState<Jump | null>(null);
  useEffect(() => {
    latest.current = nav;
    latestNotes.current = notes;
  });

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
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key === 's') {
        e.preventDefault();
        void saver.save();
        return;
      }
      const a = e.defaultPrevented ? undefined : action(e); // the Editor or Explorer used it
      if (!a) return;
      e.preventDefault();
      dispatch(a);
    };
    const onBlur = () => void saver.save();
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('blur', onBlur);
    const stop = window.neuron.onClosing(async () => {
      const { tabs, selected } = latest.current;
      await window.neuron.saveTabs({ tabs, selected });
      return saver.save();
    });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', onBlur);
      stop();
    };
  }, [saver]);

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
  // A Link opens its Note in a Tab; a Broken link first creates it beside the linking Note.
  const onFollow = useCallback(async (link: Followed, from: string) => {
    let path = resolve(link.target, from, latestNotes.current);
    if (!path) {
      path = brokenPath(link.target, from);
      await window.neuron.createNote(path);
      const next = await window.neuron.rescan();
      if (next) setTree(next);
    }
    setJump({ path, heading: link.heading });
    dispatch({ type: 'open', path });
  }, []);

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
          saved={saved}
          tree={tree}
          selected={nav.selected}
          onSelect={onSelect}
          onOpen={onOpen}
          covered={showing !== null}
        />
        {showing !== null && (
          <Editor
            path={showing}
            states={states}
            onUnreadable={onUnreadable}
            saver={saver}
            notes={notes}
            jump={jump}
            onFollow={onFollow}
          />
        )}
        {failed && (
          <output className="save-notice">
            Couldn’t save. Your text is kept and saving will try again as you type.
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
