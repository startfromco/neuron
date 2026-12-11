// PROTOTYPE, throwaway: see index.html. No tests, no error handling, nothing is saved.
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Excalidraw, MainMenu, convertToExcalidrawElements } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import { Search, Shapes, SquareText, Star } from 'lucide-react';
import './proto.css';

window.EXCALIDRAW_ASSET_PATH = `${location.origin}/`;

const VARIANTS = [
  ['stock', 'Excalidraw as shipped, menu trimmed'],
  ['tools', 'Tools only, Title on the board'],
  ['zen', 'Bare canvas, tools float'],
];
// Neuron's stock Theme (src/shared/default-theme.json).
const THEME = {
  light: { canvas: '#fafaf8', surface: '#ffffff', text: '#1c1c1a', muted: '#52524c', faint: '#666660', border: '#e2e2de', selection: '#e6e6e1' },
  dark: { canvas: '#1b1b1a', surface: '#232322', text: '#e4e4df', muted: '#b4b4ae', faint: '#989892', border: '#30302e', selection: '#2f2f2d' },
};
const TABS = ['Floor plan · drawing', 'Meeting notes', 'Q1 roadmap · drawing', 'Reading list'];

const scene = () =>
  convertToExcalidrawElements([
    { type: 'rectangle', x: 80, y: 120, width: 200, height: 90, label: { text: 'Notebook' } },
    { type: 'rectangle', x: 420, y: 60, width: 180, height: 80, label: { text: 'Note (.md)' } },
    { type: 'ellipse', x: 420, y: 200, width: 220, height: 90, backgroundColor: '#ffec99', fillStyle: 'hachure', label: { text: 'Drawing' } },
    { type: 'arrow', x: 285, y: 150, width: 130, height: -50 },
    { type: 'arrow', x: 285, y: 180, width: 130, height: 60 },
  ]);

const param = (k, d) => new URLSearchParams(location.search).get(k) ?? d;

function App() {
  const [state, setState] = useState({
    variant: param('variant', 'stock'),
    appearance: param('appearance', 'light'),
    colours: param('colours', 'notebook'),
  });
  const { variant, appearance, colours } = state;
  const set = (patch) => {
    const next = { ...state, ...patch };
    history.replaceState(null, '', `?${new URLSearchParams(next)}`);
    setState(next);
  };
  const step = (by) => {
    const i = VARIANTS.findIndex(([k]) => k === variant);
    set({ variant: VARIANTS[(i + by + VARIANTS.length) % VARIANTS.length][0] });
  };

  // The stand-in Tab list: Command alone for 0.3 s, or the pointer at the left edge.
  const [tabs, setTabs] = useState(false);
  useEffect(() => {
    let timer;
    const down = (e) => {
      clearTimeout(timer);
      if (e.key === 'Meta' && !e.repeat) timer = setTimeout(() => setTabs(true), 300);
    };
    const up = (e) => e.key === 'Meta' && (clearTimeout(timer), setTabs(false));
    const mouse = () => clearTimeout(timer);
    addEventListener('keydown', down, true);
    addEventListener('keyup', up, true);
    addEventListener('mousedown', mouse, true);
    return () => {
      removeEventListener('keydown', down, true);
      removeEventListener('keyup', up, true);
      removeEventListener('mousedown', mouse, true);
    };
  }, []);

  const t = THEME[appearance];
  const vars = Object.fromEntries(Object.entries(t).map(([k, v]) => [`--n-${k}`, v]));
  const background = colours === 'notebook' ? THEME.light.canvas : '#ffffff';

  return (
    <div className={`window v-${variant} c-${colours}`} style={vars}>
      <header className="launchbar">
        <span className="lights"><i /><i /><i /></span>
        <button><Star size={16} strokeWidth={1.5} /></button>
        <button><SquareText size={16} strokeWidth={1.5} /></button>
        <button><Search size={16} strokeWidth={1.5} /></button>
        <button className="lit"><Shapes size={16} strokeWidth={1.5} /></button>
        {variant === 'zen' && <span className="bar-title">Floor plan</span>}
        <span className="avatar">N</span>
      </header>

      <main className="board">
        <Excalidraw
          key={`${variant}-${colours}`}
          theme={appearance}
          zenModeEnabled={variant === 'zen'}
          initialData={{ elements: scene(), appState: { viewBackgroundColor: background }, scrollToContent: true }}
          UIOptions={{
            canvasActions: { loadScene: false, saveToActiveFile: false, export: false, saveAsImage: false, clearCanvas: false, toggleTheme: false },
          }}
          renderTopRightUI={variant === 'tools' ? () => <span className="board-title">Floor plan</span> : undefined}
        >
          <MainMenu>
            <MainMenu.DefaultItems.SearchMenu />
            <MainMenu.DefaultItems.ChangeCanvasBackground />
            <MainMenu.DefaultItems.Help />
          </MainMenu>
        </Excalidraw>
        <div className="edge" onMouseEnter={() => setTabs(true)} />
        <nav className={`tablist ${tabs ? '' : 'off'}`} onMouseLeave={() => setTabs(false)}>
          {TABS.map((name, i) => (
            <div key={name} className={i === 0 ? 'on' : ''}><b>{i + 1}</b>{name}</div>
          ))}
          <div className="places">Attachments<br />Archive<br />Trash</div>
        </nav>
      </main>

      <div className="switcher">
        <button onClick={() => step(-1)}>←</button>
        <span>{variant} ({VARIANTS.find(([k]) => k === variant)[1]})</span>
        <button onClick={() => step(1)}>→</button>
        <i />
        <button onClick={() => set({ appearance: appearance === 'light' ? 'dark' : 'light' })}>Appearance: {appearance}</button>
        <button onClick={() => set({ colours: colours === 'notebook' ? 'excalidraw' : 'notebook' })}>Colours: {colours}</button>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
