/** The budget checks of docs/spec.md section 3. See bench/README.md to add one. */
import { spawn, spawnSync } from 'node:child_process';
import {
  constants,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { explorerState, stateDir } from '../src/main/explorer-state.ts';
import { dayOf } from '../src/shared/due.ts';
import { byName, type Item } from '../src/shared/notebook.ts';
import type { Settings } from '../src/shared/settings.ts';
import { launch as drive } from './drive.ts';
import { checksum } from './net-kit.ts';

/** What a check gets: the packaged app's executable and the test Notebook folder. */
export type Run = { app: string; notebook: string };

export type Check = {
  name: string;
  budgetMs: number;
  /** What `budgetMs` and the measure count, when not ms. */
  unit?: string;
  /**
   * Returns the measured time in ms, plus anything worth recording that never fails the run, and
   * `wrong`, why the check FAILs whatever the time, when what it measured did what it must not.
   */
  measure: (run: Run) => Promise<{ ms: number; recorded?: string; wrong?: string }>;
};

/** Missing a budget by up to 20% still passes (spec section 3, Enforcement). */
export const verdict = (ms: number, budgetMs: number) => (ms <= budgetMs * 1.2 ? 'pass' : 'FAIL');

const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

/** A window someone covers goes on drawing, or a check waiting for a frame never answers. */
const flags = () => [`--user-data-dir=${SUPPORT}`, '--disable-backgrounding-occluded-windows'];

/**
 * Launches the app on the Notebook and resolves with the ms from process start to `signal`. With
 * NEURON_BENCH=1 the app prints `neuron:usable <ms>` once the renderer has painted the loaded list,
 * and `neuron:indexed <ms>` once the Search index is complete.
 */
export function launch({ app, notebook }: Run, signal = 'usable'): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(app, [notebook, ...flags()], {
      env: { ...process.env, NEURON_BENCH: '1' },
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`the app did not report ${signal} within 30 s`));
    }, 30_000);
    child.stdout.on('data', (data: Buffer) => {
      const match = new RegExp(`neuron:${signal} (\\d+)`).exec(data.toString());
      if (!match) return;
      clearTimeout(timer);
      child.once('exit', () => resolve(Number(match[1])));
      child.kill();
    });
    child.once('error', reject);
  });
}

/**
 * Launches the app with DevTools on a free port and, once it reports usable, evaluates
 * `expression` in the window and resolves with its value. Used by checks that drive the UI.
 */
export function inPage(
  { app, notebook }: Run,
  expression: string,
  /**
   * Runs with the value and the app's pid before the app quits; its result is what resolves. `ask`
   * evaluates another expression in the window, for a check that acts between two steps in the page.
   */
  after = (value: unknown, _pid: number, _ask: (expression: string) => Promise<unknown>): unknown =>
    value,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child = spawn(app, [notebook, ...flags(), '--remote-debugging-port=0'], {
      env: { ...process.env, NEURON_BENCH: '1' },
    });
    const fail = (error: Error) => {
      clearTimeout(timer);
      child.kill();
      reject(error);
    };
    const timer = setTimeout(() => fail(new Error('the app did not answer within 30 s')), 30_000);
    let port: string | undefined;
    let usable = false;
    let asked = false;
    async function evaluate() {
      if (!port || !usable || asked) return;
      asked = true;
      const pages = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as {
        type: string;
        webSocketDebuggerUrl: string;
      }[];
      const socket = new WebSocket(
        pages.find((page) => page.type === 'page')!.webSocketDebuggerUrl,
      );
      const answers = new Map<number, [(value: unknown) => void, (error: Error) => void]>();
      const ask = (expression: string) =>
        new Promise<unknown>((answer, refuse) => {
          const id = answers.size + 1;
          // Each step has its own 30 s: the first one's answer ends the wait on the launch.
          const late = setTimeout(
            () => refuse(new Error('the window did not answer within 30 s')),
            30_000,
          );
          answers.set(id, [
            (value) => (clearTimeout(late), answer(value)),
            (error) => (clearTimeout(late), refuse(error)),
          ]);
          socket.send(
            JSON.stringify({
              id,
              method: 'Runtime.evaluate',
              params: { expression, awaitPromise: true, returnByValue: true },
            }),
          );
        });
      socket.onmessage = (event) => {
        const { id, result, error } = JSON.parse(String(event.data));
        const [answer, refuse] = answers.get(id) ?? [];
        if (error || result.exceptionDetails)
          refuse?.(new Error(JSON.stringify(error ?? result.exceptionDetails)));
        else answer?.(result.result.value);
      };
      socket.onopen = () =>
        ask(expression)
          .then((value) => {
            clearTimeout(timer);
            return after(value, child.pid!, ask);
          })
          .then((value) => {
            socket.close();
            child.once('exit', () => resolve(value));
            child.kill();
          }, fail);
    }
    child.stderr.on('data', (data: Buffer) => {
      port ??= /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(data.toString())?.[1];
      evaluate().catch(fail);
    });
    child.stdout.on('data', (data: Buffer) => {
      usable ||= data.toString().includes('neuron:usable');
      evaluate().catch(fail);
    });
    child.once('error', reject);
  });
}

/**
 * Runs in the window: folds, then times Right on the top-level Folder with the most items,
 * from the keydown to the new rows committed and laid out (not painted). Returns each run in ms.
 */
const UNFOLD = `(async () => {
  const tree = document.querySelector('[role=tree]');
  const press = (key) => tree.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  const count = (row) => Number(row.querySelector('[data-slot=item-description]').textContent);
  const folders = [...document.querySelectorAll('[role=treeitem][aria-level="1"][aria-expanded]')];
  const biggest = folders.sort((a, b) => count(b) - count(a))[0];
  biggest.click();
  tree.focus();
  if (biggest.getAttribute('aria-expanded') === 'true') press('ArrowLeft');
  const runs = [];
  for (let i = 0; i < 15; i++) {
    await new Promise((settled) => requestAnimationFrame(() => setTimeout(settled)));
    const start = performance.now();
    press('ArrowRight');
    await new Promise((committed) => setTimeout(committed)); // React commits in a microtask
    document.body.getBoundingClientRect();
    runs.push(performance.now() - start);
    if (biggest.getAttribute('aria-expanded') !== 'true') throw new Error('nothing unfolded');
    press('ArrowLeft');
  }
  return { items: count(biggest), runs };
})()`;

/** Every Note in the Notebook with its size in bytes, smallest first. Paths are `/`-separated. */
function notesBySize(notebook: string) {
  return (readdirSync(notebook, { recursive: true }) as string[])
    .filter((path) => path.endsWith('.md') && !path.split(sep).some((part) => part.startsWith('.')))
    .map((path) => ({
      path: path.split(sep).join('/'),
      bytes: statSync(join(notebook, path)).size,
    }))
    .sort((a, b) => a.bytes - b.bytes);
}

/** The largest Note up to `bytes`, and the one just below it. */
function notesUpTo(notebook: string, bytes: number) {
  const notes = notesBySize(notebook).filter((note) => note.bytes <= bytes);
  if (notes.length < 2) throw new Error(`the Notebook needs two Notes up to ${bytes} bytes`);
  return [notes.at(-1)!, notes.at(-2)!];
}

/** The app's support folder for this run, so the bench never touches the user's Notebooks, Tabs or index; run.ts removes it. */
export const SUPPORT = join(tmpdir(), `neuron-bench-support-${process.pid}`); // made on first use

/** Forgets everything this Mac keeps for the Notebook (saved list, Tabs, Search index), as on its first open. */
const forget = (notebook: string) =>
  rmSync(stateDir(SUPPORT, notebook), { recursive: true, force: true });

/** Sets the Tabs and selected row the app restores at its next launch on the Notebook, as the app keeps them. */
const restoreAtLaunch = (notebook: string, tabs: string[], selected: string) =>
  explorerState(SUPPORT, notebook).saveTabs({
    tabs,
    selected,
  });

/**
 * In-window helpers for the checks: `key` presses a key where focus is, `until` resolves
 * as soon as `ok()` holds after a DOM or focus change, and `timed` times one action to `ok`,
 * up to layout (not paint).
 */
