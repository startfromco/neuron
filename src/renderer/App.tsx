import type { EditorState } from '@codemirror/state';
import { useHotkeys } from '@tanstack/react-hotkeys';
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from 'react';
import { brokenPath, notesIn, resolve } from '../shared/links';
import type { Folder, Opened } from '../shared/notebook';
import { autosave } from './autosave';
import { commands as defaults, rebind, type Command, type Context } from './commands';
import { Editor, type Jump } from './Editor';
import { Explorer } from './ExplorerView';
import type { Followed } from './links';
import { reduce, restore, titleOf } from './navigation';
import { notesOf } from './palette';
import { Palette } from './PaletteView';
import { Search } from './SearchView';
import { SettingsView } from './SettingsView';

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
  const latest = useRef(nav);
  const [tree, setTree] = useState<Folder | null>(saved.tree);
  const notes = useMemo(() => (tree ? notesOf(tree) : []), [tree]);
  const paths = useMemo(() => (tree ? notesIn(tree) : []), [tree]);
  const latestPaths = useRef(paths);
  const [jump, setJump] = useState<Jump | null>(null);
  useEffect(() => {
    latest.current = nav;
    latestPaths.current = paths;
  });
  const [palette, setPalette] = useState(false);
  // Recently opened Notes, newest first; at launch, the Tabs from the last opened.
  const [recent, setRecent] = useState(() => [...saved.tabs].reverse());
  const [loaded, setLoaded] = useState(saved.settings);
  const { settings } = loaded;
  const commands = useMemo(() => rebind(defaults, settings.shortcuts), [settings.shortcuts]);

  // The settings file applies the moment it is saved; a renamed special folder leaves the Explorer.
  useEffect(
    () =>
      window.neuron.onSettings((next) => {
        setLoaded(next);
        void window.neuron.rescan().then((t) => t && setTree(t));
      }),
    [],
  );
  useEffect(() => window.neuron.onOpenSettings(() => dispatch({ type: 'settings' })), []);
  const saveSettings = (changes: Partial<typeof settings>) =>
    void window.neuron.saveSettings(changes).then(setLoaded, () => {}); // a refused save leaves the notice up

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
  const closeSettings = useCallback(() => dispatch({ type: 'esc' }), []);
  const onUnreadable = useCallback((path: string) => dispatch({ type: 'closeTab', path }), []);
  const onQuery = useCallback((text: string) => dispatch({ type: 'query', text }), []);
  // A Link opens its Note in a Tab; a Broken link first creates it beside the linking Note.
  const onFollow = useCallback(async (link: Followed, from: string) => {
    let path = resolve(link.target, from, latestPaths.current);
    if (!path) {
      const broken = brokenPath(link.target, from);
      const slash = broken.lastIndexOf('/');
      path = await window.neuron.createNote(
        broken.slice(slash + 1, -'.md'.length),
        broken.slice(0, Math.max(slash, 0)),
      );
      setTree(await window.neuron.rescan());
    }
    setJump({ path, heading: link.heading });
    dispatch({ type: 'open', path });
  }, []);

  return (
    <div
      className="window"
      style={
        {
          '--font': settings.font,
          '--text-size': `${settings.textSize}px`,
          '--editor-width': `${settings.editorWidth}px`,
        } as CSSProperties
      }
    >
      <header className="top-bar">
        <button type="button" aria-label="Favourites" disabled>
          {icon(STAR)}
        </button>
        <button
          type="button"
          aria-label="Explorer"
          className={showing === null && !nav.search && !nav.settings ? 'lit' : undefined}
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
          {settings.avatar || Array.from(saved.name)[0]?.toUpperCase()}
        </button>
      </header>
      <main className="pane">
        <Explorer
          tree={tree}
          saved={saved}
          selected={nav.selected}
          onSelect={onSelect}
          onOpen={onOpen}
          covered={showing !== null || nav.search || nav.settings}
        />
        {/* Under Search or Settings the Editor unmounts (saving its Note); its state is kept in `states` and it takes focus again on return. */}
        {showing !== null && !nav.search && !nav.settings && (
          <Editor
            path={showing}
            states={states}
            onUnreadable={onUnreadable}
            saver={saver}
            notes={paths}
            jump={jump}
            onFollow={onFollow}
          />
        )}
        {nav.search && !nav.settings && (
          <Search query={nav.query} onQuery={onQuery} onOpen={onOpen} />
        )}
        {nav.settings && (
          <SettingsView
            loaded={loaded}
            commands={commands}
            onSave={saveSettings}
            onClose={closeSettings}
          />
        )}
        {loaded.problem && !failed && (
          <output className="save-notice">
            {loaded.problem === 'invalid'
              ? 'Settings file isn’t valid JSON; using the defaults.'
              : 'Settings file is from a newer Neuron; changes aren’t saved.'}
          </output>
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