const HELPERS = `
  const key = (key, mods = {}) => (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods }));
  const until = (ok) => new Promise((done) => {
    if (ok()) return done();
    const check = () => { if (ok()) { observer.disconnect(); removeEventListener('focusin', check); done(); } };
    const observer = new MutationObserver(check);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    addEventListener('focusin', check);
  });
  const frame = () => new Promise((settled) => requestAnimationFrame(() => setTimeout(settled)));
  // A Note in the Editor, or a Drawing on the board with its canvas drawn and ready.
  const showing = (path) => () => (document.querySelector('.editor [data-note]')?.dataset.note ?? document.querySelector('[data-drawing]')?.dataset.drawing) === path;
  const explorer = () => !document.querySelector('.editor, .drawing-board') && document.activeElement?.getAttribute('role') === 'tree';
  // DrawingBoard's module sets this as it loads, with Excalidraw.
  const excalidraw = () => 'EXCALIDRAW_ASSET_PATH' in window;
  const timed = async (act, ok) => {
    await frame();
    const start = performance.now();
    act();
    await until(ok);
    document.body.getBoundingClientRect();
    return performance.now() - start;
  };
  // Search: Command+Shift+P to the field focused; typeSearch sets the field as typing does;
  // searched holds once a query's results show and the index is complete; needPeek fails without the Peek.
  const openSearch = async () => {
    key('p', { metaKey: true, shiftKey: true });
    await until(() => document.activeElement?.classList.contains('search-field'));
  };
  const typeSearch = (text) => {
    const field = document.querySelector('.search-field');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const searched = (text) => () => {
    const search = document.querySelector('.search');
    return search?.dataset.query === text && !('indexing' in search.dataset);
  };
  const needPeek = () => {
    if (!document.querySelector('.search-peek'))
      throw new Error('no Peek: Search did not show it in the other Pane');
  };
`;

/** Runs in the window: Enter on the selected Note, timed until it shows in the Editor; Command+W puts it back. */
const open = (path: string) => `(async () => {
  ${HELPERS}
  const path = ${JSON.stringify(path)};
  const runs = [];
  for (let i = 0; i < 11; i++) {
    document.querySelector('[role=tree]').focus();
    runs.push(await timed(() => key('Enter'), showing(path)));
    key('w', { metaKey: true });
    await until(explorer);
  }
  return runs;
})()`;

/** Runs in the window: with two Tabs open, times Command+1 and Command+2 alternately, then Esc from each. */
const SWITCH_AND_PUT_AWAY = (paths: string[]) => `(async () => {
  ${HELPERS}
  const paths = ${JSON.stringify(paths)};
  for (const n of [1, 2]) { key(String(n), { metaKey: true }); await until(showing(paths[n - 1])); }
  const switches = [], putAways = [];
  for (let i = 0; i < 15; i++) {
    const n = (i % 2) + 1;
    switches.push(await timed(() => key(String(n), { metaKey: true }), showing(paths[n - 1])));
    putAways.push(await timed(() => key('Escape'), explorer));
    key(String(n), { metaKey: true });
    await until(showing(paths[n - 1]));
  }
  return { switches, putAways };
})()`;

/**
 * Runs in the window: Command+Shift+P, Command+Shift+E and Command+Shift+D in turn, each timed from
 * the keydown until Search, the Explorer or Bookmarks has focus, Bookmarks with its rows laid out.
 * Fails if the Notebook has no Bookmarks.
 */
const SWITCH_BOOKMARKS = `(async () => {
  ${HELPERS}
  const on = (label) => () => document.activeElement?.getAttribute('aria-label') === label;
  const bookmarks = () => on('Bookmarks')() && document.querySelector('.bookmarks [role=option]');
  key('D', { metaKey: true, shiftKey: true });
  await Promise.race([until(bookmarks), new Promise((late) => setTimeout(late, 5000))]);
  if (!bookmarks()) throw new Error('no Bookmarks: write the test Notebook afresh (bench/README.md)');
  const count = document.querySelectorAll('.bookmarks [role=option]').length;
  const runs = [];
  const search = () => document.activeElement?.classList.contains('search-field');
  for (let i = 0; i < 10; i++) {
    runs.push(await timed(() => key('P', { metaKey: true, shiftKey: true }), search));
    runs.push(await timed(() => key('E', { metaKey: true, shiftKey: true }), on('Explorer')));
    runs.push(await timed(() => key('D', { metaKey: true, shiftKey: true }), bookmarks));
  }
  return { count, runs };
})()`;

/**
 * Runs in the window: opens Search, waits for a complete index, then types each query a letter at a
 * time and times every keystroke until its results are laid out. Returns each run in ms.
 */
const TYPE_IN_SEARCH = (queries: string[]) => `(async () => {
  ${HELPERS}
  await openSearch();
  typeSearch('index');
  await until(searched('index'));
  needPeek();
  const runs = [];
  for (const query of ${JSON.stringify(queries)}) {
    typeSearch('');
    await until(searched(''));
    for (let i = 1; i <= query.length; i++)
      runs.push(await timed(() => typeSearch(query.slice(0, i)), searched(query.slice(0, i))));
  }
  return runs;
})()`;

/** Search for a query whose first 50 results hold all five 1 MB Notes of the test Notebook, in the middle. */
const SEARCH_LARGE = 'note idea plan meeting draft project review garden';

/**
 * Runs in the window: opens Search on `query` and, with the Peek in the other Pane, presses Down
 * 49 times, each timed until the Peek shows the newly selected Note laid out. Fails without the Peek.
 */
const BROWSE_SEARCH = (query: string) => `(async () => {
  ${HELPERS}
  await openSearch();
  typeSearch(${JSON.stringify(query)});
  await until(searched(${JSON.stringify(query)}));
  needPeek();
  const peeked = () => document.querySelector('.search-peek [data-note]')?.dataset.note;
  await until(peeked);
  const paths = [peeked()], runs = [];
  for (let i = 0; i < 49; i++) {
    const before = peeked();
    runs.push(await timed(() => key('ArrowDown'), () => peeked() && peeked() !== before));
    paths.push(peeked());
  }
  return { width: document.querySelector('.search').clientWidth, paths, runs };
})()`;

/**
 * Runs in the window: Command+P, then types `text` one letter at a time and times each keystroke
 * from the input event to the new results committed and laid out (not painted). Every keystroke
 * matches across all Notes.
 */
const PALETTE = (text: string) => `(async () => {
  ${HELPERS}
  key('p', { metaKey: true });
  await until(() => document.activeElement?.getAttribute('aria-label') === 'Command palette');
  const field = document.activeElement;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const runs = [];
  for (const typed of ${JSON.stringify(text)}.split('').map((_, i, all) => all.slice(0, i + 1).join(''))) {
    await frame();
    const start = performance.now();
    setValue.call(field, typed);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((committed) => setTimeout(committed)); // React commits in a microtask
    document.body.getBoundingClientRect();
    runs.push(performance.now() - start);
    if (!document.querySelector('#palette-list').textContent.includes(typed.trim())) throw new Error('no results for ' + typed);
  }
  return runs;
})()`;

/**
 * Runs in the window: shows the Note in Tab 1, puts the cursor at the end of its first body
 * line, then times typing one character (through the browser's own insertText, the path a
 * real key takes) until CodeMirror has redrawn and laid out the line, 40 times. Then types
 * one character per frame, and scrolls 40 px per frame, recording the longest frame gap of each.
 */
const TYPE_FRAMES = `(async () => {
  ${HELPERS}
  key('1', { metaKey: true });
  await until(() => document.querySelector('.editor [data-note]'));
  await frame();
  // The anchor is the line itself until CodeMirror moves it into a text node.
  const line = () => {
    const node = getSelection().anchorNode;
    return (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement).closest('.cm-line');
  };
  const target = document.querySelectorAll('.cm-line')[1];
  getSelection().collapse(target, target.childNodes.length);
  await frame();
  const qs = () => (line().textContent.match(/q/g) ?? []).length;
  const runs = [];
  for (let i = 0; i < 40; i++) {
    const before = qs();
    runs.push(await timed(() => document.execCommand('insertText', false, 'q'), () => qs() > before));
  }
  // A dropped frame is a gap of more than 1.5 of the display's own frame (8.3 ms at 120 Hz).
  const gaps = async (each) => {
    let last = await new Promise(requestAnimationFrame);
    const all = [];
    for (let i = 0; i < 90; i++) {
      each();
      const now = await new Promise(requestAnimationFrame);
      all.push(now - last);
      last = now;
    }
    const frame = [...all].sort((a, b) => a - b)[all.length >> 1];
    const round = (ms) => Math.round(ms * 10) / 10;
    return { frame: round(frame), longest: round(Math.max(...all)), dropped: all.filter((gap) => gap > frame * 1.5).length };
  };
  const typing = await gaps(() => document.execCommand('insertText', false, 'q'));
  const scroller = document.querySelector('.editor');
  const scrolling = await gaps(() => scroller.scrollBy(0, 40));
  return { runs, typing, scrolling };
})()`;

/** Runs `script` in the window with a Note of about 100 KB as Tab 1, in its own Notebook: the test Notebook has no Note near 100 KB. */
async function in100KB(run: Run, script: string) {
  const notebook = mkdtempSync(join(tmpdir(), 'neuron-keystroke-'));
  writeFileSync(join(notebook, 'Keystroke.md'), NOTE_100KB);
  try {
    await restoreAtLaunch(notebook, ['Keystroke.md'], 'Keystroke.md');
    return await inPage({ ...run, notebook }, script);
  } finally {
    forget(notebook);
    rmSync(notebook, { recursive: true, force: true });
  }
}

type Gaps = { frame: number; longest: number; dropped: number };
/** Types and scrolls in a Note of about 100 KB. */
const typeFrames = async (run: Run) =>
  (await in100KB(run, TYPE_FRAMES)) as { runs: number[]; typing: Gaps; scrolling: Gaps };

/**
 * Runs in the window: shows Tab 1, opens Search in Note, then sets its field as typing does: one
 * letter, the most matches a query can have, 4 letters 5 times each; then a word letter by letter.
 * Each is timed until its matches are marked and laid out.
 */
const FIND = `(async () => {
  ${HELPERS}
  key('1', { metaKey: true });
  await until(() => document.querySelector('.editor [data-note]'));
  await frame();
  key('f', { metaKey: true });
  await until(() => document.activeElement?.getAttribute('aria-label') === 'Search in Note');
  const field = document.activeElement;
  const type = (text) => timed(
    () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    },
    () => document.querySelector('.cm-search-match')?.textContent.toLowerCase() === text,
  );
  const letters = [];
  for (let i = 0; i < 5; i++) for (const letter of 'etao') letters.push(await type(letter));
  const word = [];
  for (const text of ['w', 'wi', 'win', 'wind', 'windo', 'window']) word.push(await type(text));
  return { letters, word };
})()`;
const findFrames = async (run: Run) =>
  (await in100KB(run, FIND)) as { letters: number[]; word: number[] };

/** A Note of about 100 KB using every block and inline style live preview renders. */
const NOTE_100KB = (() => {
  const part =
    '## Section heading\nA paragraph with **bold**, *italic*, ~~struck~~, ==highlit== and `code` words, ' +
    'tagged #work, long enough to wrap across the column at least once on a normal window width.\n' +
    '- a bullet\n- [ ] a task\n- [x] a done task\n1. numbered\n> a quote that runs on a little\n\n' +
    '```ts\nconst x = 1;\n```\n\n---\n\n';
  return '# Keystroke\nType here.\n\n' + part.repeat(Math.ceil(100_000 / part.length));
})();

const summary = (runs: number[]) => ({
  ms: Math.round(median(runs) * 10) / 10,
  runs: runs.map((r) => r.toFixed(1)).join(', '),
});

async function timeOpen(run: Run, maxBytes: number) {
  const [note] = notesUpTo(run.notebook, maxBytes);
  await restoreAtLaunch(run.notebook, [], note!.path);
  const { ms, runs } = summary((await inPage(run, open(note!.path))) as number[]);
  return { ms, recorded: `${note!.path} (${Math.round(note!.bytes / 1024)} KB); runs ${runs} ms` };
}

async function switchAndPutAway(run: Run) {
  const notes = notesUpTo(run.notebook, 100 * 1024).map((note) => note.path);
  await restoreAtLaunch(run.notebook, notes, notes[0]!);
  // The Tab list is numbered from the newest opened: Tab 1 is the last restored.
  return (await inPage(run, SWITCH_AND_PUT_AWAY(notes.toReversed()))) as {
    switches: number[];
    putAways: number[];
  };
}

/**
 * Runs in the window: shows Tab 1, types a character 15 times, each timed from the input until
 * CodeMirror has the new text (with autosave's listener run) and layout is done, then Command+S.
 */
const TYPE = `(async () => {
  ${HELPERS}
  key('1', { metaKey: true });
  await until(() => document.querySelector('.editor [data-note]'));
  // CodeMirror keeps its view on the content element's tile; EditorView.findFromDOM reads it the same way.
  const view = document.querySelector('.cm-content').cmTile.root.view;
  const runs = [];
  for (let i = 0; i < 15; i++) {
    await frame();
    const length = view.state.doc.length;
    const start = performance.now();
    document.execCommand('insertText', false, 'x');
    await until(() => view.state.doc.length === length + 1);
    document.body.getBoundingClientRect();
    runs.push(performance.now() - start);
  }
  key('s', { metaKey: true });
  await new Promise((saved) => setTimeout(saved, 500));
  return runs;
})()`;

/** Types into a 100 KB Note written for the check and removed after; also checks Command+S saved the typing. */
async function timeTyping(run: Run) {
  const path = 'Bench typing.md';
  const file = join(run.notebook, path);
  const line = 'Autosave must never hold up a keystroke in a long Note like this one.\n';
  await writeFile(file, line.repeat(Math.ceil((100 * 1024) / line.length)));
  try {
    await restoreAtLaunch(run.notebook, [path], path);
    const runs = (await inPage(run, TYPE)) as number[];
    if (!(await readFile(file, 'utf8')).startsWith('x'.repeat(runs.length)))
      throw new Error('Command+S did not save the typing');
    const { ms, runs: all } = summary(runs);
    return { ms, recorded: `runs ${all} ms` };
  } finally {
    await rm(file, { force: true });
  }
}

/**
 * Runs in the window: shows Tab 1, then 15 times types a character and presses Command+S, each
 * timed from the keydown to main's answer to the save (the app's `neuron:save` measure ends there).
 * Then 30 more saves, each 100 to 140 ms after the last: the change detector looks 100 ms after
 * a file event, so these land while it looks at the save before. Returns the timings and every
 * outside change main reported meanwhile.
 */
const SAVE = `(async () => {
  ${HELPERS}
  key('1', { metaKey: true });
  await until(() => document.querySelector('.editor [data-note]'));
  const view = document.querySelector('.cm-content').cmTile.root.view;
  view.focus();
  view.dispatch({ selection: { anchor: 0 } });
  const outside = [];
  const stop = window.neuron.onOutsideChanges((c) =>
    outside.push(...c.changed, ...c.removed, ...c.moved.map((m) => m.from + ' to ' + m.to)));
  const answered = () => new Promise((done) => {
    const observer = new PerformanceObserver((list) => {
      const entry = list.getEntriesByName('neuron:save')[0];
      if (entry) { observer.disconnect(); done(entry.startTime + entry.duration); }
    });
    observer.observe({ type: 'measure' });
  });
  const save = async () => {
    document.execCommand('insertText', false, 'x');
    const answer = answered();
    const start = performance.now();
    key('s', { metaKey: true });
    return (await answer) - start;
  };
  const runs = [];
  for (let i = 0; i < 15; i++) {
    await frame();
    runs.push(await save());
  }
  for (let i = 0; i < 30; i++) {
    await new Promise((later) => setTimeout(later, 100 + (i % 5) * 10));
    await save();
  }
  await new Promise((looked) => setTimeout(looked, 1000));
  stop();
  return { runs, outside };
})()`;

/**
 * Saves a 100 KB Note written for the check, removed after. Fails if the file on disk does not hold
 * every typed character, or if main took any of its own saves for a change made outside Neuron.
 */
async function timeSave(run: Run) {
  const path = 'Bench save.md';
  const file = join(run.notebook, path);
  const line = 'Saving the Open note writes it once and reads nothing back.\n';
  await writeFile(file, line.repeat(Math.ceil((100 * 1024) / line.length)));
  try {
    await restoreAtLaunch(run.notebook, [path], path);
    const { runs, outside } = (await inPage(run, SAVE)) as { runs: number[]; outside: string[] };
    const { ms, runs: all } = summary(runs);
    if (!(await readFile(file, 'utf8')).startsWith(`${'x'.repeat(45)}${line}`))
      throw new Error('the file does not hold the typed text');
    if (outside.length)
      throw new Error(
        `main took its own save for an outside change: ${outside.join(', ')} (median ${ms} ms)`,
      );
    return {
      ms,
      recorded: `45 saves, 30 of them while the change detector looked; runs ${all} ms`,
    };
  } finally {
    await rm(file, { force: true });
  }
}

/**
 * Runs in the window: shows Tab 1, a Note whose lines each hold a Link, then 20 times presses
 * Down (onto the next Link's line) and types a character at the start of that line, each timed
 * until CodeMirror has it and layout is done. First checks the Links in view show, `broken` of them
 * as Broken links. Then Command+S.
 */
const AMONG_LINKS = (links: number, broken: number) => `(async () => {
  ${HELPERS}
  key('1', { metaKey: true });
  await until(() => document.querySelector('.editor [data-note]'));
  await frame();
  const shown = document.querySelectorAll('.editor .md-link').length;
  const shownBroken = document.querySelectorAll('.editor .md-link-broken').length;
  if (shown !== ${links} || shownBroken !== ${broken})
    throw new Error(shown + ' Links in view, ' + shownBroken + ' broken; expected ${links}, ${broken}');
  const content = document.querySelector('.cm-content');
  // CodeMirror keeps its view on the content element's tile; EditorView.findFromDOM reads it the same way.
  const view = content.cmTile.root.view;
  view.focus();
  const line = () => view.state.doc.lineAt(view.state.selection.main.head).number;
  const moves = [], keys = [];
  for (let i = 0; i < ${links}; i++) {
    await frame();
    const at = line();
    let start = performance.now();
    content.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, bubbles: true, cancelable: true }));
    await until(() => line() === at + 1);
    document.body.getBoundingClientRect();
    moves.push(performance.now() - start);
    // Down lands after the hidden \`[[\`; type before it, so every Link stays whole.
    view.dispatch({ selection: { anchor: view.state.doc.line(at + 1).from } });
    await frame();
    const length = view.state.doc.length;
    start = performance.now();
    document.execCommand('insertText', false, 'x');
    await until(() => view.state.doc.length === length + 1);
    document.body.getBoundingClientRect();
    keys.push(performance.now() - start);
  }
  key('s', { metaKey: true });
  await new Promise((saved) => setTimeout(saved, 500));
  return { moves, keys };
})()`;

/**
 * Moves the cursor and types in a Note of the test Notebook with 20 Links in view, half to Notes
 * of the Notebook and half Broken links: deciding each is broken looks across the Notebook. Checks
 * the typing was saved. The Note is removed afterwards.
 */
async function timeAmongLinks(run: Run) {
  const path = 'Bench links.md';
  const file = join(run.notebook, path);
  const notes = notesBySize(run.notebook).filter((note) => !note.path.includes('/'));
  const linked = Array.from({ length: 10 }, (_, i) => {
    const note = notes[Math.floor((i * notes.length) / 10)]!.path;
    return note.slice(0, -'.md'.length);
  });
  const targets = linked.flatMap((title, i) => [title, `Nowhere ${i}`]);
  const lines = targets.map((target, i) => `[[${target}]] is Link ${i + 1} of the note.`);
  await writeFile(file, `# Bench links\n${lines.join('\n')}\n`);
  try {
    await restoreAtLaunch(run.notebook, [path], path);
    const { moves, keys } = (await inPage(run, AMONG_LINKS(targets.length, 10))) as {
      moves: number[];
      keys: number[];
    };
    const saved = (await readFile(file, 'utf8')).split('\n').slice(1, targets.length + 1);
    const wrong = saved.findIndex((text, i) => text !== `x${lines[i]}`);
    if (wrong !== -1)
      throw new Error(`Command+S did not save the typing: line ${wrong + 2} is "${saved[wrong]}"`);
    const all = summary([...moves, ...keys]);
    const each = (list: number[]) => summary(list).ms;
    return {
      ms: all.ms,
      recorded: `${targets.length} Links, 10 broken; Down median ${each(moves)} ms, keystroke median ${each(keys)} ms; runs ${all.runs} ms`,
    };
  } finally {
    await rm(file, { force: true });
  }
}

/**
 * Runs in the window: renames the selected Note in place, Plan to Goals and back, 11 times, each
 * timed from Enter until the quiet line says it was renamed: every Link to it is rewritten by then.
 */
const RENAME = `(async () => {
  ${HELPERS}
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const runs = [];
  for (let i = 0; i < 11; i++) {
    const name = i % 2 ? 'Plan' : 'Goals';
    document.querySelector('[role=tree]').focus();
    key('R', { metaKey: true, shiftKey: true });
    await until(() => document.activeElement?.matches('.explorer input'));
    setValue.call(document.activeElement, name);
    runs.push(await timed(() => key('Enter'), () => document.querySelector('.save-notice')?.textContent.startsWith('Renamed ' + name)));
  }
  return runs;
})()`;

/** Renames a Note that 100 others link to, in its own Notebook, and checks every Link was rewritten. */
async function timeRename(run: Run) {
  const notebook = mkdtempSync(join(tmpdir(), 'neuron-rename-'));
  writeFileSync(join(notebook, 'Plan.md'), 'The plan.\n');
  for (let i = 1; i <= 100; i++)
    writeFileSync(join(notebook, `Note ${i}.md`), `Note ${i} follows [[Plan#Steps|the plan]].\n`);
  try {
    await restoreAtLaunch(notebook, [], 'Plan.md');
    const runs = (await inPage({ ...run, notebook }, RENAME)) as number[];
    for (let i = 1; i <= 100; i++)
      if (
        !(await readFile(join(notebook, `Note ${i}.md`), 'utf8')).includes(
          '[[Goals#Steps|the plan]]',
        )
      )
        throw new Error(`Note ${i} still links to Plan`);
    const { ms, runs: all } = summary(runs);
    return { ms, recorded: `100 linking Notes; runs ${all} ms` };
  } finally {
    forget(notebook);
    rmSync(notebook, { recursive: true, force: true });
  }
}

/**
 * Runs in the window: in the Explorer, selects the Notes of `Batch` from `first` to `last` with a
 * click and a Shift-click, moves them into `Moved` through the Move command, then undoes it with
 * Command+Z, `times` times. Each is timed from the Enter (or Command+Z) until the quiet line says it
 * is done and the Explorer shows it, laid out. Counts the walks and listings main did meanwhile.
 */
const BATCH_MOVE = (first: string, last: string, count: number, times: number) => `(async () => {
  ${HELPERS}
  // A move waits until the launch's reconcile has brought the Links in; waiting first keeps that out of the timing.
  // shortcut: nothing in the window signals it; 5 s is ample on the reference Mac.
  await new Promise((r) => setTimeout(r, 5000));
  const tree = () => document.querySelector('[role=tree][aria-label=Explorer]');
  const row = (path) => tree()?.querySelector('[data-path=' + JSON.stringify(path) + ']');
  const label = (path) => row(path)?.getAttribute('aria-label') ?? '';
  const quiet = () => [...document.querySelectorAll('.save-notice')].map((n) => n.textContent).join(' ');
  const click = (path, mods = {}) =>
    row(path).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...mods }));
  /** Scrolls the Explorer until the row at \`path\` is drawn. */
  const reveal = async (path) => {
    const list = tree();
    list.scrollTop = 0;
    await frame();
    while (!row(path)) {
      if (list.scrollTop + list.clientHeight >= list.scrollHeight) throw new Error('no row ' + path);
      list.scrollTop += list.clientHeight / 2;
      await frame();
    }
  };
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const type = (text) => {
    const field = document.activeElement;
    setValue.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const chosen = () => document.querySelector('#palette-list [aria-selected=true]')?.textContent.trim() ?? '';
  const palette = () => document.activeElement?.getAttribute('aria-label') === 'Command palette';
  const drawn = (prefix) => [...tree().querySelectorAll('[data-path]')].some((r) => r.dataset.path.startsWith(prefix));
  const items = '${count} items'; // as the Explorer's itemCount says it
  const moved = ${JSON.stringify(last.replace(/^Batch\//, 'Moved/'))};
  const quietWork = async () => {
    let work = await window.neuron.benchWork();
    for (;;) {
      await new Promise((r) => setTimeout(r, 400));
      const next = await window.neuron.benchWork();
      if (next.walks === work.walks && next.listings === work.listings) return next;
      work = next;
    }
  };
  const runs = [];
  const start = await quietWork();
  for (let i = 0; i < ${times}; i++) {
    key('E', { metaKey: true, shiftKey: true });
    await until(explorer);
    await reveal('Batch');
    if (row('Batch').getAttribute('aria-expanded') !== 'true') {
      click('Batch');
      await until(() => row('Batch')?.getAttribute('aria-expanded') === 'true');
    }
    await reveal(${JSON.stringify(first)});
    click(${JSON.stringify(first)});
    await until(() => row(${JSON.stringify(first)})?.getAttribute('aria-selected') === 'true');
    await reveal(${JSON.stringify(last)});
    click(${JSON.stringify(last)}, { shiftKey: true });
    await until(() => tree().querySelectorAll('[aria-selected=true]').length > 1);
    tree().focus();
    key('p', { metaKey: true });
    await until(palette);
    type('>Move');
    await until(() => chosen().includes('Move'));
    key('Enter');
    await until(() => palette() && document.activeElement.value === '');
    type('Moved');
    await until(() => chosen() === 'Moved');
    const move = await timed(
      () => key('Enter'),
      // The Selection follows the Notes, so the last of them shows in Moved.
      () => quiet().includes('Moved ' + items + ' to Moved') && row(moved) && !drawn('Batch/'),
    );
    tree().focus();
    const undo = await timed(
      () => key('z', { metaKey: true }),
      () => quiet().includes('Undone') && row(${JSON.stringify(last)}) && !drawn('Moved/'),
    );
    runs.push({ move, undo });
  }
  const end = await quietWork();
  return { runs, walks: end.walks - start.walks, listings: end.listings - start.listings };
})()`;

/**
 * Runs in the window: saves each of `changes` in turn, as Neuron's own Settings saves do, and times
 * each from the save until main has settled: its answer, or, if the save set off work (a Note read,
 * a walk of the Notebook, a listing sent to the window), the end of that work. Main counts as
 * settled once its work stays the same over 400 ms, past the settings watch's 50 ms and the change
 * detector's 100 ms waits, and its index has settled.
 */
const SETTINGS_CHANGE = (changes: Partial<Settings>[]) => `(async () => {
  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
  const now = () => performance.timeOrigin + performance.now();
  const same = (a, b) => a.reads === b.reads && a.walks === b.walks && a.listings === b.listings;
  const quiet = async () => {
    let work = await window.neuron.benchWork();
    for (;;) {
      await sleep(400);
      const next = await window.neuron.benchWork();
      if (same(work, next)) return next;
      work = next;
    }
  };
  let before = await quiet(); // launch's reconcile done
  const first = before;
  const runs = [];
  for (const change of ${JSON.stringify(changes)}) {
    const start = now();
    await window.neuron.saveSettings(change);
    const answered = now();
    const after = await quiet();
    runs.push((same(before, after) ? answered : Math.max(answered, after.at)) - start);
    before = after;
  }
  return { runs, reads: before.reads - first.reads, walks: before.walks - first.walks, listings: before.listings - first.listings };
})()`;

/**
 * The app's defaults for the Settings `timeSettingsChange` changes, held to `DEFAULTS` by
 * `budget.test.ts`. A copy: `src/shared/settings.ts` reaches the built-in Themes' JSON files, imported
 * as Vite takes them, which Node, running this file, cannot load.
 */
export const CHANGED_DEFAULTS = {
  pinTabs: false,
  zoom: 100,
  textSize: 15,
  tabListWidth: 240,
} satisfies Partial<Settings>;

/**
 * Shows the Left sidebar, zooms, changes the Font size and the Left sidebar's width, each to another value
 * and back, timing each save to main settled; FAILs if any read a Note, walked the Notebook or sent
 * a listing. The settings file is put back as it was.
 */
async function timeSettingsChange(run: Run) {
  const file = join(run.notebook, '.neuron', 'settings.json');
  const was = existsSync(file) ? readFileSync(file) : null;
  // The file over the app's defaults.
  const settings = {
    ...CHANGED_DEFAULTS,
    ...(was ? (JSON.parse(was.toString('utf8')) as Partial<Settings>) : {}),
  };
  const changes: Partial<Settings>[] = [
    { pinTabs: !settings.pinTabs },
    { pinTabs: settings.pinTabs },
    { zoom: settings.zoom === 110 ? 120 : 110 },
    { zoom: settings.zoom },
    { textSize: settings.textSize === 16 ? 17 : 16 },
    { textSize: settings.textSize },
    { tabListWidth: settings.tabListWidth === 300 ? 320 : 300 },
    { tabListWidth: settings.tabListWidth },
  ];
  try {
    const { runs, reads, walks, listings } = (await inPage(run, SETTINGS_CHANGE(changes))) as {
      runs: number[];
      reads: number;
      walks: number;
      listings: number;
    };
    const { ms, runs: all } = summary(runs);
    const work = `${reads} Notes read, ${walks} walks, ${listings} listings sent`;
    return {
      ms,
      recorded: `Show the Left sidebar, Zoom, Font size, the Left sidebar's width, each there and back: ${work}; runs ${all} ms`,
      wrong: reads || walks || listings ? work : undefined,
    };
  } finally {
    if (was) writeFileSync(file, was);
    else rmSync(file, { force: true });
  }
}

/**
 * Runs in the window: shows and hides each sidebar 15 times with its Shortcut, timed from the keydown to
 * it laid out in its own column, its Setting saved on the way. Resolves with each show in ms, and
 * with what main read, walked and sent since the start.
 */
const SHOW_SIDEBARS = (rows: number) => `(async () => {
  ${HELPERS}
  const panel = { ArrowLeft: 'nav[aria-label="Left sidebar"]', ArrowRight: 'aside[aria-label="Right sidebar"]' };
  const shown = (arrow) => () => {
    const { classList } = document.querySelector(panel[arrow]);
    return !classList.contains('opacity-0') && !classList.contains('shadow-float');
  };
  const listed = () => document.querySelectorAll(panel.ArrowRight + ' li').length === ${rows};
  await until(listed);
  await until(() => document.querySelectorAll(panel.ArrowRight + ' section button[aria-label]').length === 3);
  const pause = () => new Promise((done) => setTimeout(done, 100)); // the Setting saved, and its answer drawn
  const work = async () => {
    const { reads, walks, listings } = await window.neuron.benchWork();
    return [reads, walks, listings];
  };
  await pause();
  const before = await work();
  const show = async (arrow) => {
    const toggle = () => key(arrow, { metaKey: true, altKey: true });
    const runs = [];
    for (let i = 0; i < 15; i++) {
      runs.push(await timed(toggle, shown(arrow)));
      if (arrow === 'ArrowRight' && !listed()) throw new Error('the list is not whole');
      await pause();
      toggle();
      await until(() => !shown(arrow)());
      await pause();
    }
    return runs;
  };
  const left = await show('ArrowLeft');
  const right = await show('ArrowRight');
  const after = await work();
  return { left, right, work: after.map((n, i) => n - before[i]) };
})()`;

/** The Todos the Right sidebar's check adds, and the Scheduled tasks each holds. */
const TODOS = 100;
const DUE_EACH = 10;

/**
 * Shows the Right sidebar in a copy of the test Notebook with 1,000 Scheduled tasks spread over 100
 * Todos and 200 days, two other Notebooks listed above them, and the Left one as the baseline.
 * FAILs if showing them read a file of any of the three, walked one or sent a listing.
 */
async function timeRightSidebar(run: Run) {
  const notebook = mkdtempSync(join(tmpdir(), 'neuron-sidebar-'));
  cpSync(run.notebook, notebook, { recursive: true, mode: constants.COPYFILE_FICLONE });
  mkdirSync(join(notebook, 'Due'));
  const today = new Date();
  for (let i = 0; i < TODOS; i++) {
    const tasks = Array.from({ length: DUE_EACH }, (_, j) => ({
      id: `t${j}`,
      title: `Task ${j} of Todo ${i}`,
      due: dayOf(
        new Date(
          today.getFullYear(),
          today.getMonth(),
          today.getDate() + ((i + j * 20) % 200) - 10,
        ),
      ),
      created: '2026-01-05T09:00',
    }));
    writeFileSync(
      join(notebook, 'Due', `Todo ${i}.todo`),
      `${JSON.stringify({ type: 'neuron-todo', version: 1, tasks }, null, 2)}\n`,
    );
  }
  // Both hidden at first, whatever the copied settings file says.
  rmSync(join(notebook, '.neuron'), { recursive: true, force: true });
  const others = ['one', 'two'].map(() => mkdtempSync(join(tmpdir(), 'neuron-sidebar-other-')));
  try {
    for (const other of others) await launch({ ...run, notebook: other });
    await launch({ ...run, notebook }, 'settled');
    const { left, right, work } = (await inPage(
      { ...run, notebook },
      SHOW_SIDEBARS(TODOS * DUE_EACH),
    )) as { left: number[]; right: number[]; work: number[] };
    const { ms, runs } = summary(right);
    const baseline = summary(left);
    const [reads, walks, listings] = work;
    const did = `${reads} files read, ${walks} walks, ${listings} listings sent`;
    return {
      ms,
      recorded: `${TODOS * DUE_EACH} Scheduled tasks; the Left sidebar ${baseline.ms} ms (runs ${baseline.runs} ms); ${did}; runs ${runs} ms`,
      wrong: reads || walks || listings ? did : undefined,
    };
  } finally {
    forget(notebook);
    rmSync(notebook, { recursive: true, force: true });
  }
}

/**
 * Moves 1,000 Notes of a copy of the test Notebook into one Folder as one batch through the
 * Explorer, and undoes it, 3 times. The Notes are put in a Folder `Batch` first, so one click and a
 * Shift-click select them all. FAILs if main walked the Notebook or sent a whole listing meanwhile.
 */
async function timeBatchMove(run: Run) {
  const notebook = mkdtempSync(join(tmpdir(), 'neuron-move-'));
  // A clone on APFS: instant, and the test Notebook itself is never moved about.
  cpSync(run.notebook, notebook, { recursive: true, mode: constants.COPYFILE_FICLONE });
  mkdirSync(join(notebook, 'Moved'));
  mkdirSync(join(notebook, 'Batch'));
  // The first 1,000 Notes by path, one per file name, so none clash in Batch.
  const names = new Set<string>();
  const paths = notesBySize(notebook)
    .map((note) => note.path)
    .sort()
    .filter((path) => {
      const name = path.slice(path.lastIndexOf('/') + 1);
      return !names.has(name) && names.add(name);
    })
    .slice(0, 1000);
  for (const path of paths)
    renameSync(
      join(notebook, path),
      join(notebook, 'Batch', path.slice(path.lastIndexOf('/') + 1)),
    );
  const rows = paths
    .map((path): Item => {
      const name = path.slice(path.lastIndexOf('/') + 1, -'.md'.length);
      return { kind: 'note', name, path: `Batch/${name}.md`, modified: 0 };
    })
    .sort(byName);
  try {
    await launch({ ...run, notebook }, 'indexed'); // Search is built, so the timed launch only syncs it
    const result = (await inPage(
      { ...run, notebook },
      BATCH_MOVE(rows[0]!.path, rows.at(-1)!.path, rows.length, 3),
    )) as { runs: { move: number; undo: number }[]; walks: number; listings: number };
    if (!existsSync(join(notebook, rows[0]!.path))) throw new Error('undo left the Notes moved');
    const { ms, runs: all } = summary(result.runs.map((r) => r.move));
    const work = `${result.walks} walks, ${result.listings} listings sent`;
    return {
      ms,
      recorded: `runs ${all} ms; undo ${summary(result.runs.map((r) => r.undo)).runs} ms; ${work}`,
      wrong: result.walks || result.listings ? work : undefined,
    };
  } finally {
    forget(notebook);
    rmSync(notebook, { recursive: true, force: true });
  }
}

/** The word every Note the outside-change check writes holds, and nothing else in the test Notebook. */
const OUTSIDE_WORD = 'quokka';

/**
 * Runs in the window: resolves with the epoch time, up to layout, at which the Explorer lists
 * `path` and Search, open on OUTSIDE_WORD, shows `count` results.
 */
const SHOWN = (path: string, count: number) => `(async () => {
  ${HELPERS}
  await until(() =>
    document.querySelector('[role=tree] [data-path=' + CSS.escape(${JSON.stringify(path)}) + ']') &&
    document.querySelectorAll('.search [role=option]').length === ${count});
  document.body.getBoundingClientRect();
  return performance.timeOrigin + performance.now();
})()`;

/**
 * Adds one Note at a time to a copy of the test Notebook from outside the app, each timed from main
 * noticing it (`neuron:noticed`, after the watcher's debounce) to the Explorer and Search showing it.
 */
async function timeOutsideChange(run: Run) {
  const notebook = mkdtempSync(join(tmpdir(), 'neuron-outside-'));
  cpSync(run.notebook, notebook, { recursive: true, mode: constants.COPYFILE_FICLONE });
  try {
    await launch({ ...run, notebook }, 'indexed'); // Search is built, so the timed launch only syncs it
    const app = await drive({ notebook, support: SUPPORT });
    try {
      const { page } = app;
      await page.evaluate(`(async () => {
        ${HELPERS}
        await openSearch();
        typeSearch(${JSON.stringify(OUTSIDE_WORD)});
        await until(searched(${JSON.stringify(OUTSIDE_WORD)}));
      })()`);
      const noticed = () =>
        [...app.output().matchAll(/neuron:noticed ([\d.]+)/g)].map((m) => Number(m[1]));
      const runs = [];
      for (let i = 0; i < 11; i++) {
        // A digit first sorts it above every other Note at the root, so its row is in view.
        const path = `0 Outside ${i}.md`;
        const before = noticed().length;
        const shown = page.evaluate<number>(SHOWN(path, i + 1));
        await writeFile(join(notebook, path), `An outside ${OUTSIDE_WORD}, number ${i}.\n`);
        const at = await shown;
        const after = noticed();
        if (after.length === before) throw new Error(`main never noticed ${path}`);
        runs.push(at - after[before]!);
      }
      const { ms, runs: all } = summary(runs);
      return { ms, recorded: `a new Note at the root, with Search open; runs ${all} ms` };
    } finally {
      await app.quit();
    }
  } finally {
    forget(notebook);
    rmSync(notebook, { recursive: true, force: true });
  }
}

/**
 * Runs in the window: archives `paths` as one batch and undoes it, trashes them and undoes it, then
 * trashes them again, restores them and undoes the restore, each timed to main's answer, which comes
 * once the files, the Link index and Search have followed. It restores them once more, untimed, so
 * the Notebook ends as it began. It counts the Notes in the Archive and the Trash after each step.
 */
const BATCHES = (paths: string[]) => `(async () => {
  // shortcut: nothing signals that the Link index built after launch is done; 5 s is ample on the reference Mac.
  await new Promise((r) => setTimeout(r, 5000));
  const notes = (folder) => folder ? folder.children.reduce((n, item) =>
    n + (item.kind === 'folder' ? notes(item) : item.kind === 'note' ? 1 : 0), 0) : 0;
  const paths = ${JSON.stringify(paths)};
  const timed = async (what, act) => {
    const start = performance.now();
    const done = await act();
    const ms = performance.now() - start;
    if (!done || done.error) throw new Error(what + ': ' + (done?.error ?? 'nothing to undo'));
    return ms;
  };
  const count = async () => ({ archive: notes(await window.neuron.archiveTree()), trash: notes(await window.neuron.trashTree()) });
  const at = {};
  const archive = await timed('archive', () => window.neuron.archive(paths));
  at.archived = await count();
  const unarchive = await timed('undo of the archive', () => window.neuron.undo());
  at.unarchived = await count();
  const trash = await timed('trash', () => window.neuron.trash(paths));
  at.trashed = await count();
  const untrash = await timed('undo of the trash', () => window.neuron.undo());
  at.untrashed = await count();
  await timed('trash', () => window.neuron.trash(paths));
  const trashed = paths.map((path) => '.trash/' + path);
  const restore = await timed('restore', () => window.neuron.restore(trashed));
  at.restored = await count();
  const unrestore = await timed('undo of the restore', () => window.neuron.undo());
  at.unrestored = await count();
  await timed('restore', () => window.neuron.restore(trashed));
  at.end = await count();
  return { archive, unarchive, trash, untrash, restore, unrestore, at };
})()`;

type Batches = {
  archive: number;
  unarchive: number;
  trash: number;
  untrash: number;
  restore: number;
  unrestore: number;
  at: Record<string, { archive: number; trash: number }>;
};

/**
 * Archives, trashes and restores 1,000 Notes of a copy of the test Notebook as batches, and undoes
 * each, 3 times. Fails if a step left other than 1,000 Notes in the Archive or the Trash, if an undo
 * left any there, or if the Notebook's checksum at the end differs from before. Run once for the
 * three checks that read it.
 */
let batches: Promise<Batches[]> | undefined;
function timeBatches(run: Run) {
  return (batches ??= (async () => {
    const notebook = mkdtempSync(join(tmpdir(), 'neuron-batches-'));
    cpSync(run.notebook, notebook, { recursive: true, mode: constants.COPYFILE_FICLONE });
    const paths = notesBySize(notebook)
      .map((note) => note.path)
      .sort()
      .slice(0, 1000);
    const want: Record<string, { archive: number; trash: number }> = {
      archived: { archive: 1000, trash: 0 },
      unarchived: { archive: 0, trash: 0 },
      trashed: { archive: 0, trash: 1000 },
      untrashed: { archive: 0, trash: 0 },
      restored: { archive: 0, trash: 0 },
      unrestored: { archive: 0, trash: 1000 },
      end: { archive: 0, trash: 0 },
    };
    try {
      await launch({ ...run, notebook }, 'indexed'); // Search is built, so the timed launch only syncs it
      const before = await checksum(notebook);
      const runs: Batches[] = [];
      for (let i = 0; i < 3; i++) {
        const result = (await inPage({ ...run, notebook }, BATCHES(paths))) as Batches;
        for (const [step, counts] of Object.entries(want))
          if (JSON.stringify(result.at[step]) !== JSON.stringify(counts))
            throw new Error(
              `${step}: ${JSON.stringify(result.at[step])} Notes in the Archive and Trash, not ${JSON.stringify(counts)}`,
            );
        if ((await checksum(notebook)) !== before)
          throw new Error('the Notebook is not byte for byte what it was after each undo');
        runs.push(result);
      }
      return runs;
    } finally {
      forget(notebook);
      rmSync(notebook, { recursive: true, force: true });
    }
  })());
}

/** The median of `step`, and its runs with its undo's, from the batch runs. */
async function batchTimes(run: Run, step: 'archive' | 'trash' | 'restore') {
  const undo = ({ archive: 'unarchive', trash: 'untrash', restore: 'unrestore' } as const)[step];
  const runs = await timeBatches(run);
  const { ms, runs: all } = summary(runs.map((r) => r[step]));
  return { ms, recorded: `runs ${all} ms; undo ${summary(runs.map((r) => r[undo])).runs} ms` };
}

/** The test Notebook's Drawing of 1,000 elements with an image, at its root. */
const TEST_DRAWING = 'Test drawing.excalidraw';

function testDrawing(notebook: string) {
  if (!existsSync(join(notebook, TEST_DRAWING)))
    throw new Error(`no ${TEST_DRAWING}: write the test Notebook afresh (bench/README.md)`);
  return TEST_DRAWING;
}

/**
 * Runs in the window: fails if launch loaded any of Excalidraw, then times Command+1 to the
 * restored Drawing's canvas drawn and ready, Excalidraw's code loaded included.
 */
const FIRST_DRAWING = (path: string) => `(async () => {
  ${HELPERS}
  if (excalidraw()) throw new Error('launch loaded Excalidraw');
  return timed(() => key('1', { metaKey: true }), showing(${JSON.stringify(path)}));
})()`;

/** Launches 5 times with the test Drawing restored as Tab 1, timing its first showing each time. */
async function firstDrawing(run: Run) {
  const path = testDrawing(run.notebook);
  await restoreAtLaunch(run.notebook, [path], path);
  const runs = [];
  for (let i = 0; i < 5; i++) runs.push((await inPage(run, FIRST_DRAWING(path))) as number);
  return summary(runs);
}

/**
 * Runs in the window: opens the selected Drawing once so Excalidraw is loaded, then 11 times
 * times Enter to its canvas ready and Esc to the Explorer focused.
 */
const OPEN_DRAWING = (path: string) => `(async () => {
  ${HELPERS}
  const path = ${JSON.stringify(path)};
  const opens = [], putAways = [];
  for (let i = 0; i < 12; i++) {
    document.querySelector('[role=tree]').focus();
    const open = await timed(() => key('Enter'), showing(path));
    const putAway = await timed(() => key('Escape'), explorer);
    if (i) { opens.push(open); putAways.push(putAway); }
  }
  return { opens, putAways };
})()`;

async function openDrawing(run: Run) {
  const path = testDrawing(run.notebook);
  await restoreAtLaunch(run.notebook, [], path);
  return (await inPage(run, OPEN_DRAWING(path))) as { opens: number[]; putAways: number[] };
}

/** Runs in the window: shows each Tab in turn with Control+Tab, top of the list first, so every Open note has been in the Editor. */
const SHOW_EVERY_TAB = (paths: string[]) => `(async () => {
  ${HELPERS}
  for (const path of ${JSON.stringify(paths)}) {
    key('Tab', { ctrlKey: true });
    await until(showing(path));
    await frame();
  }
  await new Promise((settled) => setTimeout(settled, 3000)); // background reads and indexing settle
})()`;

/** The app's processes: the one at `pid` and every process under it (Electron's helpers). */
function processTree(pid: number): number[] {
  const rows = spawnSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' })
    .stdout.trim()
    .split('\n')
    .map((row) => row.trim().split(/\s+/).map(Number));
  const tree = [pid];
  for (let i = 0; i < tree.length; i++)
    for (const [child, parent] of rows) if (parent === tree[i]) tree.push(child!);
  return tree;
}

/** Physical footprint in MB, the figure Activity Monitor shows as Memory, summed over the processes. */
function footprintMB(pids: number[]) {
  let bytes = 0;
  for (const pid of pids) {
    const out = spawnSync('footprint', ['-p', String(pid), '-f', 'bytes', '--noCategories'], {
      encoding: 'utf8',
    }).stdout;
    bytes += Number(/phys_footprint: (\d+) B/.exec(out)?.[1] ?? 0);
  }
  return bytes / 1024 / 1024;
}

/** Restores the 10 largest Notes and the test Drawing as Tabs, shows each, the Drawing last, then sums the app's memory. */
async function memoryWithTenOpen(run: Run) {
  const notes = notesBySize(run.notebook)
    .slice(-10)
    .map((note) => note.path);
  // Restored oldest first, the Tab list shows them the other way: Control+Tab walks it from the top.
  const tabs = [testDrawing(run.notebook), ...notes];
  await restoreAtLaunch(run.notebook, tabs, notes[0]!);
  return (await inPage(run, SHOW_EVERY_TAB(tabs.toReversed()), (_, pid) => {
    const pids = processTree(pid);
    return { mb: Math.round(footprintMB(pids)), processes: pids.length };
  })) as { mb: number; processes: number };
}

export const checks: Check[] = [
  {
    name: 'Launch, warm start: process start to a usable list',
    budgetMs: 800,
    async measure(run) {
      // A true cold start needs the disk cache purged, which needs sudo; recorded only, never judged.
      const purged = spawnSync('sudo', ['-n', '/usr/sbin/purge']).status === 0;
      const first = await launch(run);
      const recorded = purged
        ? `true cold start ${first} ms`
        : `true cold start not measured (needs passwordless \`sudo purge\`); first launch ${first} ms`;
      const warm = [];
      for (let i = 0; i < 7; i++) warm.push(await launch(run));
      return { ms: median(warm), recorded: `${recorded}; warm runs ${warm.join(', ')} ms` };
    },
  },
  {
    name: 'Unfold a Folder: keydown to the new rows laid out',
    budgetMs: 16,
    async measure(run) {
      // Earlier checks reveal Notes, which unfolds and scrolls to them; start from the top, all folded.
      const state = explorerState(SUPPORT, run.notebook);
      await state.saveUnfolded([]);
      await state.saveTabs({ tabs: [], selected: null });
      const { items, runs } = (await inPage(run, UNFOLD)) as { items: number; runs: number[] };
      const ms = Math.round(median(runs) * 10) / 10;
      return {
        ms,
        recorded: `${items} items; runs ${runs.map((r) => r.toFixed(1)).join(', ')} ms`,
      };
    },
  },
  {
    name: 'Open a Note up to 100 KB: Enter to rendered and ready to type',
    budgetMs: 50,
    measure: (run) => timeOpen(run, 100 * 1024),
  },
  {
    name: 'Open a 1 MB Note: Enter to rendered and ready to type',
    budgetMs: 200,
    measure: (run) => timeOpen(run, 2 * 1024 * 1024),
  },
  {
    name: 'Switch Tab: Command+number to the Note shown',
    budgetMs: 50,
    async measure(run) {
      const { ms, runs } = summary((await switchAndPutAway(run)).switches);
      return { ms, recorded: `runs ${runs} ms` };
    },
  },
  {
    name: 'Command palette: results per keystroke',
    budgetMs: 50,
    async measure(run) {
      const { ms, runs } = summary((await inPage(run, PALETTE('notes in index'))) as number[]);
      return { ms, recorded: `typing "notes in index"; runs ${runs} ms` };
    },
  },
  {
    name: 'Put away with Esc: keydown to the Explorer focused',
    budgetMs: 50,
    async measure(run) {
      const { ms, runs } = summary((await switchAndPutAway(run)).putAways);
      return { ms, recorded: `runs ${runs} ms` };
    },
  },
  {
    name: 'Switch between Explorer, Bookmarks and Search: keydown to the View focused',
    budgetMs: 50,
    async measure(run) {
      const done = (await inPage(run, SWITCH_BOOKMARKS)) as { count: number; runs: number[] };
      const { ms, runs } = summary(done.runs);
      return { ms, recorded: `${done.count} Bookmarks; runs ${runs} ms` };
    },
  },
  {
    name: 'Search results per keystroke: typing to the results laid out',
    budgetMs: 50,
    async measure(run) {
      await launch(run, 'indexed'); // the index is complete before this launch types
      const { ms, runs } = summary(
        (await inPage(run, TYPE_IN_SEARCH(['garden plan', 'quiet "summer market']))) as number[],
      );
      return { ms, recorded: `runs ${runs} ms` };
    },
  },
  {
    name: 'Filtered Search per keystroke: typing with #tag to the results laid out',
    budgetMs: 50,
    async measure(run) {
      await launch(run, 'indexed');
      const { ms, runs } = summary(
        (await inPage(
          run,
          TYPE_IN_SEARCH(['#work garden plan', 'summer #home #idea']),
        )) as number[],
      );
      return { ms, recorded: `runs ${runs} ms` };
    },
  },
  {
    name: 'Browse Search results: Down to the Peek laid out',
    budgetMs: 50,
    async measure(run) {
      await launch(run, 'indexed');
      const large = new Set(
        notesBySize(run.notebook)
          .filter((note) => note.bytes > 500_000)
          .map((note) => note.path),
      );
      const done = (await inPage(run, BROWSE_SEARCH(SEARCH_LARGE))) as {
        width: number;
        paths: string[];
        runs: number[];
      };
      // Run i lands on paths[i + 1]; the median hides the 1 MB Notes, so they are listed apart.
      const big = done.runs.filter((_, i) => large.has(done.paths[i + 1]!));
      if (!big.length) throw new Error(`no 1 MB Note among the results for ${SEARCH_LARGE}`);
      const { ms, runs } = summary(done.runs);
      const max = Math.max(...done.runs).toFixed(1);
      return {
        ms,
        recorded: `Search ${done.width}px wide; max ${max} ms; 1 MB Notes ${summary(big).runs} ms; runs ${runs} ms`,
      };
    },
  },
  {
    name: 'First open of a Notebook: process start to a usable Explorer',
    budgetMs: 2000,
    async measure(run) {
      forget(run.notebook);
      return { ms: await launch(run) };
    },
  },
  {
    name: 'First open of a Notebook: process start to Search complete',
    budgetMs: 10_000,
    async measure(run) {
      forget(run.notebook);
      return { ms: await launch(run, 'indexed') };
    },
  },
  {
    name: 'Keystroke to screen in a 100 KB Note: insertText to the line laid out',
    budgetMs: 16,
    async measure(run) {
      const { ms, runs } = summary((await typeFrames(run)).runs);
      return { ms, recorded: `${Math.round(NOTE_100KB.length / 1024)} KB; runs ${runs} ms` };
    },
  },
  {
    name: 'No dropped frames in a 100 KB Note: frames dropped typing or scrolling',
    budgetMs: 0,
    unit: 'frames',
    async measure(run) {
      const { typing, scrolling } = await typeFrames(run);
      const said = (g: typeof typing) =>
        `${g.dropped} dropped, longest ${g.longest} ms against a ${g.frame} ms frame`;
      return {
        ms: typing.dropped + scrolling.dropped,
        recorded: `90 frames each; typing ${said(typing)}; scrolling ${said(scrolling)}`,
      };
    },
  },
  {
    name: 'Type in a 100 KB Note: keystroke to the text on screen',
    budgetMs: 16,
    measure: timeTyping,
  },
  {
    name: 'Search in Note in a 100 KB Note: one letter typed to its matches marked',
    budgetMs: 16,
    async measure(run) {
      const { letters, word } = await findFrames(run);
      const { ms, runs } = summary(letters);
      return { ms, recorded: `runs ${runs} ms; typing "window" ${summary(word).runs} ms` };
    },
  },
  {
    name: 'Save the Open note: Command+S to main’s answer',
    budgetMs: 50,
    measure: timeSave,
  },
  {
    name: 'Cursor move or keystroke in a Note with 20 Links in view: Down or insertText to the line laid out',
    budgetMs: 16,
    measure: timeAmongLinks,
  },
  {
    name: 'Change a Setting that does not affect the listing: save to main settled, no Note read',
    budgetMs: 50,
    measure: timeSettingsChange,
  },
  {
    name: 'Rename a Note 100 others link to: Enter to every Link rewritten',
    budgetMs: 200,
    measure: timeRename,
  },
  {
    name: 'Move 1,000 Notes as one batch: Enter to every file, Link and Search result following and the Explorer redrawn',
    budgetMs: 1000,
    measure: timeBatchMove,
  },
  {
    name: 'Outside change to one Note: main noticing it to the Explorer and Search showing it',
    budgetMs: 100,
    measure: timeOutsideChange,
  },
  {
    name: 'Archive 1,000 Notes as one batch: Archive to every file, Link and Search result following',
    budgetMs: 1000,
    measure: (run) => batchTimes(run, 'archive'),
  },
  {
    name: 'Trash 1,000 Notes as one batch: Trash to every file dated, Link and Search result following',
    budgetMs: 1000,
    measure: (run) => batchTimes(run, 'trash'),
  },
  {
    name: 'Restore 1,000 Notes as one batch: Restore to every file undated, Link and Search result following',
    budgetMs: 1000,
    measure: (run) => batchTimes(run, 'restore'),
  },
  {
    name: 'Show the Right sidebar with 1,000 Scheduled tasks: keydown to its list laid out, no file read',
    budgetMs: 50,
    measure: timeRightSidebar,
  },
  {
    name: 'Memory with the test Notebook, 10 Open notes and one Drawing showing, every process of the app',
    budgetMs: 300,
    unit: 'MB',
    async measure(run) {
      const { mb, processes } = await memoryWithTenOpen(run);
      return {
        ms: mb,
        recorded: `the 10 largest Notes shown in turn, then ${TEST_DRAWING}; ${processes} processes`,
      };
    },
  },
  {
    name: 'First Drawing of a session: Command+1 to the canvas ready, Excalidraw loaded included',
    budgetMs: 400,
    async measure(run) {
      const { ms, runs } = await firstDrawing(run);
      return { ms, recorded: `${TEST_DRAWING}, 1,000 elements; one launch each; runs ${runs} ms` };
    },
  },
  {
    name: 'Open a Drawing: Enter to the canvas ready, Excalidraw already loaded',
    budgetMs: 100,
    async measure(run) {
      const { ms, runs } = summary((await openDrawing(run)).opens);
      return { ms, recorded: `${TEST_DRAWING}, 1,000 elements; runs ${runs} ms` };
    },
  },
  {
    name: 'Put away a Drawing with Esc: keydown to the Explorer focused',
    budgetMs: 50,
    async measure(run) {
      const { ms, runs } = summary((await openDrawing(run)).putAways);
      return { ms, recorded: `runs ${runs} ms` };
    },
  },
];
