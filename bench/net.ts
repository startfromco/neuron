// The regression net (spec #164): what Neuron promises, checked end to end on the packaged app.
// Usage: pnpm net [scenario name ...]. Exits 1 when any check fails. See bench/README.md.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { basename, dirname, join } from 'node:path';
import { corner, front, resize } from './corner.ts';
import { APP, launch, sleep, type Page } from './drive.ts';
import { dayOf } from '../src/shared/due.ts';
import type { Work } from '../src/shared/notebook.ts';
import { VIBRANT_ROLES, variable } from '../src/shared/themeRoles.ts';
import { checksum, runNet, skip, writeNotebook, type Scenario } from './net-kit.ts';

if (!existsSync(APP)) throw new Error(`No packaged app at ${APP}; run pnpm package`);

// ---- Notebooks and app state, a fresh pair per scenario, gone at exit ----

const temps: string[] = [];
process.on('exit', () => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});
const temp = (name: string) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `neuron-net-${name}-`)));
  temps.push(dir);
  return dir;
};
/** A Notebook folder holding `files`, and a support folder of its own for the app's state. */
async function notebookOf(files: Record<string, string | Buffer>) {
  const notebook = temp('notebook');
  await writeNotebook(notebook, files);
  return { notebook, support: temp('support') };
}
const read = (notebook: string, path: string) => readFileSync(join(notebook, path), 'utf8');
/** Every file in the Notebook by its path, `.neuron` left out. */
const filesIn = (notebook: string) =>
  readdirSync(notebook, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name).slice(notebook.length + 1))
    .filter((p) => !p.startsWith('.neuron/'))
    .sort();
/** Polls `ok` on the Node side until it holds; throws naming `what` after `ms`. */
async function eventually(ok: () => boolean, what: string, ms = 4000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}`);
    await sleep(25);
  }
}
const equalTo = <T>(a: T, b: T) => JSON.stringify(a) === JSON.stringify(b);
function equal<T>(actual: T, expected: T, what: string) {
  const [a, e] = [JSON.stringify(actual), JSON.stringify(expected)];
  if (a !== e) throw new Error(`${what}: expected ${e}, got ${a}`);
}

// ---- What the page shows ----

const VIEW = `document.querySelector('.editor .cm-content').cmTile.root.view`;
const SHOWING = `(document.querySelector('.editor [data-note]')?.dataset.note ?? document.querySelector('[data-drawing]')?.dataset.drawing ?? document.querySelector('[data-todo]')?.dataset.todo ?? null)`;
type Tree = 'Explorer' | 'Archive' | 'Trash';
/** The tree of the Explorer, the Archive or the Trash; a covered View stays in the page. */
const TREE = (label: Tree) => `[role=tree][aria-label=${label}]`;
/** The rows of a tree by path, as many as are drawn. */
const ROWS = (label: Tree) =>
  `[...document.querySelectorAll('${TREE(label)} [role=treeitem][data-path]')].map((r) => r.dataset.path)`;
const TEXT = `${VIEW}.state.doc.toString()`;
/** The quiet line's text after a rename, move, archive or trash. */
const NOTICE = `[...document.querySelectorAll('.save-notice')].map((n) => n.textContent).join(' ')`;

/** Search's results as `Folder/Title`, once `query` has its results and the index is complete. */
async function search(page: Page, query: string) {
  if (!(await page.evaluate<boolean>(`!!document.querySelector('.search:not([hidden])')`))) {
    await page.key('p', { meta: true, shift: true });
    await page.until(`document.activeElement?.classList.contains('search-field')`, 'Search');
  }
  await page.fill('.search-field', query);
  return page.until<string[]>(
    `(() => {
      const search = document.querySelector('.search');
      if (search.dataset.query !== ${JSON.stringify(query)} || 'indexing' in search.dataset) return null;
      return [...search.querySelectorAll('[role=option]')].map((o) => {
        const title = o.querySelector('[data-slot=item-title]');
        if (!title) return o.textContent.trim();
        const folder = o.querySelector('[data-slot=item-description]').textContent.trim();
        return folder ? folder + '/' + title.textContent.trim() : title.textContent.trim();
      });
    })()`,
    `Search for ${query}`,
  );
}
/** Searches until `ok` holds for the results, as Search updates when the index changes. */
async function searchUntil(
  page: Page,
  query: string,
  ok: (hits: string[]) => boolean,
  what: string,
  ms = 4000,
) {
  const end = Date.now() + ms;
  let hits = await search(page, query);
  while (!ok(hits)) {
    if (Date.now() > end)
      throw new Error(`${what}: Search for ${query} shows ${JSON.stringify(hits)}`);
    await sleep(100);
    hits = await search(page, query);
  }
  return hits;
}
/** Esc out of Search back to where it was opened. */
async function closeSearch(page: Page) {
  await page.evaluate(`document.querySelector('.search-field').focus()`);
  await page.key('Escape');
  await page.until(`!document.querySelector('.search:not([hidden])')`, 'Search to close');
}

/** Opens a Note or Drawing through the Command palette, by its Title. */
async function openByPalette(page: Page, title: string, path: string) {
  await page.key('p', { meta: true });
  await page.until(
    `document.activeElement?.getAttribute('aria-label') === 'Command palette'`,
    'the palette',
  );
  await page.type(title);
  await page.until(
    `[...document.querySelectorAll('#palette-list [aria-selected=true]')].some((r) => r.textContent.includes(${JSON.stringify(title)}))`,
    `${title} in the palette`,
  );
  await page.key('Enter');
  await page.until(`${SHOWING} === ${JSON.stringify(path)}`, `${path} open`);
}
/** The Launchbar's icons by name, left to right as they show. */
const LAUNCHBAR = `[...document.querySelectorAll('[data-icon]')].sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).map((b) => b.getAttribute('aria-label')).join()`;
/** Whether Search's Launchbar icon is lit. */
const SEARCH_LIT = `document.querySelector('[data-icon][aria-label=Search]').getAttribute('aria-pressed') === 'true'`;
/** Whether a Launchbar icon took focus, which a click on one never does. */
const ICON_FOCUSED = `!!document.activeElement?.closest('[data-icon]')`;
/** The place select of a Launchbar icon in the Settings View's Launchbar section. */
const PLACE_SELECT = (name: string) =>
  `document.querySelector('[data-slot=select-trigger][data-place-of=${JSON.stringify(name)}]')`;
/** Opens the select `trigger` finds and clicks the row that saves `value`, as a hand does; a promise, so awaited by `evaluate`. */
const CHOOSE = (trigger: string, value: string) =>
  `(async () => {
    const trigger = ${trigger};
    if (!trigger) throw new Error('no select to open');
    trigger.click();
    let row = null;
    for (let i = 0; i < 100 && !row; i++) {
      await new Promise((ok) => setTimeout(ok, 10));
      row = [...document.querySelectorAll('[data-slot=select-item]')].find((r) => r.dataset.value === ${JSON.stringify(value)});
    }
    if (!row) throw new Error('no row for ' + ${JSON.stringify(value)});
    row.click();
    for (let i = 0; i < 100 && document.querySelector('[data-slot=select-content]'); i++)
      await new Promise((ok) => setTimeout(ok, 10));
  })()`;
/** Drags the mouse from one point of the window to another, as a hand on the trackpad does. */
async function drag(page: Page, x0: number, y0: number, x1: number, y1: number) {
  await press(page, x0, y0, x1, y1);
  await mouse(page, 'mouseReleased', x1, y1, 0);
}
/** One mouse event at a point of the window, the left button down while `buttons` is 1; `clickCount` 2 is a double-click's second press. */
const mouse = (page: Page, type: string, x: number, y: number, buttons: number, clickCount = 1) =>
  page.send('Input.dispatchMouseEvent', {
    type,
    x,
    y,
    // A move that names a button reaches the page as a drag with it held.
    button: type === 'mouseMoved' && !buttons ? 'none' : 'left',
    buttons,
    clickCount,
  });
/** Moves the mouse to a point of the window and clicks there. */
async function clickAt(page: Page, x: number, y: number) {
  await mouse(page, 'mouseMoved', x, y, 0);
  await mouse(page, 'mousePressed', x, y, 1);
  await mouse(page, 'mouseReleased', x, y, 0);
}
/** Clicks what `element` finds with the pointer. */
async function pointAndClick(page: Page, element: string) {
  const [x, y] = await page.until<[number, number]>(
    `(() => { const r = ${element}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`,
    element,
  );
  await clickAt(page, x, y);
}
/** A drag from one point to another, the button still held at the end. */
async function press(page: Page, x0: number, y0: number, x1: number, y1: number) {
  await mouse(page, 'mouseMoved', x0, y0, 0);
  await mouse(page, 'mousePressed', x0, y0, 1);
  for (let step = 1; step <= 5; step++)
    await mouse(page, 'mouseMoved', x0 + ((x1 - x0) * step) / 5, y0 + ((y1 - y0) * step) / 5, 1);
}
/** Opens a Note or Drawing from its row in the Explorer with Enter. */
async function openInExplorer(page: Page, path: string) {
  await select(page, [path]);
  await page.key('Enter');
  await page.until(`${SHOWING} === ${JSON.stringify(path)}`, `${path} open`);
}
/** Puts the cursor at `at` (end of the Note when left out) in the Editor, focused. */
const cursor = (page: Page, at?: number) =>
  page.evaluate(
    `(() => { const v = ${VIEW}; v.dispatch({ selection: { anchor: ${at ?? 'v.state.doc.length'} } }); v.focus(); })()`,
  );
/** The palette's rows for what is typed after `>`, or for a Note's Title. */
async function paletteRun(page: Page, command: string) {
  await page.key('p', { meta: true });
  await page.until(
    `document.activeElement?.getAttribute('aria-label') === 'Command palette'`,
    'the palette',
  );
  await page.type(`>${command}`);
  await page.until(
    `document.querySelector('#palette-list [aria-selected=true]')?.textContent.includes(${JSON.stringify(command)})`,
    `${command} in the palette`,
  );
  await page.key('Enter');
}
/** Unfolds every Folder from the Explorer header: its one icon collapses first when any is unfolded. */
async function expandAll(page: Page) {
  await page.evaluate(`document.querySelector('[aria-label="Collapse all Folders"]')?.click()`);
  await page.until(
    `document.querySelector('[aria-label="Expand all Folders"]')`,
    'Expand all Folders',
  );
  await page.click('[aria-label="Expand all Folders"]');
}
/** The text of the tooltip that shows, or null. */
const TOOLTIP = `(document.querySelector('[data-slot=tooltip]')?.textContent ?? null)`;
/** Rests the pointer on the button `element` finds and gives the text of its tooltip: its name, then its Shortcut. */
async function tooltip(page: Page, element: string) {
  await mouse(page, 'mouseMoved', 400, 500, 0);
  await page.until(`${TOOLTIP} === null`, 'no tooltip');
  const [x, y] = await page.until<[number, number]>(
    `(() => { const r = ${element}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`,
    element,
  );
  await mouse(page, 'mouseMoved', x, y, 0);
  return page.until<string>(TOOLTIP, `the tooltip of ${element}`);
}
/** Shows the Explorer in the Pane with the tree focused. */
async function explorer(page: Page) {
  await page.key('e', { meta: true, shift: true });
  await page.until(
    `document.activeElement?.getAttribute('role') === 'tree'`,
    'the Explorer focused',
  );
}
/** Shows the Archive or the Trash in the Pane, every Folder in it unfolded, the tree focused. */
async function place(page: Page, label: 'Archive' | 'Trash') {
  await paletteRun(page, `Show ${label}`);
  const folded = `${TREE(label)} [aria-expanded=false][data-path]`;
  await page.until(`document.querySelector('${TREE(label)}')`, `the ${label}`);
  for (
    let i = 0;
    i < 20 && (await page.evaluate<boolean>(`!!document.querySelector('${folded}')`));
    i++
  ) {
    await page.click(folded);
    await sleep(50);
  }
  await page.evaluate(`document.querySelector('${TREE(label)}').focus()`);
}
/** Selects these rows in the View shown (the Explorer when left out), the first by a click and the rest by Command-clicks. */
async function select(page: Page, paths: string[], label: Tree = 'Explorer') {
  if (label === 'Explorer') {
    await explorer(page);
    // Only when a row is folded away: unfolding a big Folder can push the rest out of the drawn rows.
    const drawn = await rows(page);
    if (paths.some((p) => !drawn.includes(p))) await expandAll(page);
  }
  for (const [i, path] of paths.entries())
    await page.click(`${TREE(label)} [data-path=${JSON.stringify(path)}]`, { meta: i > 0 });
  await page.until(
    `JSON.stringify([...document.querySelectorAll('${TREE(label)} [aria-selected=true][data-path]')].map((r) => r.dataset.path).sort()) === ${JSON.stringify(JSON.stringify([...paths].sort()))}`,
    `the Selection ${paths.join(', ')}`,
  );
  await page.evaluate(`document.querySelector('${TREE(label)}').focus()`);
}
/** The rows of the Explorer, the Archive or the Trash. */
const rows = (page: Page, label: Tree = 'Explorer') => page.evaluate<string[]>(ROWS(label));

// ---- Scenarios ----

const save: Scenario = {
  name: 'Save',
  async run(t) {
    const { notebook, support } = await notebookOf({
      'Inbox.md': '# Inbox\n\n',
      'Other.md': 'nothing here\n',
      'Easel.excalidraw': DRAWING,
    });
    const app = await launch({ notebook, support });
    const { page } = app;
    try {
      await page.evaluate(`window.net.mark = 'no reload'`);
      await openByPalette(page, 'Inbox', 'Inbox.md');
      await cursor(page);
      await page.type('zebracorn #nettag');
      await t.check('typed text is on disk after autosave', () =>
        eventually(() => read(notebook, 'Inbox.md') === '# Inbox\n\nzebracorn #nettag', 'the save'),
      );
      await t.check('Search finds the typed text', async () => {
        await searchUntil(page, 'zebracorn', (hits) => hits.includes('Inbox'), 'Inbox');
      });
      await t.check('a #tag typed in the body filters Search', async () => {
        const hits = await searchUntil(page, '#nettag', (hits) => hits.length > 0, 'a hit');
        equal(hits, ['Inbox'], 'hits for #nettag');
      });
      await closeSearch(page);
      await page.until(`${SHOWING} === 'Inbox.md'`, 'Inbox back');
      await t.check('setting the Bookmark Property adds the Note to Bookmarks', async () => {
        await cursor(page, 0);
        await page.type('---\nbookmark: true\n---\n');
        await eventually(
          () => read(notebook, 'Inbox.md').startsWith('---\nbookmark: true\n---\n'),
          'the save',
        );
        await page.key('d', { meta: true, shift: true });
        await page.until(
          `document.querySelector('.bookmarks [data-path="Inbox.md"]')`,
          'Inbox in Bookmarks',
        );
      });
      await t.check(
        'removing the Bookmark Property (Command+D) removes it from Bookmarks',
        async () => {
          await page.key('1', { meta: true });
          await page.until(`${SHOWING} === 'Inbox.md'`, 'Inbox back');
          // The Editor keeps the Frontmatter out of reach of typing: Toggle Bookmark removes the line.
          await page.key('d', { meta: true });
          await eventually(
            () => read(notebook, 'Inbox.md') === '# Inbox\n\nzebracorn #nettag',
            'the save',
          );
          await page.key('d', { meta: true, shift: true });
          await page.until(
            `document.querySelector('.bookmarks') && !document.querySelector('.bookmarks [data-path="Inbox.md"]')`,
            'Inbox gone from Bookmarks',
          );
        },
      );
      await t.check('no Conflicted copy and no reload from its own saves', async () => {
        equal(filesIn(notebook), ['Easel.excalidraw', 'Inbox.md', 'Other.md'], 'files');
        equal(await page.evaluate(`window.net.outside`), [], 'outside changes seen');
        equal(await page.evaluate(`window.net.mark`), 'no reload', 'the page');
        await page.key('1', { meta: true });
        await page.until(`${SHOWING} === 'Inbox.md'`, 'Inbox back');
        equal(await page.evaluate(TEXT), '# Inbox\n\nzebracorn #nettag', 'the Editor');
      });
      await t.check(
        'saves one after another, the watcher looking between and during them, are never taken for outside changes',
        async () => {
          await cursor(page);
          // Each save lands as the watcher's 100 ms quiet ends after the one before, or just after.
          for (let i = 0; i < 30; i++) {
            await page.type('q');
            await page.key('s', { meta: true });
            await sleep(80 + (i % 5) * 15);
          }
          const typed = `# Inbox\n\nzebracorn #nettag${'q'.repeat(30)}`;
          await eventually(() => read(notebook, 'Inbox.md') === typed, 'every save on disk');
          await sleep(1000); // time for the watcher to look at the last
          equal(filesIn(notebook), ['Easel.excalidraw', 'Inbox.md', 'Other.md'], 'files');
          equal(await page.evaluate(`window.net.outside`), [], 'outside changes seen');
          equal(await page.evaluate(`window.net.mark`), 'no reload', 'the page');
          equal(await page.evaluate(TEXT), typed, 'the Editor');
        },
      );
      await t.check(
        'a Drawing shows the Theme’s canvas, and its saves are on disk with its own background, never taken for outside changes',
        async () => {
          // Copies off the board are caught in the page, for the check after this one: the Mac's clipboard is left alone.
          await page.evaluate(
            `void (navigator.clipboard.write = async (items) => { window.net.copied = items; })`,
          );
          await openByPalette(page, 'Easel', 'Easel.excalidraw');
          const canvas = await page.until<{ x: number; y: number }>(
            `(() => { const r = document.querySelector('.drawing-board canvas.interactive').getBoundingClientRect(); return r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`,
            'the canvas',
          );
          // A click on an empty spot, so the board has the keyboard before the first tool key.
          await drag(page, canvas.x + 200, canvas.y + 200, canvas.x + 200, canvas.y + 200);
          for (let i = 0; i < 4; i++) {
            await page.press('r', 82); // the Rectangle tool
            await drag(
              page,
              canvas.x - 200 + i * 60,
              canvas.y - 40,
              canvas.x - 160 + i * 60,
              canvas.y,
            );
            await page.key('s', { meta: true });
            await sleep(80 + i * 30);
          }
          await eventually(
            () => JSON.parse(read(notebook, 'Easel.excalidraw')).elements.length === 4,
            'four rectangles on disk',
          );
          // The board shows the Theme's canvas, not Excalidraw's white (dark: its fixed near-black), and the
          // file keeps Excalidraw's own background.
          equal(
            await page.evaluate(`(() => {
              const board = document.querySelector('.drawing-board .excalidraw');
              const canvas = board.querySelector('canvas.excalidraw__canvas:not(.interactive)');
              const corner = canvas.getContext('2d').getImageData(1, 1, 1, 1).data[3];
              return { corner, ground: getComputedStyle(board).backgroundColor };
            })()`),
            { corner: 0, ground: await painted(page, 'canvas') },
            'the board',
          );
          equal(
            JSON.parse(read(notebook, 'Easel.excalidraw')).appState.viewBackgroundColor,
            '#ffffff',
            'the background on disk',
          );
          await sleep(1500); // past autosave and the watcher's look
          equal(filesIn(notebook), ['Easel.excalidraw', 'Inbox.md', 'Other.md'], 'files');
          equal(await page.evaluate(`window.net.outside`), [], 'outside changes seen');
          equal(await page.evaluate(`window.net.mark`), 'no reload', 'the page');
        },
      );
      await t.check(
        'a Drawing copied as PNG from Excalidraw’s menu has its own white background, not the transparent one shown',
        async () => {
          const at = await page.evaluate<{ x: number; y: number }>(
            `(() => { const r = document.querySelector('.drawing-board canvas.interactive').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height - 120 }; })()`,
          );
          for (const type of ['mousePressed', 'mouseReleased'])
            await page.send('Input.dispatchMouseEvent', {
              type,
              ...at,
              button: 'right',
              clickCount: 1,
            });
          await page.until(`document.querySelector('.context-menu')`, 'Excalidraw’s menu');
          await page.evaluate(
            `[...document.querySelectorAll('.context-menu li button')].find((b) => /PNG/.test(b.textContent)).click()`,
          );
          await page.until(`window.net.copied`, 'the copy');
          equal(
            await page.evaluate(`(async () => {
              const image = await createImageBitmap(await window.net.copied[0].getType('image/png'));
              const canvas = new OffscreenCanvas(image.width, image.height);
              const context = canvas.getContext('2d');
              context.drawImage(image, 0, 0);
              return [...context.getImageData(1, 1, 1, 1).data];
            })()`),
            [255, 255, 255, 255],
            'the copy’s corner',
          );
        },
      );
    } finally {
      await app.quit();
    }
  },
};

/** A one-pixel PNG, for an Attachment an Embed can show. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const DRAWING = JSON.stringify({
  type: 'excalidraw',
  version: 2,
  source: 'neuron-net',
  elements: [],
  appState: {},
  files: {},
});

/** The Link spans in the Editor (or `within`) whose text is `text`: `broken` or `link`; null when there is none. */
const linkState = (text: string, within = '.editor') =>
  `(() => { const el = [...document.querySelectorAll('${within} .md-link')].find((l) => l.textContent === ${JSON.stringify(text)});
    return el ? (el.classList.contains('md-link-broken') ? 'broken' : 'link') : null; })()`;
/** Follows the Link whose text is `text` as a Command-click does. */
const followLink = (page: Page, text: string, nth = 0) =>
  page.click('.editor .md-link', { text, nth, meta: true });

const links: Scenario = {
  name: 'Links',
  async run(t) {
    const { notebook, support } = await notebookOf({
      'A/Source.md': [
        'Missing: [[Missing]]',
        'Gone: [[Gone]]',
        'Sketch: [[Sketch.excalidraw]]',
        'Shared: [[Shared]]',
        'Clash: [[Clash]]',
        'Copy: [[Clash (conflicted copy 2026-12-06)]]',
        '',
        '![[Embedded]]',
        '',
        '![[pic.png]]',
        '',
        'end',
      ].join('\n'),
      'A/Sketch.md': 'a Note named like the Drawing\n',
      'B/Sketch.excalidraw': DRAWING,
      'Shared.md': 'root\n',
      'A/Shared.md': 'beside\n',
      'B/Shared.md': 'elsewhere\n',
      'A/Clash (conflicted copy 2026-12-06).md': 'the copy\n',
      'B/Clash.md': 'the original\n',
      'Embedded.md': '# Embedded\n\nshown in place\n',
      '.attachment/pic.png': PNG,
      '.archive/Gone.md': 'archived\n',
    });
    const app = await launch({ notebook, support });
    const { page } = app;
    const source = async () => {
      await openByPalette(page, 'Source', 'A/Source.md');
      await cursor(page);
    };
    try {
      await source();
      await t.check('a Link to a missing Note shows as a Broken link', async () => {
        await page.until(`${linkState('Missing')} === 'broken'`, 'Missing broken');
      });
      await t.check('following a Broken link creates the Note and opens it', async () => {
        await followLink(page, 'Missing');
        await page.until(`${SHOWING} === 'A/Missing.md'`, 'A/Missing.md open');
        await eventually(() => existsSync(join(notebook, 'A/Missing.md')), 'A/Missing.md on disk');
        await source();
        await page.until(`${linkState('Missing')} === 'link'`, 'Missing no longer broken');
      });
      await t.check('a Link to an archived Note does not show as broken', async () => {
        await page.until(`${linkState('Gone')} === 'link'`, 'Gone resolved');
      });
      await t.check('following a Link to an archived Note opens it in the Archive', async () => {
        await followLink(page, 'Gone');
        await page.until(`${SHOWING} === '.archive/Gone.md'`, '.archive/Gone.md open');
        await source();
      });
      await t.check('a Link to a Drawing with its extension opens the Drawing', async () => {
        // The Link shows the Title, `Sketch`, though it spells the extension; A/Sketch.md sits beside.
        await followLink(page, 'Sketch');
        await page.until(`${SHOWING} === 'B/Sketch.excalidraw'`, 'the Drawing open', 15000);
        await source();
      });
      await t.check('a shared Title opens the Note in the same Folder', async () => {
        await followLink(page, 'Shared');
        await page.until(`${SHOWING} === 'A/Shared.md'`, 'A/Shared.md open');
        await source();
      });
      await t.check('a Conflicted copy is never opened by a Link', async () => {
        await followLink(page, 'Clash');
        await page.until(`${SHOWING} === 'B/Clash.md'`, 'B/Clash.md open');
        await source();
        await page.until(
          `${linkState('Clash (conflicted copy 2026-12-06)')} === 'broken'`,
          'the Link spelling the copy broken',
        );
      });
      await t.check('an Embed of a Note shows it in place', async () => {
        await page.until(
          `[...document.querySelectorAll('.editor .md-embed:not(.md-embed-missing)')].some((e) => e.textContent.includes('shown in place'))`,
          'the Note Embed',
        );
      });
      await t.check('an Embed of an Attachment shows it', async () => {
        await page.until(
          `[...document.querySelectorAll('.editor img.md-image')].some((i) => i.complete && i.naturalWidth === 1)`,
          'the image Embed',
        );
      });
      await t.check('the Peek draws Links and Embeds as the Editor does', async () => {
        await paletteRun(page, 'Split');
        await search(page, 'Gone'); // only A/Source.md: the Archive is not searched
        const peek = '.search-peek';
        await page.until(
          `document.querySelector('${peek} [data-note]')?.dataset.note === 'A/Source.md'`,
          'the Peek of A/Source.md',
        );
        await page.until(
          `${linkState('Gone', peek)} === 'link' && ${linkState('Sketch', peek)} === 'link' && ${linkState('Clash', peek)} === 'link' && ${linkState('Clash (conflicted copy 2026-12-06)', peek)} === 'broken'`,
          "the Peek's Links resolved as in the Editor",
        );
        await page.until(
          `[...document.querySelectorAll('${peek} img.md-image')].some((i) => i.complete && i.naturalWidth === 1)`,
          'the image Embed in the Peek',
        );
        await closeSearch(page);
      });
    } finally {
      await app.quit();
    }
  },
};

/** Command+Shift+R on the selected row, the new name typed, Enter; waits for the quiet line. */
async function rename(page: Page, path: string, name: string) {
  await select(page, [path]);
  await page.key('r', { meta: true, shift: true });
  const title = path
    .split('/')
    .pop()!
    .replace(/\.(md|excalidraw|todo)$/, '');
  const field = `[aria-label=${JSON.stringify(`Rename ${title}`)}]`;
  await page.until(`document.activeElement?.matches(${JSON.stringify(field)})`, 'the rename field');
  await page.fill(field, name);
  await page.key('Enter');
  await page.until(`${NOTICE}.includes('Renamed')`, 'the Renamed line');
}
/** Command+Z in the Explorer, waiting for the quiet line to say it was undone. */
async function undo(page: Page) {
  await explorer(page);
  await page.key('z', { meta: true });
  await page.until(`${NOTICE}.includes('Undone')`, 'the Undone line');
}
/** Every file's bytes by its path, once the Notebook has settled. */
async function snapshot(notebook: string) {
  await settled(notebook);
  return Object.fromEntries(
    readdirSync(notebook, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => [
        join(e.parentPath, e.name).slice(notebook.length + 1),
        readFileSync(join(e.parentPath, e.name)).toString('base64'),
      ]),
  );
}
type Snapshot = Awaited<ReturnType<typeof snapshot>>;
/** Throws naming each file added, removed or changed between two snapshots; files in `except` may differ in bytes but must still be there. */
function sameFiles(now: Snapshot, then: Snapshot, what: string, except: readonly string[] = []) {
  const paths = [...new Set([...Object.keys(now), ...Object.keys(then)])].sort();
  const wrong = paths.flatMap((p) =>
    !(p in now)
      ? [`${p} missing`]
      : !(p in then)
        ? [`${p} added`]
        : now[p] !== then[p] && !except.includes(p)
          ? [`${p} changed`]
          : [],
  );
  if (wrong.length) throw new Error(`${what}: ${wrong.join(', ')}`);
}

/** The Notebook's checksum once it has stopped changing. */
async function settled(notebook: string) {
  let last = '';
  for (let sum = await checksum(notebook); sum !== last; sum = await checksum(notebook)) {
    last = sum;
    await sleep(300);
  }
  return last;
}

/** Clicks `count` times in a row near the left edge of the focused field, with ⇧ held for `shift`. */
async function clickField(page: Page, count: number, shift = false) {
  const [x, y] = await page.evaluate<[number, number]>(
    `(() => { const r = document.activeElement.getBoundingClientRect(); return [r.x + 12, r.y + r.height / 2]; })()`,
  );
  await mouse(page, 'mouseMoved', x, y, 0);
  for (let clickCount = 1; clickCount <= count; clickCount++)
    for (const type of ['mousePressed', 'mouseReleased'])
      await page.send('Input.dispatchMouseEvent', {
        type,
        x,
        y,
        button: 'left',
        buttons: type === 'mousePressed' ? 1 : 0,
        clickCount,
        modifiers: shift ? 8 : 0,
      });
  await sleep(300); // time for an item to open, were it going to
}
/** The focused field's label and the text selected in it. */
const FIELD = `(() => { const f = document.activeElement; return [f.getAttribute('aria-label'), f.value?.slice(f.selectionStart, f.selectionEnd)]; })()`;

const renameField: Scenario = {
  name: 'Rename field',
  async run(t) {
    const { notebook, support } = await notebookOf({
      'Garden plan.md': 'a plan\n',
      'Garden sketch.excalidraw': DRAWING,
      'Garden tasks.todo': '{"type":"neuron-todo","version":1,"tasks":[]}\n',
      'Garden work/Note.md': 'a note\n',
      'Other.md': 'other\n',
    });
    const app = await launch({ notebook, support });
    const { page } = app;
    const before = await settled(notebook);
    const SELECTED = `[...document.querySelectorAll('${TREE('Explorer')} [aria-selected=true][data-path]')].map((r) => r.dataset.path)`;
    try {
      for (const path of [
        'Garden plan.md',
        'Garden sketch.excalidraw',
        'Garden tasks.todo',
        'Garden work',
      ])
        await t.check(
          `clicks in the Rename field of ${path} select its text and open nothing (#270)`,
          async () => {
            const title = path.replace(/\.\w+$/, '');
            const label = `Rename ${title}`;
            await select(page, [path]);
            const listed = await rows(page);
            await page.key('r', { meta: true, shift: true });
            await page.until(
              `document.activeElement?.getAttribute('aria-label') === ${JSON.stringify(label)}`,
              'the rename field',
            );
            const typed = `Garden ${title}`;
            await page.fill(`[aria-label=${JSON.stringify(label)}]`, typed);
            for (const [count, text] of [
              [2, 'Garden'],
              [3, typed],
            ] as const) {
              await clickField(page, count);
              equal(await page.evaluate(FIELD), [label, text], `the field after ${count} clicks`);
              equal(await page.evaluate(SHOWING), null, 'what is open');
              equal(await rows(page), listed, 'the rows');
              await sleep(600); // the next click is no part of these
            }
            await page.evaluate(
              `document.activeElement.setSelectionRange(${typed.length}, ${typed.length})`,
            );
            await clickField(page, 1, true);
            const [field, text] = await page.evaluate<[string, string]>(FIELD);
            equal([field, typed.endsWith(text) && text.length > 6], [label, true], 'after ⇧-click');
            equal(await page.evaluate(SELECTED), [path], 'the Selection');
            equal(await rows(page), listed, 'the rows after ⇧-click');
            await page.key('Escape');
          },
        );
      await t.check('a drag from the name out onto its row leaves a Folder as it is', async () => {
        await select(page, ['Garden work']);
        const listed = await rows(page);
        await page.key('r', { meta: true, shift: true });
        await page.until(`${FIELD}[0] === 'Rename Garden work'`, 'the rename field');
        const [x, y] = await page.evaluate<[number, number]>(
          `(() => { const r = document.activeElement.getBoundingClientRect(); return [r.x, r.y + r.height / 2]; })()`,
        );
        for (const shift of [false, true]) {
          for (const [type, dx] of [
            ['mousePressed', 40],
            ['mouseMoved', 10],
            ['mouseMoved', -8],
            ['mouseReleased', -8],
          ] as const)
            await page.send('Input.dispatchMouseEvent', {
              type,
              x: x + dx,
              y,
              button: 'left',
              buttons: type === 'mouseReleased' ? 0 : 1,
              clickCount: 1,
              modifiers: shift ? 8 : 0,
            });
          await sleep(600);
          equal(await rows(page), listed, 'the rows');
          equal((await page.evaluate<string[]>(FIELD))[0], 'Rename Garden work', 'the field');
        }
        await page.key('Escape');
      });
      for (const kind of ['Note', 'Drawing', 'Todo', 'Folder'])
        await t.check(`a double-click in the name of a new ${kind} selects the word`, async () => {
          await select(page, ['Garden work']);
          const [x, y] = await page.evaluate<[number, number]>(
            `(() => { const r = document.querySelector('[data-path="Garden work"]').getBoundingClientRect(); return [r.x + 60, r.y + 10]; })()`,
          );
          for (const type of ['mousePressed', 'mouseReleased'])
            await page.send('Input.dispatchMouseEvent', {
              type,
              x,
              y,
              button: 'right',
              clickCount: 1,
            });
          const entry = `[...document.querySelectorAll('[role=menuitem]')].find((i) => i.textContent.startsWith('New ${kind}'))`;
          await page.until(entry, `New ${kind} in the Row menu`);
          await pointAndClick(page, entry);
          const label = `New ${kind} name`;
          await page.until(`${FIELD}[0] === ${JSON.stringify(label)}`, 'its name field');
          await page.fill(`[aria-label=${JSON.stringify(label)}]`, 'Garden things');
          await clickField(page, 2);
          equal(await page.evaluate(FIELD), [label, 'Garden'], 'the field');
          equal(await page.evaluate(SHOWING), null, 'what is open');
          await page.key('Escape');
        });
      await t.check('a double-click on a row not being renamed still opens it', async () => {
        await select(page, ['Other.md']);
        const [x, y] = await page.evaluate<[number, number]>(
          `(() => { const r = document.querySelector('[data-path="Garden plan.md"]').getBoundingClientRect(); return [r.x + 60, r.y + 10]; })()`,
        );
        for (const clickCount of [1, 2])
          for (const type of ['mousePressed', 'mouseReleased'])
            await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount });
        await page.until(`${SHOWING} === 'Garden plan.md'`, 'the Note open');
      });
      await t.check('none of it changed a file', async () =>
        equal(await settled(notebook), before, 'the checksum'),
      );
    } finally {
      await app.quit();
    }
  },
};

const renameAndMove: Scenario = {
  name: 'Rename and move',
  async run(t) {
    const linking = (to: string, path: string) =>
      [
        `[[${to}]]`,
        `[[${to}#Steps]]`,
        `[[${to}|the plan]]`,
        `[[${to}#Steps|the steps]]`,
        `[the plan](${path})`,
        '',
      ].join('\n');
    const { notebook, support } = await notebookOf({
      'Projects/Plan.md': '---\nbookmark: true\n---\n# Plan\n\n## Steps\n\nstep one\n',
      'Notes/Links.md': linking('Plan', '../Projects/Plan.md'),
      'Notes/Path.md': 'by path: [[Projects/Plan]]\n',
      'Work/Other.md': 'other\n',
      // Shares the Title: once Projects moves deeper, a bare [[Plan]] would open this one instead.
      'Elsewhere/Plan.md': 'another plan\n',
    });
    const app = await launch({ notebook, support });
    const { page } = app;
    try {
      const before = await settled(notebook);
      await t.check(
        'renaming a Note rewrites every Link to it, with a heading and a label too',
        async () => {
          await rename(page, 'Projects/Plan.md', 'Roadmap');
          await eventually(() => existsSync(join(notebook, 'Projects/Roadmap.md')), 'Roadmap.md');
          equal(
            read(notebook, 'Notes/Links.md'),
            linking('Roadmap', '../Projects/Roadmap.md'),
            'Notes/Links.md',
          );
          equal(
            read(notebook, 'Notes/Path.md'),
            'by path: [[Projects/Roadmap]]\n',
            'Notes/Path.md',
          );
        },
      );
      await t.check('undo of a rename puts every file back byte for byte', async () => {
        await undo(page);
        equal(await settled(notebook), before, 'the checksum');
      });
      await t.check(
        'a Folder renamed by case only is listed once, and so it is once undone (#268)',
        async () => {
          const rows = `${ROWS('Explorer')}.filter((path) => path.toLowerCase() === 'work')`;
          await rename(page, 'Work', 'WORK');
          await sleep(1000); // time for the file events at both names to be looked at
          equal(await page.evaluate(rows), ['WORK'], 'the rows after the rename');
          await undo(page);
          await sleep(1000);
          equal(await page.evaluate(rows), ['Work'], 'the rows after the undo');
        },
      );
      await openInExplorer(page, 'Projects/Plan.md');
      await t.check('moving a Folder keeps Links, Tabs and Bookmarks following', async () => {
        await select(page, ['Projects']);
        await paletteRun(page, 'Move');
        await page.until(
          `document.activeElement?.getAttribute('aria-label') === 'Command palette'`,
          'the Folder choice',
        );
        await page.type('Work');
        await page.until(
          `document.querySelector('#palette-list [aria-selected=true]')?.textContent.trim() === 'Work'`,
          'Work chosen',
        );
        await page.key('Enter');
        await page.until(`${NOTICE}.includes('Moved')`, 'the Moved line');
        await eventually(
          () => existsSync(join(notebook, 'Work/Projects/Plan.md')),
          'the moved Note',
        );
        // Rewritten where a bare Title would now open Elsewhere/Plan.md; a path still ending in
        // Projects/Plan opens the moved Note as written, so it is left alone.
        equal(
          read(notebook, 'Notes/Links.md'),
          [
            '[[Work/Projects/Plan|Plan]]',
            '[[Work/Projects/Plan#Steps|Plan]]',
            '[[Work/Projects/Plan|the plan]]',
            '[[Work/Projects/Plan#Steps|the steps]]',
            '[the plan](../Projects/Plan.md)',
            '',
          ].join('\n'),
          'Notes/Links.md',
        );
        equal(read(notebook, 'Notes/Path.md'), 'by path: [[Projects/Plan]]\n', 'Notes/Path.md');
        await page.key('1', { meta: true });
        await page.until(`${SHOWING} === 'Work/Projects/Plan.md'`, 'the Tab on the moved Note');
        await page.key('d', { meta: true, shift: true });
        await page.until(
          `document.querySelector('.bookmarks [data-path="Work/Projects/Plan.md"]')`,
          'the Bookmark on the moved Note',
        );
        for (const [path, links] of [
          [
            'Notes/Links.md',
            [
              ['Plan', 0],
              ['Plan', 1],
              ['the plan', 0],
              ['the steps', 0],
              ['the plan', 1],
            ],
          ],
          ['Notes/Path.md', [['Projects/Plan', 0]]],
        ] as const)
          for (const [text, nth] of links) {
            await openInExplorer(page, path);
            await cursor(page);
            await followLink(page, text, nth);
            await page.until(
              `${SHOWING} === 'Work/Projects/Plan.md'`,
              `${text} in ${path} opening the moved Note`,
            );
          }
      });
      await t.check('undo of a move puts every file back byte for byte', async () => {
        await undo(page);
        equal(await settled(notebook), before, 'the checksum');
      });
    } finally {
      await app.quit();
    }
  },
};

const archiveTrashRestore: Scenario = {
  name: 'Archive, trash, restore',
  async run(t) {
    const { notebook, support } = await notebookOf({
      'Work/One.md': 'apple one\n',
      'Work/Two.md': 'apple two\n',
      'Work/Board.excalidraw': DRAWING,
      'Old/Three.md': 'pear three\n',
      'Old/Four.md': 'pear four\n',
      'Old/Sketch.excalidraw': DRAWING,
      'Keep.md': 'apple pear keep\n',
      'Free/Plum.md': 'plum free\n',
      'Locked/Plum.md': 'plum locked\n',
    });
    const app = await launch({ notebook, support });
    const { page } = app;
    const archived = ['Work/One.md', 'Work/Two.md', 'Work/Board.excalidraw'];
    const trashed = ['Old/Three.md', 'Old/Four.md', 'Old/Sketch.excalidraw'];
    const under = (folder: string, paths: string[]) => paths.map((p) => `${folder}/${p}`).sort();
    /** Search's Note hits, without the offer of Archive matches. */
    const hits = async (query: string, ok: (hits: string[]) => boolean, what: string) => {
      const found = await searchUntil(
        page,
        query,
        (h) => ok(h.filter((x) => !x.startsWith('Show '))),
        what,
      );
      await closeSearch(page);
      return found.filter((x) => !x.startsWith('Show '));
    };
    const inExplorer = async (paths: string[], shown: boolean) => {
      await explorer(page);
      await expandAll(page);
      const present = await rows(page);
      const wrong = paths.filter((p) => present.includes(p) !== shown);
      if (wrong.length)
        throw new Error(`${shown ? 'missing from' : 'still in'} the Explorer: ${wrong.join(', ')}`);
    };
    const inPlace = async (label: 'Archive' | 'Trash', paths: string[]) => {
      await place(page, label);
      const present = await rows(page, label);
      const missing = paths.filter((p) => !present.includes(p));
      if (missing.length) throw new Error(`missing from the ${label}: ${missing.join(', ')}`);
    };
    try {
      const before = await settled(notebook);
      await hits('apple', (h) => h.length === 3, 'every Note indexed');
      await t.check(
        'archiving several Notes and a Drawing takes them out of the Explorer and Search, into the Archive',
        async () => {
          await select(page, archived);
          await page.key('a', { meta: true, shift: true });
          await page.until(`${NOTICE}.includes('Archived 3')`, 'the Archived line');
          await inExplorer(archived, false);
          await hits('apple', (h) => h.length === 1, 'only Keep');
          await inPlace('Archive', under('.archive', archived));
        },
      );
      await t.check('undo of the archive puts every file back byte for byte', async () => {
        await undo(page);
        equal(await settled(notebook), before, 'the checksum');
        await inExplorer(archived, true);
      });
      await t.check(
        'unarchive puts each back in its Folder, and its undo restores the checksum',
        async () => {
          await select(page, archived);
          await page.key('a', { meta: true, shift: true });
          await page.until(`${NOTICE}.includes('Archived 3')`, 'the Archived line');
          const inArchive = await settled(notebook);
          await inPlace('Archive', under('.archive', archived));
          await select(page, under('.archive', archived), 'Archive');
          await page.key('a', { meta: true, shift: true });
          await page.until(`${NOTICE}.includes('Unarchived 3')`, 'the Unarchived line');
          equal(await settled(notebook), before, 'the checksum after unarchive');
          await inExplorer(archived, true);
          await hits('apple', (h) => h.length === 3, 'the unarchived Notes found again');
          await undo(page);
          equal(await settled(notebook), inArchive, 'the checksum after undo of unarchive');
        },
      );
      // A trashed Drawing gets a `trashed` entry in its JSON (ADR 0004): the rest of it keeps its bytes (#176).
      const sketch = 'Old/Sketch.excalidraw';
      const beforeTrash = await snapshot(notebook);
      const sketchBack = (when: Snapshot) => async () => {
        if (when[sketch] !== beforeTrash[sketch])
          throw new Error(`${sketch} is not byte for byte what it was`);
      };
      await t.check(
        'trashing several Notes and a Drawing takes them out of the Explorer and Search, into the Trash',
        async () => {
          await hits('pear', (h) => h.length === 3, 'every pear Note indexed');
          await select(page, trashed);
          await page.key('Backspace', { meta: true });
          await page.until(`${NOTICE}.includes('Trashed 3')`, 'the Trashed line');
          await inExplorer(trashed, false);
          await hits('pear', (h) => h.length === 1, 'only Keep');
          await inPlace('Trash', under('.trash', trashed));
        },
      );
      let afterUndo: Snapshot = {};
      await t.check('undo of the trash puts every file back, each Note byte for byte', async () => {
        await undo(page);
        afterUndo = await snapshot(notebook);
        sameFiles(afterUndo, beforeTrash, 'after undo', [sketch]);
        await inExplorer(trashed, true);
      });
      await t.check('undo of the trash puts the Drawing back byte for byte', sketchBack(afterUndo));
      let afterRestore: Snapshot = {};
      await t.check(
        'restore puts each back in its Folder, each Note byte for byte, and its undo puts the Trash back',
        async () => {
          await select(page, trashed);
          await page.key('Backspace', { meta: true });
          await page.until(`${NOTICE}.includes('Trashed 3')`, 'the Trashed line');
          const inTrash = await snapshot(notebook);
          await inPlace('Trash', under('.trash', trashed));
          await select(page, under('.trash', trashed), 'Trash');
          await paletteRun(page, 'Restore');
          await page.until(`${NOTICE}.includes('Restored 3')`, 'the Restored line');
          afterRestore = await snapshot(notebook);
          sameFiles(afterRestore, beforeTrash, 'after restore', [sketch]);
          await inExplorer(trashed, true);
          await hits('pear', (h) => h.length === 3, 'the restored Notes found again');
          await undo(page);
          sameFiles(await snapshot(notebook), inTrash, 'after undo of restore');
        },
      );
      await t.check('restore puts the Drawing back byte for byte', sketchBack(afterRestore));
      await t.check(
        'a trash that fails part-way puts back what it moved and says why; the Explorer and Search stay as they were',
        async () => {
          const plums = ['Free/Plum.md', 'Locked/Plum.md'];
          const then = await snapshot(notebook);
          await hits('plum', (h) => h.length === 2, 'both plum Notes indexed');
          chmodSync(join(notebook, 'Locked'), 0o555); // Free/Plum.md moves, Locked/Plum.md cannot
          try {
            await select(page, plums);
            await page.key('Backspace', { meta: true });
            await page.until(`${NOTICE}.includes('locked by another app')`, 'the reason');
          } finally {
            chmodSync(join(notebook, 'Locked'), 0o755);
          }
          sameFiles(await snapshot(notebook), then, 'after the failed trash');
          await inExplorer(plums, true);
          await hits('plum', (h) => h.length === 2, 'both plum Notes still found');
        },
      );
    } finally {
      await app.quit();
    }
  },
};

/** The Tab list's Titles, newest first. */
const TABS = `[...document.querySelectorAll('nav[aria-label="Left sidebar"] button .text-ellipsis')].map((s) => s.textContent)`;
/** The palette's rows for `query`; Esc closes it again. */
async function paletteRows(page: Page, query: string) {
  await page.key('p', { meta: true });
  await page.until(
    `document.activeElement?.getAttribute('aria-label') === 'Command palette'`,
    'the palette',
  );
  await page.type(query);
  await sleep(300);
  const found = await page.evaluate<string[]>(
    `[...document.querySelectorAll('#palette-list [role=option]')].map((o) => o.textContent)`,
  );
  await page.key('Escape');
  return found;
}
/** The promise for outside changes is about a second (spec section 16); the net allows this much. */
const OUTSIDE_MS = 2000;
/** Waits for `expression` after an outside change made at `since`, and prints how long it took. */
async function seen(page: Page, since: number, expression: string, what: string) {
  await page.until(expression, what, OUTSIDE_MS);
  console.log(`  ${what}: ${Date.now() - since} ms`);
}

const outsideChanges: Scenario = {
  name: 'Outside changes',
  async run(t) {
    const { notebook, support } = await notebookOf({
      'Hub.md': 'See [[Later]] and [[Plan]]\n',
      'Board.md': 'Draw on [[Easel.excalidraw]]\n',
      'Plan.md': 'plan text\n',
      'Spare.md': 'spare\n',
      'Work/Keep.md': 'keep\n',
    });
    const app = await launch({ notebook, support });
    const { page } = app;
    const file = (path: string) => join(notebook, path);
    const inExplorer = async (path: string, shown: boolean) => {
      await explorer(page);
      await expandAll(page);
      if ((await rows(page)).includes(path) !== shown)
        throw new Error(`${path} ${shown ? 'missing from' : 'still in'} the Explorer`);
    };
    const inPalette = async (title: string, shown: boolean, folder = '') => {
      // Its row reads the Title, then its Folder; "Create Note '…'" and "Search Notes for '…'" always show.
      const found = (await paletteRows(page, title)).includes(title + folder);
      if (found !== shown)
        throw new Error(`${title} ${shown ? 'missing from' : 'still in'} the palette`);
    };
    try {
      await openByPalette(page, 'Hub', 'Hub.md');
      await page.until(`${linkState('Later')} === 'broken'`, 'Later broken');
      await t.check(
        'a Note written outside shows in the Explorer, palette and Search, and its Link resolves',
        async () => {
          const since = Date.now();
          writeFileSync(file('Later.md'), 'kiwi later\n');
          await seen(
            page,
            since,
            `${ROWS('Explorer')}.includes('Later.md')`,
            'a written Note in the Explorer',
          );
          await seen(page, since, `${linkState('Later')} === 'link'`, 'its Link resolved');
          await inPalette('Later', true);
          equal(
            await searchUntil(page, 'kiwi', (h) => h.length > 0, 'a hit'),
            ['Later'],
            'hits for kiwi',
          );
          await closeSearch(page);
        },
      );
      await t.check(
        'a Drawing written outside is linked at once: renaming it rewrites the Link, and Search leaves it out',
        async () => {
          const since = Date.now();
          writeFileSync(file('Easel.excalidraw'), DRAWING.replace('neuron-net', 'zebra'));
          await seen(
            page,
            since,
            `${ROWS('Explorer')}.includes('Easel.excalidraw')`,
            'a written Drawing in the Explorer',
          );
          await rename(page, 'Easel.excalidraw', 'Canvas');
          await eventually(() => existsSync(file('Canvas.excalidraw')), 'Canvas.excalidraw');
          await eventually(
            () => read(notebook, 'Board.md') === 'Draw on [[Canvas.excalidraw]]\n',
            'the Link in Board.md rewritten',
          );
          await sleep(1000); // time for a renamed Drawing to reach Search, were it going to
          equal(await search(page, 'zebra'), [], 'hits for zebra');
          await closeSearch(page);
        },
      );
      await openByPalette(page, 'Plan', 'Plan.md');
      await t.check(
        'a Note changed outside reloads in its Tab and Search finds its new text',
        async () => {
          const since = Date.now();
          writeFileSync(file('Plan.md'), 'plan mango\n');
          await seen(page, since, `${TEXT} === 'plan mango\\n'`, 'a changed Note in its Tab');
          equal(
            await searchUntil(page, 'mango', (h) => h.length > 0, 'a hit'),
            ['Plan'],
            'hits for mango',
          );
          await closeSearch(page);
        },
      );
      await t.check(
        'a Note renamed outside moves in the Explorer, palette, Search and its Tab; its Link breaks',
        async () => {
          await page.until(`${SHOWING} === 'Plan.md'`, 'Plan showing');
          const since = Date.now();
          renameSync(file('Plan.md'), file('Roadmap.md'));
          await seen(
            page,
            since,
            `${SHOWING} === 'Roadmap.md'`,
            'the Tab following an outside rename',
          );
          await seen(
            page,
            since,
            `${ROWS('Explorer')}.includes('Roadmap.md') && !${ROWS('Explorer')}.includes('Plan.md')`,
            'a renamed Note in the Explorer',
          );
          equal(await page.evaluate(TABS), ['Roadmap', 'Hub'], 'the Tabs');
          await inPalette('Roadmap', true);
          equal(
            await searchUntil(page, 'mango', (h) => h.includes('Roadmap'), 'Roadmap'),
            ['Roadmap'],
            'hits for mango',
          );
          await closeSearch(page);
          await openByPalette(page, 'Hub', 'Hub.md');
          await page.until(`${linkState('Plan')} === 'broken'`, 'the Link to Plan broken');
          await openByPalette(page, 'Roadmap', 'Roadmap.md');
        },
      );
      await t.check('a Note moved outside moves in the Explorer, Search and its Tab', async () => {
        const since = Date.now();
        renameSync(file('Roadmap.md'), file('Work/Roadmap.md'));
        await seen(
          page,
          since,
          `${SHOWING} === 'Work/Roadmap.md'`,
          'the Tab following an outside move',
        );
        await inExplorer('Work/Roadmap.md', true);
        await inExplorer('Roadmap.md', false);
        equal(
          await searchUntil(page, 'mango', (h) => h.includes('Work/Roadmap'), 'Work/Roadmap'),
          ['Work/Roadmap'],
          'hits for mango',
        );
        await closeSearch(page);
      });
      await t.check(
        'a Note removed outside leaves the Explorer, palette, Search and the Tabs',
        async () => {
          await openByPalette(page, 'Roadmap', 'Work/Roadmap.md');
          const since = Date.now();
          rmSync(file('Work/Roadmap.md'));
          await seen(
            page,
            since,
            `!${TABS}.includes('Roadmap')`,
            'the Tab closing on an outside delete',
          );
          await inExplorer('Work/Roadmap.md', false);
          await inPalette('Roadmap', false);
          await searchUntil(page, 'mango', (h) => h.length === 0, 'no hits');
          await closeSearch(page);
        },
      );
      await t.check(
        'an outside change to the Open note with unsaved typing keeps both versions',
        async () => {
          await openByPalette(page, 'Spare', 'Spare.md');
          await cursor(page);
          await page.type('typed');
          const since = Date.now();
          writeFileSync(file('Spare.md'), 'spare disk\n');
          await seen(page, since, `${TEXT} === 'spare disk\\n'`, 'the disk version in the Editor');
          await eventually(
            () => filesIn(notebook).some((p) => p.startsWith('Spare (conflicted copy ')),
            'the Conflicted copy',
          );
          const copy = filesIn(notebook).find((p) => p.startsWith('Spare (conflicted copy '))!;
          equal(read(notebook, copy), 'spare\ntyped', copy);
          await sleep(1500); // past autosave: the typing must not come back over the disk version
          equal(read(notebook, 'Spare.md'), 'spare disk\n', 'Spare.md');
        },
      );
      await t.check(
        'Folders added, renamed or removed outside, empty or not, follow in the Explorer',
        async () => {
          let since = Date.now();
          mkdirSync(file('Fresh'));
          mkdirSync(file('Deep/Inner'), { recursive: true });
          writeFileSync(file('Deep/Inner/Buried.md'), 'buried\n');
          await seen(
            page,
            since,
            `${ROWS('Explorer')}.includes('Fresh')`,
            'an empty Folder made outside in the Explorer',
          );
          await inExplorer('Deep/Inner/Buried.md', true);
          await inPalette('Buried', true, 'Deep/Inner');

          since = Date.now();
          renameSync(file('Work'), file('Done'));
          await seen(
            page,
            since,
            `${ROWS('Explorer')}.includes('Done') && !${ROWS('Explorer')}.includes('Work')`,
            'a Folder renamed outside in the Explorer',
          );
          await inExplorer('Done/Keep.md', true);
          await inExplorer('Work/Keep.md', false);

          since = Date.now();
          rmSync(file('Deep'), { recursive: true });
          rmSync(file('Fresh'), { recursive: true });
          await seen(
            page,
            since,
            `!${ROWS('Explorer')}.includes('Deep') && !${ROWS('Explorer')}.includes('Fresh')`,
            'Folders removed outside leave the Explorer',
          );
          await inPalette('Buried', false, 'Deep/Inner');
        },
      );
      await t.check(
        'after load, no outside change sends the window the whole listing',
        async () => {
          // `updated` names some of `changed`, when the change detector reported them: paths, never a listing.
          const keys = (await page.evaluate(
            `window.net.outside.map((m) => m.keys.filter((key) => key !== 'updated').join(' '))`,
          )) as string[];
          if (!keys.length) throw new Error('no outside change heard');
          equal(
            [...new Set(keys)],
            ['listing changed removed moved'],
            'what each outside change held',
          );
        },
      );
    } finally {
      await app.quit();
    }
  },
};

const TEXT_SIZE = `document.querySelector('[style*="--text-size"]').style.getPropertyValue('--text-size')`;
const SCHEME = `document.documentElement.style.colorScheme`;
const CANVAS = `document.documentElement.style.getPropertyValue('--canvas')`;
/** A built-in Theme's whole file, read from disk: Node cannot import it as the app does. */
const builtInFile = (name: string) =>
  JSON.parse(readFileSync(new URL(`../src/shared/themes/${name}.json`, import.meta.url), 'utf8'));
/** Its own colours. */
const builtInColours = (name: string): Record<string, string> => {
  const { light, dark } = builtInFile(name);
  return light ?? dark;
};
/** Its vibrant colours. */
const vibrantColours = (name: string): Record<string, string> => {
  const { light, dark } = builtInFile(name).vibrant;
  return light ?? dark;
};
/** The colour a Theme role paints, as the browser writes it. */
const painted = (page: Page, role: string) =>
  page.evaluate<string>(
    `(() => { const e = document.body.appendChild(document.createElement('i')); e.style.color = 'var(--${role})'; const c = getComputedStyle(e).color; e.remove(); return c; })()`,
  );
/** The window shows a Theme whose canvas is `colour`. */
const CANVAS_SHOWN = (colour: string) => `${CANVAS} === '${colour}'`;
const CARBON_SHOWN = CANVAS_SHOWN(builtInColours('carbon').canvas!);
const PAPER_SHOWN = CANVAS_SHOWN(builtInColours('paper').canvas!);
const SIDEBAR_SHOWN = `!document.querySelector('nav[aria-label="Left sidebar"]').classList.contains('opacity-0')`;
const ZOOMED = (ratio: number) => `Math.abs(devicePixelRatio - ${ratio}) < 0.01`;
/** Runs a palette Command that asks for a choice, and picks `label`. */
async function choose(page: Page, command: string, label: string) {
  await paletteRun(page, command);
  await page.until(
    `[...document.querySelectorAll('#palette-list [role=option]')].some((o) => o.textContent === ${JSON.stringify(label)})`,
    `${label} offered`,
  );
  await page.type(label);
  await page.until(
    `document.querySelector('#palette-list [aria-selected=true]')?.textContent === ${JSON.stringify(label)}`,
    `${label} chosen`,
  );
  await page.key('Enter');
}

const settingsScenario: Scenario = {
  name: 'Settings',
  async run(t) {
    const { notebook, support } = await notebookOf({
      'Note.md': 'apple note\n',
      'Attic/Old.md': 'apple attic\n',
      '.archive/Kept.md': 'kept\n',
    });
    const settingsFile = join(notebook, '.neuron/settings.json');
    const saved = () =>
      existsSync(settingsFile) ? JSON.parse(readFileSync(settingsFile, 'utf8')) : {};
    let app = await launch({ notebook, support });
    let page = app.page;
    try {
      const ratio = await page.evaluate<number>('devicePixelRatio');
      /** The middle of a Launchbar icon, at 100% Zoom, where the page's points are the window's. */
      const at = (name: string) =>
        page.evaluate<{ x: number; y: number }>(
          `(() => { const b = document.querySelector('[data-icon][aria-label=${JSON.stringify(name)}]').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`,
        );
      // Before the checks below change the Zoom.
      await t.check('dragging a View icon reorders the Launchbar and is saved', async () => {
        await page.until(
          `${LAUNCHBAR} === 'Explorer,Bookmarks,Search,New Note,New Drawing,New Todo'`,
          'the default Launchbar order',
        );
        const search = await at('Search');
        const explorerIcon = await at('Explorer');
        await drag(page, search.x, search.y, explorerIcon.x - 10, search.y);
        await page.until(
          `${LAUNCHBAR} === 'Search,Explorer,Bookmarks,New Note,New Drawing,New Todo'`,
          'Search moved first',
        );
        await eventually(
          () => saved().viewIcons?.join() === 'Search,Explorer,Bookmarks',
          'viewIcons in the settings file',
        );
        // The release that ends a drag is no click: Search stays closed, and focus stays in the Pane.
        equal(await page.evaluate<boolean>(SEARCH_LIT), false, 'Search opened by the drop');
        equal(await page.evaluate<boolean>(ICON_FOCUSED), false, 'a Launchbar icon focused');
        // A plain click still runs the icon, and leaves focus where it was too.
        const bookmarks = await at('Bookmarks');
        await drag(page, bookmarks.x, bookmarks.y, bookmarks.x, bookmarks.y);
        await page.until(
          `document.querySelector('[data-icon][aria-label=Bookmarks]').getAttribute('aria-pressed') === 'true'`,
          'Bookmarks shown by a click',
        );
        equal(await page.evaluate<boolean>(ICON_FOCUSED), false, 'a Launchbar icon focused');
        await explorer(page);
      });
      await t.check(
        'Escape during a drag puts the Launchbar order back and saves nothing',
        async () => {
          const before = readFileSync(settingsFile, 'utf8');
          const search = await at('Search');
          const explorerIcon = await at('Explorer');
          await press(page, search.x, search.y, explorerIcon.x + 10, search.y);
          await page.until(
            `${LAUNCHBAR} === 'Explorer,Search,Bookmarks,New Note,New Drawing,New Todo'`,
            'Search moving while dragged',
          );
          await page.key('Escape');
          await page.until(
            `${LAUNCHBAR} === 'Search,Explorer,Bookmarks,New Note,New Drawing,New Todo'`,
            'the order from before the drag',
          );
          // Let go over Search itself: the release still belongs to the drag, and opens nothing.
          await mouse(page, 'mouseMoved', search.x, search.y, 1);
          await mouse(page, 'mouseReleased', search.x, search.y, 0);
          await sleep(500);
          equal(readFileSync(settingsFile, 'utf8'), before, 'the settings file');
          equal(
            await page.evaluate<string>(LAUNCHBAR),
            'Search,Explorer,Bookmarks,New Note,New Drawing,New Todo',
            'the order after the release',
          );
          equal(await page.evaluate<boolean>(SEARCH_LIT), false, 'Search opened by the release');
          equal(await page.evaluate<boolean>(ICON_FOCUSED), false, 'a Launchbar icon focused');
        },
      );
      await t.check('a place chosen in Settings reorders the Launchbar and is saved', async () => {
        await page.key(',', { meta: true });
        await page.until(`!!${PLACE_SELECT('Search')}`, 'the Launchbar section in Settings');
        await page.evaluate(CHOOSE(PLACE_SELECT('Search'), '2'));
        await page.until(
          `${LAUNCHBAR} === 'Explorer,Bookmarks,Search,New Note,New Drawing,New Todo'`,
          'Search moved last',
        );
        await eventually(
          () => saved().viewIcons?.join() === 'Explorer,Bookmarks,Search',
          'viewIcons in the settings file',
        );
        await explorer(page);
      });
      await t.check(
        'a change from sync during a drag neither ends it nor moves the drop',
        async () => {
          const [second, third] = await Promise.all(['Bookmarks', 'Search'].map(at));
          await press(page, third.x, third.y, second.x - 10, third.y);
          await page.until(
            `${LAUNCHBAR} === 'Explorer,Search,Bookmarks,New Note,New Drawing,New Todo'`,
            'Search moving while dragged',
          );
          // Another device puts Search first while the drag is held.
          writeFileSync(
            settingsFile,
            JSON.stringify({ ...saved(), viewIcons: ['Search', 'Explorer', 'Bookmarks'] }, null, 2),
          );
          await sleep(800);
          // The icon under the pointer still shows where the pointer is, and the drag still moves.
          await mouse(page, 'mouseMoved', second.x - 12, third.y, 1);
          await page.until(
            `${LAUNCHBAR} === 'Explorer,Search,Bookmarks,New Note,New Drawing,New Todo'`,
            'Search kept under the pointer',
          );
          await mouse(page, 'mouseMoved', third.x + 10, third.y, 1);
          await page.until(
            `${LAUNCHBAR} === 'Explorer,Bookmarks,Search,New Note,New Drawing,New Todo'`,
            'Search following the pointer after the change',
          );
          await mouse(page, 'mouseReleased', third.x + 10, third.y, 0);
          await eventually(
            () => saved().viewIcons?.join() === 'Explorer,Bookmarks,Search',
            'the drop in the settings file',
          );
          equal(await page.evaluate<boolean>(SEARCH_LIT), false, 'Search opened by the drop');
        },
      );
      await t.check('every dropdown opens a list as wide as its field', async () => {
        await page.key(',', { meta: true });
        await page.until(`!!document.querySelector('[data-fields]')`, 'Settings');
        const width = (element: string) =>
          page.evaluate<number>(`${element}.getBoundingClientRect().width`);
        const fields = `[...document.querySelectorAll('[data-fields] :is([data-slot=select-trigger], [data-slot=popover-trigger])')]`;
        const count = await page.evaluate<number>(`${fields}.length`);
        // The Theme, three fonts, and a place for each of six icons.
        equal(count, 10, 'dropdowns in Settings');
        for (let i = 0; i < count; i++) {
          const field = `${fields}[${i}]`;
          const list = `document.querySelector('[data-slot=select-content], [data-slot=popover-content]')`;
          await page.evaluate(`${field}.focus()`);
          await page.press('Enter', 13);
          await page.until(`!!${list}`, `list ${i}`);
          equal([await width(field), await width(list)], [240, 240], `widths of dropdown ${i}`);
          await page.press('Escape', 27);
          await page.until(
            `!${list} && document.activeElement === ${field}`,
            `list ${i} closed, its field focused`,
          );
          equal(await page.evaluate(`!!${field}`), true, 'Settings still open after Esc');
        }
      });
      await t.check('a dropdown is shut to the mouse while Settings are locked', async () => {
        const list = `document.querySelector('[data-slot=select-content]')`;
        const field = `document.querySelector('[data-theme-choice]')`;
        await page.evaluate(`document.querySelector('h1').scrollIntoView()`);
        const kept = readFileSync(settingsFile, 'utf8');
        writeFileSync(settingsFile, '{');
        await page.until(`${field}.matches(':disabled')`, 'Settings locked');
        await pointAndClick(page, field);
        await sleep(200);
        equal(await page.evaluate(`!!${list}`), false, 'a list open while locked');
        writeFileSync(settingsFile, kept);
        await page.until(`!${field}.matches(':disabled')`, 'Settings unlocked');
        // Its label goes to it and opens nothing; then a press opens it.
        await pointAndClick(page, `document.querySelector('label[for="' + ${field}.id + '"]')`);
        await page.until(`document.activeElement === ${field}`, 'the field focused by its label');
        equal(await page.evaluate(`!!${list}`), false, 'a list open by the label');
        await pointAndClick(page, field);
        await page.until(`!!${list}`, 'the list');
        await page.press('Escape', 27);
        await page.until(`!${list} && document.activeElement === ${field}`, 'the list closed');
      });
      await t.check('the font search is clear of its icon, over rows of one height', async () => {
        await page.evaluate(`document.querySelector('[data-slot=popover-trigger]').click()`);
        await page.until(`!!document.querySelector('[data-slot=command-item]')`, 'the fonts');
        const gap = await page.evaluate<number>(`(() => {
          const field = document.querySelector('[data-slot=command-input]');
          const icon = field.parentElement.querySelector('svg').getBoundingClientRect();
          return field.getBoundingClientRect().left + parseFloat(getComputedStyle(field).paddingLeft) - icon.right;
        })()`);
        equal(gap, 8, 'px from the icon to the text');
        const heights = await page.evaluate<number[]>(
          `[...new Set([...document.querySelectorAll('[data-slot=command-item]')].map((r) => r.getBoundingClientRect().height))]`,
        );
        equal(heights, [31], 'the heights of the rows');
        await page.press('Escape', 27);
        await page.evaluate(
          `window.neuron.saveSettings({ interfaceFont: 'Menlo' }).then(() => undefined)`,
        );
        const field = `document.querySelector('[data-slot=popover-trigger]')`;
        await page.until(
          `${field}.textContent === 'Menlo' && !document.querySelector('[data-slot=popover-content]')`,
          'Menlo in its field',
        );
        await page.evaluate(`${field}.click()`);
        await page.until(
          `(() => { const row = document.querySelector('[data-slot=command-item][aria-selected=true]'); const at = row.getBoundingClientRect(); const list = row.closest('[data-slot=command-list]').getBoundingClientRect(); return row.textContent === 'Menlo' && at.top >= list.top && at.bottom <= list.bottom; })()`,
          'the list opened on the font in force',
        );
        await page.press('Escape', 27);
        await page.evaluate(
          `window.neuron.saveSettings({ interfaceFont: '' }).then(() => undefined)`,
        );
        await explorer(page);
      });
      await t.check('two places chosen straight after each other keep both', async () => {
        await page.key(',', { meta: true });
        await page.until(`!!${PLACE_SELECT('Search')}`, 'the Launchbar section in Settings');
        // Straight after each other, sooner than a hand could; each asks from the latest order, saved or not.
        const choose = (name: string, place: number) =>
          `await ${CHOOSE(PLACE_SELECT(name), String(place))};`;
        const both = (first: string, second: string) => `(async () => { ${first} ${second} })()`;
        await page.evaluate(both(choose('Search', 0), choose('Explorer', 2)));
        await page.until(
          `${LAUNCHBAR} === 'Search,Bookmarks,Explorer,New Note,New Drawing,New Todo'`,
          'both places in the Launchbar',
        );
        await eventually(
          () => saved().viewIcons?.join() === 'Search,Bookmarks,Explorer',
          'both places in the settings file',
        );
        await page.evaluate(both(choose('Search', 2), choose('Explorer', 0)));
        await eventually(
          () => saved().viewIcons?.join() === 'Explorer,Bookmarks,Search',
          'the order put back',
        );
        await explorer(page);
      });
      await t.check('Zoom in (Command+=) applies and is saved', async () => {
        await page.key('=', { meta: true });
        await page.until(ZOOMED(ratio * 1.1), 'the page zoomed to 110%');
        await eventually(() => saved().zoom === 110, 'zoom 110 in the settings file');
      });
      await t.check('two zoom presses before the first save answers step twice', async () => {
        await page.key('=', { meta: true });
        await page.key('=', { meta: true });
        await page.until(ZOOMED(ratio * 1.3), 'the page zoomed to 130%');
        await eventually(() => saved().zoom === 130, 'zoom 130 in the settings file');
        await page.key('-', { meta: true });
        await page.key('-', { meta: true });
        await page.until(ZOOMED(ratio * 1.1), 'the page back at 110%');
        await eventually(() => saved().zoom === 110, 'zoom 110 in the settings file');
      });
      await t.check('Font size from Settings applies and is saved', async () => {
        await page.key(',', { meta: true });
        await page.evaluate(
          `document.querySelector('[role=slider][aria-labelledby=font-size-label]').focus()`,
        );
        await page.press('ArrowRight', 39);
        await page.until(`${TEXT_SIZE} === '16px'`, 'the Font size 16px');
        await eventually(() => saved().textSize === 16, 'textSize 16 in the settings file');
        await explorer(page);
      });
      await t.check('a new Notebook shows Carbon, the dark default Theme', async () => {
        await page.until(`${SCHEME} === 'dark' && ${CARBON_SHOWN}`, 'Carbon on screen');
      });
      await t.check('a Theme from the palette applies and is saved', async () => {
        await choose(page, 'Switch theme', 'Paper');
        await page.until(`${SCHEME} === 'light' && ${PAPER_SHOWN}`, 'Paper on screen');
        await eventually(() => saved().theme === 'paper', 'theme paper in the settings file');
      });
      await t.check('showing the Left sidebar from the palette applies and is saved', async () => {
        await paletteRun(page, 'Show / hide Left sidebar');
        await page.until(SIDEBAR_SHOWN, 'the Left sidebar shown');
        await eventually(() => saved().pinTabs === true, 'pinTabs in the settings file');
      });
      await t.check(
        'Zoom, Font size, Theme and the shown Left sidebar persist after a relaunch',
        async () => {
          await app.quit();
          app = await launch({ notebook, support });
          page = app.page;
          await page.until(ZOOMED(ratio * 1.1), 'the page at 110%');
          await page.until(`${TEXT_SIZE} === '16px'`, 'the Font size 16px');
          await page.until(`${SCHEME} === 'light' && ${PAPER_SHOWN}`, 'Paper on screen');
          await page.until(SIDEBAR_SHOWN, 'the Left sidebar shown');
        },
      );
      await t.check('a Settings field typed in just before quitting is saved', async () => {
        await page.key(',', { meta: true });
        const width = `[...document.querySelectorAll('label')].find((l) => l.textContent === 'Editor width (px)')?.querySelector('input')`;
        await page.until(width, 'the field');
        await page.evaluate(`${width}.focus(), ${width}.select()`);
        await page.type('700');
        await app.quit();
        app = await launch({ notebook, support });
        page = app.page;
        equal(saved().editorWidth, 700, 'editorWidth in the settings file');
        await page.until(ZOOMED(ratio * 1.1), 'the page at 110%');
      });
      const labelled = (label: string) =>
        `[...document.querySelectorAll('label')].find((l) => l.querySelector('span')?.textContent === '${label}')?.querySelector('input')`;
      const width = labelled('Editor width (px)');
      const typeWidth = async (value: string) => {
        if (!(await page.evaluate<boolean>(`!!${width}`))) await page.key(',', { meta: true });
        await page.until(`!!${width}`, 'the field');
        await page.evaluate(`${width}.focus(), ${width}.select()`);
        await page.type(value);
      };
      const refusedWidth = `document.getElementById('editorWidth-problem').textContent`;
      await t.check('leaving Settings by a Shortcut saves the value typed', async () => {
        await typeWidth('710');
        await explorer(page);
        await eventually(() => saved().editorWidth === 710, 'editorWidth in the settings file');
        await page.key(',', { meta: true });
        await page.until(`${width}?.value === '710'`, 'the field as saved');
      });
      await t.check(
        'a change by another app leaves the value being typed, and shows in the other fields',
        async () => {
          await typeWidth('72');
          writeFileSync(
            settingsFile,
            JSON.stringify({ ...saved(), editorWidth: 800, avatar: 'Z' }, null, 2),
          );
          await page.until(`${labelled('Avatar')}.value === 'Z'`, 'the change on screen');
          equal(
            await page.evaluate(`[${width}.value, document.activeElement === ${width}]`),
            ['72', true],
            'the value typed and its focus',
          );
          await page.type('0');
          await page.key('Enter');
          await eventually(() => saved().editorWidth === 720, 'the value typed in the file');
          equal(saved().avatar, 'Z', 'the other app’s value');
        },
      );
      await t.check(
        'Esc after such a change saves nothing, even the value typed over',
        async () => {
          await typeWidth('72');
          writeFileSync(
            settingsFile,
            JSON.stringify({ ...saved(), editorWidth: 800, avatar: 'Y' }),
          );
          await page.until(`${labelled('Avatar')}.value === 'Y'`, 'the change on screen');
          await page.type('0');
          const before = readFileSync(settingsFile, 'utf8');
          await page.key('Escape');
          await page.until(`!${width}`, 'Settings closed');
          await sleep(400); // long enough for a save, had one been made
          equal(readFileSync(settingsFile, 'utf8'), before, 'the settings file');
          await page.key(',', { meta: true });
          await page.until(`${width}?.value === '800'`, 'the field as the file has it');
        },
      );
      await t.check(
        'a refused value stays to be corrected, and the message then goes',
        async () => {
          await typeWidth('9');
          await page.key('Enter');
          await page.until(`${refusedWidth} === '320 to 2000'`, 'what the Setting takes');
          equal(await page.evaluate(`${width}.value`), '9', 'the refused value');
          await typeWidth('800');
          await page.key('Enter');
          await page.until(`${refusedWidth} === ''`, 'the message gone');
          await explorer(page);
        },
      );
      await t.check('a hand edit of the settings file applies on save', async () => {
        const since = Date.now();
        writeFileSync(settingsFile, JSON.stringify({ ...saved(), textSize: 21 }, null, 2));
        await seen(page, since, `${TEXT_SIZE} === '21px'`, 'a hand-edited Font size');
      });
      await t.check(
        'a settings file from before the built-in Themes shows Carbon, or Paper where it said light',
        async () => {
          const { theme: _, ...rest } = saved();
          let since = Date.now();
          writeFileSync(settingsFile, JSON.stringify({ ...rest, theme: 'default' }, null, 2));
          await seen(page, since, CARBON_SHOWN, 'Carbon for the Theme once named default');
          since = Date.now();
          writeFileSync(settingsFile, JSON.stringify({ ...rest, appearance: 'light' }, null, 2));
          await seen(page, since, PAPER_SHOWN, 'Paper for an old light Notebook');
          if (saved().theme !== undefined) throw new Error('reading rewrote the settings file');
        },
      );
      await t.check(
        'Settings names each thing wrong in a Theme file, and the rest of the Theme shows',
        async () => {
          const before = readFileSync(settingsFile, 'utf8');
          const themeFile = join(notebook, '.neuron/themes/Harbour.json');
          const write = (theme: object) => writeFileSync(themeFile, JSON.stringify(theme));
          mkdirSync(dirname(themeFile), { recursive: true });
          const dark = { canvas: '#0c0c0c', accent: '#2a2a2a', textmuted: '#a0a0a0', text: 'red' };
          write({ name: 'Harbour', version: 1, dark });
          writeFileSync(settingsFile, JSON.stringify({ ...saved(), theme: 'Harbour' }, null, 2));
          await page.until(CANVAS_SHOWN('#0c0c0c'), 'the canvas of the Theme file');
          await page.key(',', { meta: true });
          const lines = `[...document.querySelectorAll('fieldset li')].map((li) => li.textContent).join('\\n')`;
          const said = [
            '“textmuted” isn’t a Theme colour, so it is ignored. Did you mean Secondary text?',
            'Text: “red” isn’t a hex colour such as #1c1c1a, so it is ignored.',
            'Links and accents: 1.1 to 1 on Selection. It needs 4.5 to 1.',
          ];
          await page.until(`${lines} === ${JSON.stringify(said.join('\n'))}`, 'three faults named');
          write({ name: 'Harbour', version: 2, dark: { canvas: '#0d0d0d' } });
          await page.until(CANVAS_SHOWN('#0d0d0d'), 'the canvas of a newer Theme file');
          await page.until(
            `document.querySelector('fieldset').textContent.includes('Harbour.json is from a newer Neuron') && ${lines} === ''`,
            'Settings saying the file is from a newer Neuron, and no fault',
          );
          writeFileSync(settingsFile, before);
          await page.until(PAPER_SHOWN, 'Paper again');
          await explorer(page);
        },
      );
      await t.check(
        'a Setting that does not change the listing reads no Note and sends no listing',
        async () => {
          await sleep(1000); // the hand edit's echoes, and anything launch set off
          const work = () => page.evaluate<Work>('window.neuron.benchWork()');
          const before = await work();
          // The window takes a zoom once the save answers, so each press waits for the page.
          await page.key('-', { meta: true });
          await page.until(ZOOMED(ratio), 'the page at 100%');
          await eventually(() => saved().zoom === 100, 'zoom 100 in the settings file');
          await page.key('=', { meta: true });
          await page.until(ZOOMED(ratio * 1.1), 'the page at 110%');
          await eventually(() => saved().zoom === 110, 'zoom 110 in the settings file');
          const since = Date.now();
          writeFileSync(settingsFile, JSON.stringify({ ...saved(), textSize: 20 }, null, 2));
          await seen(page, since, `${TEXT_SIZE} === '20px'`, 'a hand-edited Font size');
          await sleep(1000); // whatever the changes set off in main and the window
          const after = await work();
          equal(
            [after.reads, after.walks, after.listings],
            [before.reads, before.walks, before.listings],
            'Notes read, walks and listings sent',
          );
        },
      );
      await t.check(
        'renaming a Special folder takes it out of the Explorer and Search, into its View',
        async () => {
          await explorer(page);
          await page.until(`${ROWS('Explorer')}.includes('Attic')`, 'Attic in the Explorer');
          await searchUntil(page, 'apple', (h) => h.includes('Attic/Old'), 'Attic/Old');
          await closeSearch(page);
          const since = Date.now();
          writeFileSync(
            settingsFile,
            JSON.stringify({ ...saved(), archiveFolder: 'Attic' }, null, 2),
          );
          await seen(
            page,
            since,
            `!${ROWS('Explorer')}.includes('Attic')`,
            'a Special folder leaving the Explorer',
          );
          await searchUntil(
            page,
            'apple',
            (h) =>
              equalTo(
                h.filter((x) => !x.startsWith('Show ')),
                ['Note'],
              ),
            'only Note',
          );
          await closeSearch(page);
          await place(page, 'Archive');
          await page.until(
            `${ROWS('Archive')}.includes('Attic/Old.md')`,
            'Attic/Old.md in the Archive',
          );
        },
      );
      await t.check(
        "renaming a Special folder in Settings brings the old one's Notes back to the Explorer and Search",
        async () => {
          await page.key(',', { meta: true });
          const field = `[...document.querySelectorAll('label')].find((l) => l.querySelector('span')?.textContent === 'Archive')?.querySelector('input')`;
          await page.until(`${field}?.value === 'Attic'`, 'the Archive field showing Attic');
          await page.evaluate(`(${field}).focus(), (${field}).select()`);
          await page.type('.archive');
          await page.key('Enter');
          await eventually(
            () => saved().archiveFolder === '.archive',
            'archiveFolder .archive in the settings file',
          );
          await page.key('Escape');
          await explorer(page);
          await page.until(`${ROWS('Explorer')}.includes('Attic')`, 'Attic back in the Explorer');
          await searchUntil(
            page,
            'apple',
            (h) => h.includes('Attic/Old') && h.includes('Note'),
            'Attic/Old and Note',
          );
          await closeSearch(page);
          await place(page, 'Archive');
          await page.until(
            `${ROWS('Archive')}.includes('.archive/Kept.md') && !${ROWS('Archive')}.includes('Attic/Old.md')`,
            'the Archive back to .archive, without Attic/Old.md',
          );
        },
      );
    } finally {
      await app.quit();
    }
  },
};

/** Chooses a Theme on the Themes screen, as its select does. */
const pickTheme = (page: Page, theme: string) =>
  page.evaluate(CHOOSE(`document.querySelector('[data-theme-choice]')`, theme));
const themesScenario: Scenario = {
  name: 'Themes',
  async run(t) {
    // `dark` is no list, so the Theme stays in `light` and the screen says so.
    const harbour = {
      note: 'by hand',
      name: 'Harbour',
      light: { textFaint: '#c0c0c0', canvas: '#f4ecd8', later: 1, error: '#3a3a36' },
      dark: 'x',
      version: 1,
    };
    const { notebook, support } = await notebookOf({
      'Note.md': 'note\n',
      '.neuron/themes/Harbour.json': JSON.stringify(harbour),
      '.neuron/themes/Newer.json': '{"version":2,"dark":{"canvas":"#0d0d0d"}}',
      '.neuron/themes/Broken.json': '{ not json',
      '.neuron/themes/Both.json':
        '{"version":1,"light":{"canvas":"#f0f0ff"},"dark":{"canvas":"#00000f"}}',
      '.neuron/settings.json': '{"version":1,"theme":"Harbour"}',
    });
    const folder = join(notebook, '.neuron/themes');
    const text = () => readFileSync(join(folder, 'Harbour.json'), 'utf8');
    const file = () => JSON.parse(text()) as typeof harbour & { light: Record<string, string> };
    const swatch = (role: string) => `document.querySelector('[aria-labelledby=${role}-label]')`;
    const field = (role: string) => `${swatch(role)}.nextElementSibling`;
    const problem = (role: string) => `document.getElementById('${role}-problem')?.textContent`;
    const title = `document.querySelector('h1')?.textContent`;
    /** What the colour picker does at each step of a drag: the value set, then an input event. `colour` is JavaScript. */
    const drag = (role: string, colour: string) =>
      `(() => { const i = ${swatch(role)}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${colour}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`;
    let app = await launch({ notebook, support });
    let { page } = app;
    const type = async (role: string, value: string) => {
      await page.evaluate(`(${field(role)}).focus(), (${field(role)}).select()`);
      if (value) await page.type(value);
      else await page.press('Backspace', 8);
    };
    const pick = (theme: string) => pickTheme(page, theme);
    try {
      await t.check('Themes in the palette opens the screen, and Esc closes it', async () => {
        await page.until(CANVAS_SHOWN('#f4ecd8'), 'the Theme file on screen');
        await paletteRun(page, 'Themes');
        await page.until(`${title} === 'Themes' && !!${swatch('codeComment')}`, 'the screen');
        equal(
          await page.evaluate(`document.querySelectorAll('[data-slot=colour-input]').length`),
          33, // the 21 roles, then the 12 that can be vibrant
          'rows',
        );
        await page.key('Escape');
        await page.until(`!${swatch('canvas')}`, 'the screen closed');
        equal(text(), JSON.stringify(harbour), 'the file after only looking');
        await paletteRun(page, 'Themes');
        await page.until(`!!${swatch('canvas')}`, 'the screen again');
      });
      await t.check(
        'a faint colour is named under its row, a bad list above the rows',
        async () => {
          await page.until(
            `${problem('textFaint')}.startsWith('Faint text: 1.') && ${problem('textFaint')}.endsWith('It needs 4.5 to 1.')`,
            'the faint colour named',
          );
          await page.until(
            `[...document.querySelectorAll('li')].some((li) => li.textContent === 'dark is "x", not a list of colours in { }, so it is ignored.')`,
            'the list that is not one named',
          );
        },
      );
      await t.check('the rows and their messages use plain names, never a code name', async () => {
        const said = await page.evaluate<string[]>(
          `[...document.querySelector('h1').parentElement.querySelectorAll('h2, p, li, output, [id$="-label"]')].map((e) => e.textContent)`,
        );
        for (const name of ['Window background', 'Faint text', 'Comments in code'])
          if (!said.some((s) => s.startsWith(name))) throw new Error(`no row for ${name}`);
        equal(
          said.filter((s) => /[a-z][A-Z]/.test(s)),
          [],
          'code names on screen',
        );
      });
      await t.check(
        'a colour shows while it is dragged and is saved once it rests, the rest kept',
        async () => {
          // Each save puts a new file in place, so the files seen count the saves.
          const inode = () => statSync(join(folder, 'Harbour.json')).ino;
          const seenFiles = new Set([inode()]);
          const looking = setInterval(() => seenFiles.add(inode()), 5);
          try {
            // Longer in all than the rest that saves, each step shorter.
            const shown = await page.evaluate<string[]>(
              `(async () => { const shown = []; for (const c of ['#ffe0e0', '#ffe4e0', '#ffe8e0', '#ffece0', '#fff0e0']) { ${drag('canvas', 'c')}; await new Promise((ok) => setTimeout(ok, 80)); shown.push(${CANVAS}); } return shown; })()`,
            );
            equal(shown, ['#ffe0e0', '#ffe4e0', '#ffe8e0', '#ffece0', '#fff0e0'], 'on screen');
            equal(text(), JSON.stringify(harbour), 'the file during the drag');
            await eventually(() => file().light.canvas === '#fff0e0', 'the colour in the file');
            await sleep(400); // long enough for a second save, had one been made
          } finally {
            clearInterval(looking);
          }
          equal(seenFiles.size, 2, 'the file before and after its one save');
          const light = { ...harbour.light, canvas: '#fff0e0' };
          equal(text(), `${JSON.stringify({ ...harbour, light }, null, 2)}\n`, 'the file');
          equal(await page.evaluate(`${field('canvas')}.value`), '#fff0e0', 'the hex field');
        },
      );
      await t.check('a change to the file by another app shows on the screen', async () => {
        const all = file();
        all.light.canvas = '#e0e0ff';
        writeFileSync(join(folder, 'Harbour.json'), JSON.stringify(all));
        await page.until(
          `${CANVAS_SHOWN('#e0e0ff')} && ${field('canvas')}.value === '#e0e0ff' && ${swatch('canvas')}.value === '#e0e0ff'`,
          'the colour on screen',
        );
      });
      await t.check('a refused save says so, and the file’s colour shows again', async () => {
        const before = text();
        chmodSync(folder, 0o555);
        try {
          await type('canvas', '#101010');
          await page.key('Enter');
          await page.until(CANVAS_SHOWN('#101010'), 'the colour before the answer');
          await page.until(`${NOTICE}.includes('Couldn’t save the Theme: ')`, 'the quiet line');
          await page.until(
            `${CANVAS_SHOWN('#e0e0ff')} && ${field('canvas')}.value === '#e0e0ff'`,
            'the colour of the file',
          );
        } finally {
          chmodSync(folder, 0o755);
        }
        equal(text(), before, 'the file');
      });
      await t.check('Esc straight after a colour is picked saves it first', async () => {
        const at = await page.evaluate<number>(
          `(${drag('canvas', `'#ffe0ff'`)}, ${swatch('canvas')}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })), Date.now())`,
        );
        await page.until(`!${swatch('canvas')}`, 'the screen closed');
        await eventually(() => file().light.canvas === '#ffe0ff', 'the colour in the file');
        const after = statSync(join(folder, 'Harbour.json')).mtimeMs - at;
        if (after >= 240) throw new Error(`saved ${after} ms later, by the rest and not by Esc`);
        await page.until(CANVAS_SHOWN('#ffe0ff'), 'the colour still on screen');
        await paletteRun(page, 'Themes');
        await page.until(`!!${swatch('canvas')}`, 'the screen again');
      });
      await t.check('a hex value saves on Enter, and Esc puts a field back', async () => {
        await type('canvas', '#e0ffe0');
        await page.key('Enter');
        await page.until(CANVAS_SHOWN('#e0ffe0'), 'the colour on screen');
        await eventually(() => file().light.canvas === '#e0ffe0', 'the colour in the file');
        const before = text();
        await type('canvas', '#000000');
        await page.key('Escape');
        await page.until(`!${swatch('canvas')}`, 'the screen closed');
        await sleep(300); // long enough for a save, had one been made
        equal(text(), before, 'the file');
        await paletteRun(page, 'Themes');
        await page.until(`${field('canvas')}?.value === '#e0ffe0'`, 'the field as saved');
      });
      await t.check('leaving by a Shortcut saves the hex value typed', async () => {
        await type('canvas', '#e0ffff');
        await page.key(',', { meta: true });
        await page.until(`${title} === 'Settings'`, 'Settings in its place');
        await paletteRun(page, 'Themes');
        await page.until(`!!${swatch('canvas')}`, 'the screen again');
        await eventually(() => file().light.canvas === '#e0ffff', 'the colour in the file');
        await page.until(`${field('canvas')}?.value === '#e0ffff'`, 'the field as saved');
      });
      await t.check(
        'a change by another app leaves the text being typed, and shows in the other fields',
        async () => {
          await type('canvas', '#3030');
          const all = file();
          all.light.canvas = '#e0e0ff';
          all.light.error = '#303030';
          writeFileSync(join(folder, 'Harbour.json'), JSON.stringify(all));
          await page.until(
            `${CANVAS_SHOWN('#e0e0ff')} && ${field('error')}.value === '#303030'`,
            'the change on screen',
          );
          equal(
            await page.evaluate(
              `[${field('canvas')}.value, document.activeElement === ${field('canvas')}]`,
            ),
            ['#3030', true],
            'the text typed and its focus',
          );
          await page.type('30');
          await page.key('Enter');
          await eventually(() => file().light.canvas === '#303030', 'the colour typed in the file');
          equal(file().light.error, '#303030', 'the other app’s colour');
          await type('canvas', '#e0ffe0');
          await page.key('Enter');
          await eventually(() => file().light.canvas === '#e0ffe0', 'the light canvas again');
        },
      );
      await t.check(
        'a field passed through saves nothing, and an empty string can be taken out',
        async () => {
          const all = file();
          Object.assign(all.light, { focus: ' #303030 ', accent: '' });
          writeFileSync(join(folder, 'Harbour.json'), JSON.stringify(all));
          await page.until(`${field('accent')}.value === '""'`, 'the empty string in its field');
          const before = text();
          for (const role of ['focus', 'accent'])
            await page.evaluate(`(${field(role)}).focus(), (${field(role)}).blur()`);
          await sleep(400); // long enough for a save, had one been made
          equal(text(), before, 'the file');
          await type('accent', '');
          await page.key('Enter');
          await eventually(() => !('accent' in file().light), 'the role out of the file');
          await type('focus', '');
          await page.key('Enter');
          await eventually(() => !('focus' in file().light), 'the role out of the file');
        },
      );
      await t.check(
        'the picker ends an old message, even when its colour cannot be saved',
        async () => {
          await type('canvas', 'red');
          await page.key('Enter');
          await page.until(`${problem('canvas')}.startsWith('“red”')`, 'the message');
          chmodSync(folder, 0o555);
          try {
            await page.evaluate(drag('canvas', `'#ffe0e0'`));
            await page.until(CANVAS_SHOWN('#ffe0e0'), 'the colour before the answer');
            await page.until(CANVAS_SHOWN('#e0ffe0'), 'the colour of the file');
          } finally {
            chmodSync(folder, 0o755);
          }
          equal(
            await page.evaluate(`[${problem('canvas')}, ${field('canvas')}.value]`),
            ['', '#e0ffe0'],
            'the message and the field',
          );
        },
      );
      await t.check('the picker can choose the colour it opens on for a role not set', async () => {
        // The real picker: a popup that the page passes its keys to. Its fifth stop is the blue field.
        const open = async (role: string) => {
          await page.evaluate(`${swatch(role)}.scrollIntoView({ block: 'center' })`);
          const at = await page.evaluate<{ x: number; y: number }>(
            `(() => { const r = ${swatch(role)}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
          );
          await mouse(page, 'mousePressed', at.x, at.y, 1);
          await mouse(page, 'mouseReleased', at.x, at.y, 0);
          await sleep(700); // the popup draws; the page cannot see it
        };
        const before = text();
        await open('fieldBorder');
        await page.press('Enter', 13);
        await sleep(400); // long enough for a save, had one been made
        equal(text(), before, 'the file after only looking');
        await open('fieldBorder');
        for (let i = 0; i < 5; i++) await page.press('Tab', 9);
        await page.send('Input.dispatchKeyEvent', {
          type: 'keyDown',
          key: '0',
          code: 'Digit0',
          text: '0',
          windowsVirtualKeyCode: 48,
        });
        await page.press('Enter', 13);
        await eventually(() => file().light.fieldBorder === '#000000', 'black in the file');
        await type('fieldBorder', '');
        await page.key('Enter');
        await eventually(() => !('fieldBorder' in file().light), 'the role out of the file');
      });
      await t.check(
        'a value that is no colour is refused, and an emptied field leaves',
        async () => {
          const before = text();
          await type('canvas', 'red');
          await page.key('Enter');
          await page.until(
            `${problem('canvas')} === '“red” isn’t a hex colour such as #1c1c1a.'`,
            'the message',
          );
          await sleep(300);
          equal(text(), before, 'the file');
          await type('textFaint', '');
          await page.key('Enter');
          await page.until(
            `${problem('textFaint')} === '' && ${field('textFaint')}.value === ''`,
            'the role left out',
          );
          await eventually(() => !('textFaint' in file().light), 'the role out of the file');
          equal(Object.keys(file().light), ['canvas', 'later', 'error'], 'the roles in the file');
        },
      );
      await t.check(
        'a newer or broken file says why in the Alert and shows no colour rows',
        async () => {
          for (const [theme, why] of [
            ['Newer', 'Newer.json is from a newer Neuron'],
            ['Broken', 'Broken.json isn’t a Theme file Neuron can read'],
          ] as const) {
            await pick(theme);
            await page.until(
              `document.querySelector('[data-theme-choice]').dataset.themeChoice === '${theme}' && ${title} === 'Themes' && document.querySelector('[data-slot=alert]')?.textContent.includes('${why}')`,
              `why ${theme} cannot be changed`,
            );
            equal(
              await page.evaluate(`document.querySelectorAll('[data-slot=colour-input]').length`),
              0,
              `rows for ${theme}`,
            );
            equal(
              await page.evaluate(
                `document.querySelector('h1').parentElement.querySelectorAll('button:not([data-slot=select-trigger], [data-slot=checkbox])').length`,
              ),
              0,
              'buttons on the screen, the Theme select and the checkbox aside',
            );
          }
          equal(
            readdirSync(folder).sort(),
            ['Both.json', 'Broken.json', 'Harbour.json', 'Newer.json'],
            'the Theme files',
          );
        },
      );
      await t.check('a built-in Theme shows its colours, locked, and says why', async () => {
        const files = () => readdirSync(folder).map((f) => readFileSync(join(folder, f), 'utf8'));
        const before = files();
        for (const [theme, label] of [
          ['carbon', 'Carbon'],
          ['pencil', 'Pencil'],
          ['sapphire', 'Sapphire'],
          ['paper', 'Paper'],
          ['neon', 'Neon'],
        ] as const) {
          await pick(theme);
          await page.until(
            `document.querySelector('[data-slot=alert-title]')?.textContent === '${label} is built in, so its colours are locked.'`,
            `why ${label} cannot be changed`,
          );
          const shipped = [builtInColours(theme), vibrantColours(theme)].flatMap((c) =>
            Object.values(c),
          );
          equal(
            await page.evaluate(
              `[...document.querySelectorAll('[data-slot=colour-input]')].map((i) => i.disabled && i.nextElementSibling.readOnly && i.nextElementSibling.value).filter((v) => v !== '')`,
            ),
            shipped,
            `the colours of ${label}`,
          );
        }
        equal(
          await page.evaluate(`document.querySelectorAll('[data-slot=colour-input]').length`),
          26, // the 21 roles, then the 5 vibrant colours of Neon
          'rows',
        );
        const canvas = builtInColours('neon').canvas!;
        await type('canvas', '#ffffff');
        equal(
          await page.evaluate(`[${field('canvas')}.value, getSelection().toString()]`),
          [canvas, canvas],
          'the hex after typing, still selected to copy',
        );
        await page.key('Enter');
        await sleep(400); // long enough for a save, had one been made
        equal(files(), before, 'the Theme files');
        await page.evaluate(`${field('canvas')}.focus()`);
        await page.key('Escape');
        await page.until(`!${swatch('canvas')}`, 'the screen closed from a locked field');
        await paletteRun(page, 'Themes');
        await page.until(`!!${swatch('canvas')}`, 'the screen again');
      });
      await t.check('with both lists the rows are the one on screen, which it names', async () => {
        await pick('Both');
        const dark = await page.evaluate<boolean>(
          `matchMedia('(prefers-color-scheme: dark)').matches`,
        );
        const [on, off] = dark ? (['dark', 'light'] as const) : (['light', 'dark'] as const);
        await page.until(
          `${field('canvas')}?.value === '${dark ? '#00000f' : '#f0f0ff'}' && document.querySelector('h1').parentElement.textContent.includes('These are the Theme’s ${on} colours')`,
          `the ${on} list`,
        );
        const both = () => JSON.parse(readFileSync(join(folder, 'Both.json'), 'utf8'));
        const before = both();
        await type('text', dark ? '#fefefe' : '#010101');
        await page.key('Enter');
        await eventually(() => both()[on].text !== undefined, 'the colour in the file');
        equal(both()[off], before[off], `the ${off} list`);
      });
      await t.check(
        'the Mac turning light or dark leaves the text being typed, saved to the list it was typed for',
        async () => {
          const dark = await page.evaluate<boolean>(
            `matchMedia('(prefers-color-scheme: dark)').matches`,
          );
          const [from, to] = dark ? (['dark', 'light'] as const) : (['light', 'dark'] as const);
          const turn = (scheme: string) =>
            page.send('Emulation.setEmulatedMedia', {
              features: [{ name: 'prefers-color-scheme', value: scheme }],
            });
          const both = () => JSON.parse(readFileSync(join(folder, 'Both.json'), 'utf8'));
          const before = both();
          try {
            await type('canvas', '#aaaaaa');
            await turn(to);
            await page.until(CANVAS_SHOWN(before[to].canvas), `the ${to} list on screen`);
            equal(
              await page.evaluate(
                `[${field('canvas')}.value, document.activeElement === ${field('canvas')}, ${field('text')}.value]`,
              ),
              ['#aaaaaa', true, before[to].text ?? ''],
              'the text typed, its focus and another field',
            );
            await page.key('Enter');
            await eventually(() => both()[from].canvas === '#aaaaaa', `the ${from} list saved`);
            equal(both()[to], before[to], `the ${to} list`);
            equal(
              await page.evaluate(`${field('canvas')}.value`),
              before[to].canvas,
              'the field once left',
            );
          } finally {
            await page.send('Emulation.setEmulatedMedia', { features: [] });
          }
        },
      );
      await t.check('a file removed while the screen shows it leaves no colour rows', async () => {
        rmSync(join(folder, 'Both.json'));
        await page.until(
          `!${swatch('canvas')} && document.querySelector('h1').parentElement.textContent.includes('There’s no .neuron/themes/Both.json')`,
          'why it cannot be changed',
        );
      });
      await t.check(
        'a colour picked just before quitting is saved and shows after a launch',
        async () => {
          await pick('Harbour');
          await page.until(`!!${swatch('canvas')}`, 'the rows of the Theme file');
          await page.evaluate(drag('canvas', `'#ffffe0'`));
          await app.quit();
          equal(file().light.canvas, '#ffffe0', 'the colour in the file');
          app = await launch({ notebook, support });
          page = app.page;
          await page.until(CANVAS_SHOWN('#ffffe0'), 'the colour after a launch');
        },
      );
      await t.check('a hex value typed just before quitting is saved', async () => {
        await paletteRun(page, 'Themes');
        await page.until(`!!${swatch('canvas')}`, 'the screen');
        await type('canvas', '#ffe0ff');
        await app.quit();
        app = await launch({ notebook, support });
        page = app.page;
        equal(file().light.canvas, '#ffe0ff', 'the colour in the file');
      });
      await t.check(
        'a colour that cannot be saved on quitting is asked about, and kept on Cancel',
        async () => {
          await paletteRun(page, 'Themes');
          await page.until(`!!${swatch('canvas')}`, 'the screen');
          chmodSync(folder, 0o555);
          try {
            await type('canvas', '#e0ffe0');
            process.kill(app.pid, 'SIGTERM');
            // The question is a native dialog, reached through Accessibility, which sees no window while the Mac is locked.
            const app_ = `tell application "System Events" to tell (first process whose unix id is ${app.pid})`;
            const quit = () => {
              try {
                return !process.kill(app.pid, 0);
              } catch {
                return true;
              }
            };
            let clicked = null;
            for (let i = 0; i < 40 && clicked === null && !quit(); i++, await sleep(100))
              clicked = osascript(`${app_} to click button "Cancel" of sheet 1 of window 1`);
            if (quit()) throw new Error('the app quit without asking');
            if (clicked === null) {
              const windows = Number(osascript(`${app_} to count windows`));
              process.kill(app.pid, 'SIGKILL'); // the dialog holds it up
              if (windows) throw new Error('no question to cancel');
              skip('Accessibility sees no window here, so the dialog cannot be answered');
            }
            equal(
              await page.evaluate(`[${CANVAS}, ${field('canvas')}.value]`),
              ['#e0ffe0', '#e0ffe0'],
              'the colour still on screen',
            );
          } finally {
            chmodSync(folder, 0o755);
          }
          await page.evaluate(drag('text', `'#101010'`));
          await eventually(() => file().light.text === '#101010', 'a colour changed after Cancel');
          equal(file().light.canvas, '#e0ffe0', 'the colour kept');
        },
      );
    } finally {
      await app.quit();
    }
  },
};

const vibrantScenario: Scenario = {
  name: 'Vibrant colours',
  async run(t) {
    const mine = { note: 'by hand', version: 1, dark: { accent: '#f5f5f5', later: 1 } };
    const { notebook, support } = await notebookOf({
      'Note.md': 'note\n',
      '.neuron/themes/Mine.json': JSON.stringify(mine),
    });
    const path = join(notebook, '.neuron/themes/Mine.json');
    const file = () => JSON.parse(readFileSync(path, 'utf8'));
    const saved = () => {
      const settings = join(notebook, '.neuron/settings.json');
      return existsSync(settings)
        ? JSON.parse(readFileSync(settings, 'utf8')).vibrantColours
        : undefined;
    };
    const box = `document.querySelector('[data-setting=vibrantColours]')`;
    const ticked = (on: boolean) => `${box}?.ariaChecked === '${on}'`;
    const why = `document.getElementById(${box}?.getAttribute('aria-describedby'))?.textContent`;
    const title = `document.querySelector('h1')?.textContent`;
    const css = (role: string) =>
      `document.documentElement.style.getPropertyValue('${variable(role)}')`;
    /** The window shows exactly `colours`, and nothing of the last Theme's. */
    const shown = async (colours: Record<string, string>, what: string) => {
      const roles = [
        ...new Set([
          ...Object.keys(builtInColours('neon')),
          ...Object.keys(vibrantColours('neon')),
          'chipBackground',
        ]),
      ];
      const want = JSON.stringify(roles.map((role) => colours[role] ?? ''));
      await page.until(`JSON.stringify([${roles.map(css).join()}]) === '${want}'`, what);
    };
    const field = (role: string) =>
      `document.querySelector('input:not([type=color])[aria-labelledby="vibrant-${role}-label vibrant"]')`;
    const type = async (role: string, value: string) => {
      await page.evaluate(`(${field(role)}).focus(), (${field(role)}).select()`);
      if (value) await page.type(value);
      else await page.press('Backspace', 8);
      await page.key('Enter');
    };
    let app = await launch({ notebook, support });
    let { page } = app;
    try {
      await t.check('off to begin with, and Settings turns it on and off', async () => {
        await shown(builtInColours('carbon'), 'Carbon as it is');
        await page.key(',', { meta: true });
        await page.until(ticked(false), 'the empty checkbox');
        await page.evaluate(`${box}.click()`);
        await shown({ ...builtInColours('carbon'), ...vibrantColours('carbon') }, 'vibrant');
        await eventually(() => saved() === true, 'on in the settings file');
        await page.evaluate(`${box}.click()`);
        await shown(builtInColours('carbon'), 'Carbon as it was');
        await eventually(() => saved() === false, 'off in the settings file');
      });
      await t.check('the Command turns it on, and every built-in Theme shows its own', async () => {
        await paletteRun(page, 'Toggle vibrant colours');
        await page.until(ticked(true), 'the ticked checkbox');
        await paletteRun(page, 'Themes');
        await page.until(`${title} === 'Themes'`, 'the screen');
        for (const theme of ['pencil', 'sapphire', 'neon', 'paper', 'carbon']) {
          await pickTheme(page, theme);
          await shown({ ...builtInColours(theme), ...vibrantColours(theme) }, `vibrant ${theme}`);
          await page.evaluate(`${box}.click()`);
          await shown(builtInColours(theme), `${theme} as it is`);
          await page.evaluate(`${box}.click()`);
          await page.until(ticked(true), 'on again');
        }
      });
      const own = { ...builtInColours('carbon'), accent: '#f5f5f5' };
      await t.check('a Theme with none says so, and the Setting keeps its value', async () => {
        await pickTheme(page, 'Mine');
        await page.until(`${box}.disabled && ${ticked(true)}`, 'the locked, ticked checkbox');
        equal(
          await page.evaluate(why),
          'This Theme has no vibrant colours. Add them below.',
          'why on the Themes screen',
        );
        await shown(own, 'the Theme as it is');
        await page.key(',', { meta: true });
        await page.until(`${title} === 'Settings'`, 'Settings');
        equal(
          await page.evaluate(why),
          'This Theme has no vibrant colours. Add them on the Themes screen.',
          'why in Settings',
        );
        await page.key('p', { meta: true });
        await page.type('>vibrant');
        await sleep(200);
        equal(
          await page.evaluate(
            `[...document.querySelectorAll('[cmdk-item]')].filter((i) => i.textContent.includes('Toggle vibrant')).length`,
          ),
          0,
          'the Command in the palette',
        );
        await page.key('Escape');
        equal(saved(), true, 'the Setting');
        await paletteRun(page, 'Themes');
        await page.until(`!!${field('accent')}`, 'the rows');
      });
      await t.check(
        'one is added, changed and cleared, and the rest of the file kept',
        async () => {
          await type('accent', '#eeaa11');
          await shown({ ...own, accent: '#eeaa11' }, 'the vibrant colour');
          await eventually(() => !!file().vibrant, 'it in the file');
          equal(file(), { ...mine, vibrant: { dark: { accent: '#eeaa11' } } }, 'the file');
          await page.until(`!${box}.disabled`, 'the checkbox to use');
          // The Theme's own colour of that role, at the same moment as the vibrant one.
          const plain = `document.querySelector('input:not([type=color])[aria-labelledby=accent-label]')`;
          await type('accent', '#ffbb22');
          await page.evaluate(`${plain}.focus(), ${plain}.select()`);
          await page.type('#eeeeee');
          await page.key('Enter');
          await eventually(() => file().dark.accent === '#eeeeee', 'the plain colour in the file');
          await eventually(
            () => file().vibrant.dark.accent === '#ffbb22',
            'the vibrant colour in the file',
          );
          const elsewhere = file();
          elsewhere.vibrant.dark.focus = '#ff5fb0';
          writeFileSync(path, JSON.stringify(elsewhere));
          await page.until(`${field('focus')}.value === '#ff5fb0'`, 'the other app’s in its row');
          await shown({ ...own, accent: '#ffbb22', focus: '#ff5fb0' }, 'the other app’s colour');
        },
      );
      await t.check('the Setting and the colours are there after a launch', async () => {
        await app.quit();
        app = await launch({ notebook, support });
        page = app.page;
        await shown({ ...own, accent: '#ffbb22', focus: '#ff5fb0' }, 'vibrant after a launch');
        await paletteRun(page, 'Themes');
        await page.until(`!!${field('accent')}`, 'the rows');
        await type('focus', '');
        await eventually(() => !file().vibrant?.dark?.focus, 'one cleared');
        await type('accent', '');
        await eventually(() => !('vibrant' in file()), 'nothing vibrant left in the file');
        await page.until(`${box}.disabled`, 'the locked checkbox');
        equal(file(), { ...mine, dark: { ...mine.dark, accent: '#eeeeee' } }, 'the file');
      });
    } finally {
      await app.quit();
    }
  },
};

const themeSamples: Scenario = {
  name: 'Theme samples',
  async run(t) {
    const { notebook, support } = await notebookOf({
      'Note.md': 'note\n',
      '.neuron/settings.json': '{"version":1,"theme":"neon"}',
    });
    const folder = join(notebook, '.neuron/themes');
    const app = await launch({ notebook, support });
    const { page } = app;
    // The Save dialog is native, reached through Accessibility, which sees no window while the Mac is locked.
    const process_ = `tell application "System Events" to tell (first process whose unix id is ${app.pid})`;
    const sheet = `${process_} to tell sheet 1 of window 1`;
    /** What `script` answers, once it can be run. */
    const answer = async (script: string, what: string) => {
      for (let i = 0; i < 50; i++, await sleep(100)) {
        const said = osascript(script);
        if (said !== null) return said;
      }
      if (Number(osascript(`${process_} to count windows`))) throw new Error(`no ${what}`);
      return skip('Accessibility sees no window here, so the Save dialog cannot be answered');
    };
    // The panel's search field comes before its name field.
    const nameField =
      '(first text field of splitter group 1 whose value of attribute "AXIdentifier" is "saveAsNameTextField")';
    const NAME = `${sheet} to get value of ${nameField}`;
    const press = (button: string) =>
      answer(`${sheet} to click button "${button}" of splitter group 1`, `${button} button`);
    const link = `document.querySelector('[data-slot=alert] button')`;
    const download = async () => {
      await page.until(`!!${link}`, 'the link');
      await page.evaluate(`${link}.focus()`);
      await page.press('Enter', 13);
      return answer(NAME, 'Save dialog');
    };
    const nameIt = (name: string) =>
      answer(`${sheet} to set value of ${nameField} to "${name}"`, 'name field');
    /** Waits until the Theme's list has `theme` in it: opened, read and closed as a person would. */
    const offered = async (theme: string) => {
      const field = `document.querySelector('[data-theme-choice]')`;
      await page.evaluate(`${field}.click()`);
      await page.until(
        `[...document.querySelectorAll('[data-slot=select-item]')].some((r) => r.dataset.value === '${theme}')`,
        `${theme} offered`,
      );
      await page.press('Escape', 27);
      await page.until(
        `!document.querySelector('[data-slot=select-content]') && document.activeElement === ${field}`,
        'the list closed',
      );
    };
    const gone = () =>
      eventually(() => osascript(`${process_} to count sheets of window 1`) === '0', 'no dialog');
    try {
      await t.check('Cancel in the Save dialog for a sample writes no file', async () => {
        await paletteRun(page, 'Themes');
        equal((await download()).replace('.json', ''), 'My Neon', 'the name suggested');
        await press('Cancel');
        await gone();
        equal(readdirSync(folder), [], 'the Theme files');
      });
      await t.check('a name Neuron ignores is refused, and asked for again', async () => {
        await download();
        await nameIt('neon');
        await press('Save');
        await answer(`${sheet} to click button "OK"`, 'refusal');
        equal((await answer(NAME, 'Save dialog')).replace('.json', ''), 'neon', 'the name asked');
        await press('Cancel');
        await gone();
        equal(readdirSync(folder), [], 'the Theme files');
      });
      await t.check(
        'a sample saved is offered at once and its colours can be changed',
        async () => {
          await download();
          await press('Save');
          await offered('My Neon');
          equal(readdirSync(folder), ['My Neon.json'], 'the Theme files');
          const file = () => JSON.parse(readFileSync(join(folder, 'My Neon.json'), 'utf8'));
          // All twelve colours that can be vibrant, those Neon leaves out as its own.
          const neon = builtInFile('neon');
          const vibrant = Object.fromEntries(
            VIBRANT_ROLES.map((role) => [role, neon.vibrant.dark[role] ?? neon.dark[role]]),
          );
          equal(Object.keys(vibrant).length, 12, 'the colours that can be vibrant');
          equal(file(), { ...neon, name: 'My Neon', vibrant: { dark: vibrant } }, 'the Theme file');
          await page.until(`!!${link}`, 'still the built-in Theme on screen');
          await pickTheme(page, 'My Neon');
          const field = `document.querySelector('[aria-labelledby=canvas-label]').nextElementSibling`;
          await page.until(`!${link} && !${field}.readOnly`, 'rows that can be changed');
          await page.evaluate(`${field}.focus(), ${field}.select()`);
          await page.type('#101010');
          await page.key('Enter');
          await eventually(() => file().dark.canvas === '#101010', 'the colour in the file');
          await page.until(CANVAS_SHOWN('#101010'), 'the colour on screen');
          equal(
            await page.evaluate(`document.querySelectorAll('[id$="-problem"]:not(:empty)').length`),
            0,
            'faults',
          );
        },
      );
      await t.check(
        'a sample saved in a themes folder that is a link is offered at once',
        async () => {
          const elsewhere = join(support, 'linked themes');
          renameSync(folder, elsewhere);
          symlinkSync(elsewhere, folder);
          await pickTheme(page, 'neon');
          await download();
          await nameIt('Linked');
          await press('Save');
          await offered('Linked');
        },
      );
      await t.check('the window can save nothing but a built-in Theme', async () => {
        const before = readdirSync(folder);
        for (const name of ['My Neon', '../settings', '', '__proto__'])
          equal(
            await page.evaluate(
              `window.neuron.saveThemeSample(${JSON.stringify(name)}).then(() => 'asked', () => 'refused')`,
            ),
            'refused',
            `“${name}”`,
          );
        equal(readdirSync(folder), before, 'the Theme files');
      });
    } finally {
      await app.quit();
    }
  },
};

/** Rows the Explorer shows as selected. */
const SELECTED = `[...document.querySelectorAll('${TREE('Explorer')} [aria-selected=true][data-path]')].map((r) => r.dataset.path)`;

// ---- The Left sidebar icon beside the traffic lights, as the screen shows it ----

/** Sets the Zoom as Settings does and waits until the window is drawn at it. */
async function zoomTo(page: Page, zoom: number, base: number) {
  await page.evaluate(`window.neuron.saveSettings({ zoom: ${zoom} })`);
  await page.until(`Math.abs(devicePixelRatio / ${base} - ${zoom / 100}) < 0.001`, `Zoom ${zoom}`);
  await sleep(150);
}

/** What is out of place in the corner of app `pid`'s window at `zoom`, or nothing. */
async function misplaced(pid: number, page: Page, zoom: number) {
  // In front, the lights are in colour; another app may take the front between bringing it there and the photograph.
  let c: Awaited<ReturnType<typeof corner>> | undefined;
  for (let tries = 5; !c; tries--) {
    front(pid);
    await sleep(150);
    c = await corner(page, zoom).catch((error: Error) => {
      if (tries === 1 || !error.message.startsWith('no traffic lights')) throw error;
      return undefined;
    });
  }
  const wrong = [
    Math.abs(c.pinGap - c.lightGap) > 1 &&
      `the icon is ${c.pinGap.toFixed(1)}pt past the green light, not ${c.lightGap.toFixed(1)}pt`,
    Math.abs(c.pinLow) > 1 && `the icon's middle is ${c.pinLow.toFixed(1)}pt off the lights'`,
    c.contentBelow < 3 &&
      `the Left sidebar's content starts ${c.contentBelow.toFixed(1)}pt below the lights`,
  ].filter(Boolean);
  return wrong.length ? [`Zoom ${zoom}: ${wrong.join(', ')}`] : [];
}

const boardColours: Scenario = {
  name: 'Drawing board colours',
  async run(t) {
    const { notebook, support } = await notebookOf({ 'Easel.excalidraw': DRAWING });
    const app = await launch({ notebook, support });
    const { page } = app;
    const role = (name: string) => painted(page, name);
    const style = (selector: string, key: string) =>
      page.evaluate<string>(
        `getComputedStyle(document.querySelector(${JSON.stringify(`.drawing-board ${selector}`)}))[${JSON.stringify(key)}]`,
      );
    try {
      for (const theme of ['Carbon', 'Neon', 'Paper'])
        await t.check(`Excalidraw's words and buttons take ${theme}'s colours`, async () => {
          await explorer(page);
          await choose(page, 'Switch theme', theme);
          await openInExplorer(page, 'Easel.excalidraw');
          await page.evaluate(`document.querySelector('[data-testid=toolbar-arrow]').click()`);
          await page.until(`document.querySelector('.HintViewer')`, 'the hint');
          const faint = await role('text-faint');
          equal(await style('.HintViewer', 'color'), faint, 'the hint');
          equal(await style('.ToolIcon__keybinding', 'color'), faint, 'the key hints');
          // The buttons fade between fills, so wait for the last one.
          await sleep(300);
          const surface = await role('surface');
          equal(await style('.zoom-button', 'backgroundColor'), surface, 'the zoom buttons');
          const option = '.App-menu__left .buttonList label';
          equal(
            await style(`${option}.active`, 'backgroundColor'),
            await role('selection'),
            'a picked option',
          );
          equal(
            await style(`${option}:not(.active)`, 'backgroundColor'),
            'rgba(0, 0, 0, 0)',
            'an option not picked',
          );
          equal(
            await style('.HintViewer', 'fontFamily'),
            await page.evaluate<string>('getComputedStyle(document.body).fontFamily'),
            'the font of the hint',
          );
          await page.evaluate(`document.querySelector('[data-testid=toolbar-selection]').click()`);
        });
    } finally {
      await app.quit();
    }
  },
};

const quickCapture: Scenario = {
  name: 'Quick capture',
  async run(t) {
    const { notebook, support } = await notebookOf({
      'Work/Idea.md': 'idea\n',
      'Plan.md': 'plan\n',
      // Saved before New Note was a Launchbar icon.
      '.neuron/settings.json': JSON.stringify({ actionIcons: ['New Drawing'] }),
    });
    const app = await launch({ notebook, support });
    const { page } = app;
    const ICON = (name: string) =>
      `document.querySelector('[data-icon][aria-label=${JSON.stringify(name)}]')`;
    const LIT = `[...document.querySelectorAll('[data-icon][aria-pressed=true]')].map((b) => b.getAttribute('aria-label')).join()`;
    const HEADER = `document.querySelector('[role=toolbar][aria-label=Explorer] button')`;
    const select = async (path: string) => {
      await explorer(page);
      await page.click(`${TREE('Explorer')} [data-path=${JSON.stringify(path)}]`);
    };
    const showing = (path: string | null) =>
      page.until(`${SHOWING} === ${JSON.stringify(path)}`, `${path ?? 'the Explorer'} showing`);
    try {
      await t.check('a saved Launchbar order gets New Note just before New Drawing', async () => {
        equal(
          await page.evaluate(LAUNCHBAR),
          'Explorer,Bookmarks,Search,New Note,New Drawing,New Todo',
          'the Launchbar',
        );
        equal(await page.evaluate(LIT), 'Explorer', 'the lit icon');
      });
      await t.check(
        'New Note opens at the root with a Folder selected, and vanishes untyped',
        async () => {
          for (const start of [
            () => page.evaluate(`${ICON('New Note')}.click()`),
            () => page.key('n', { meta: true }),
            () => paletteRun(page, 'New Note'),
          ]) {
            await select('Work');
            await start();
            await showing('Untitled.md');
            equal(await page.evaluate(LIT), 'New Note', 'the lit icon');
            await page.key('Escape');
            await showing(null);
          }
          equal(filesIn(notebook), ['Plan.md', 'Work/Idea.md'], 'the files');
        },
      );
      await t.check('New Note opens at the root with a Note in a Folder showing', async () => {
        await openByPalette(page, 'Idea', 'Work/Idea.md');
        equal(await page.evaluate(LIT), 'New Note', 'the lit icon');
        await page.key('n', { meta: true });
        await showing('Untitled.md');
        await page.key('Escape');
        await showing(null);
      });
      await t.check(
        'the icon above the list lands in the selected Folder and says so',
        async () => {
          await select('Plan.md');
          equal(await tooltip(page, HEADER), 'New Note⌘N', 'its tooltip at the root');
          await select('Work');
          equal(await tooltip(page, HEADER), 'New Note in Work', 'its tooltip');
          await page.evaluate(`${HEADER}.click()`);
          await showing('Work/Untitled.md');
          await cursor(page);
          await page.type('typed words');
          await eventually(
            () => filesIn(notebook).includes('Work/Untitled.md'),
            'the Note in Work',
          );
        },
      );
      await t.check('a new Note never edited again leaves when deleted outside', async () => {
        await explorer(page);
        await page.key('n', { meta: true });
        await showing('Untitled.md');
        await page.type('Fleeting'); // over its Title, selected as it opens
        await page.key('Enter');
        await eventually(() => filesIn(notebook).includes('Fleeting.md'), 'its file');
        await explorer(page);
        await page.until(`${ROWS('Explorer')}.includes('Fleeting.md')`, 'its row');
        await sleep(1000); // the watcher is done with Neuron's own write
        rmSync(join(notebook, 'Fleeting.md'));
        await page.until(`!${ROWS('Explorer')}.includes('Fleeting.md')`, 'its row gone');
      });
    } finally {
      await app.quit();
    }
  },
};

const newDrawing: Scenario = {
  name: 'New Drawing',
  async run(t) {
    const before = { 'Work/Idea.md': 'idea\n', 'Plan.md': 'plan\n' };
    const kept = ['Plan.md', 'Work/Idea.md'];
    const { notebook, support } = await notebookOf(before);
    let app = await launch({ notebook, support });
    let { page } = app;
    const BLANK = 'Untitled.excalidraw';
    const file = (path: string) => join(notebook, path);
    const elements = (path: string) =>
      (JSON.parse(read(notebook, path)) as { elements: { isDeleted?: boolean }[] }).elements.length;
    const files = (expected: string[], what: string) => equal(filesIn(notebook), expected, what);
    const showing = (path: string | null) =>
      page.until(`${SHOWING} === ${JSON.stringify(path)}`, `${path ?? 'the Explorer'} showing`);
    /** Starts one, and gives the middle of its canvas once it can be drawn on. */
    const start = async (path = BLANK) => {
      await page.key('n', { meta: true, alt: true });
      await showing(path);
      return canvas();
    };
    const canvas = async () => {
      const at = await page.until<{ x: number; y: number }>(
        `(() => { const r = document.querySelector('.drawing-board canvas.interactive').getBoundingClientRect(); return r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`,
        'the canvas',
        15000,
      );
      await sleep(300); // Excalidraw's own first updates
      return at;
    };
    const rectangle = async ({ x, y }: { x: number; y: number }, across = 0) => {
      await clickAt(page, x + 200, y + 150); // the board has the keyboard before the tool key
      await page.press('r', 82);
      await drag(page, x - 200 + across, y - 40, x - 140 + across, y);
    };
    const away = async () => {
      await page.key('Escape');
      await showing(null);
    };
    /** Deletes one from outside, once the watcher is done with Neuron's own write of it. */
    const remove = async (path: string) => {
      await sleep(1000);
      rmSync(file(path));
      await page.until(`!${ROWS('Explorer')}.includes(${JSON.stringify(path)})`, `${path} gone`);
    };
    try {
      await t.check('opens blank at the root with a Folder selected, and vanishes', async () => {
        for (const begin of [
          () =>
            page.evaluate(
              `document.querySelector('[data-icon][aria-label="New Drawing"]').click()`,
            ),
          () => page.key('n', { meta: true, alt: true }),
          () => paletteRun(page, 'New Drawing'),
        ]) {
          await select(page, ['Work']);
          await begin();
          await showing(BLANK);
          const { x, y } = await canvas();
          await mouse(page, 'mouseMoved', x, y, 0);
          for (const modifiers of [0, 2])
            // a scroll, then a pinch
            await page.send('Input.dispatchMouseEvent', {
              type: 'mouseWheel',
              x,
              y,
              deltaX: 0,
              deltaY: 40,
              modifiers,
            });
          await clickAt(page, x, y);
          await sleep(1300); // past autosave
          files(kept, 'the files while it is blank');
          await away();
          equal(await page.evaluate(TABS), [], 'the Tabs');
        }
        files(kept, 'the files');
      });
      await t.check('Archive and Trash close a blank one and keep nothing', async () => {
        for (const command of ['Archive', 'Trash']) {
          await start();
          await paletteRun(page, command);
          await showing(null);
          equal(await page.evaluate(TABS), [], 'the Tabs');
          files(kept, 'the files');
        }
      });
      await t.check('Copy Path, Move and Rename write a blank one first', async () => {
        await page.evaluate(
          `void (navigator.clipboard.writeText = async (text) => { window.net.text = text; })`,
        );
        await start();
        await paletteRun(page, 'Copy Path');
        await page.until(`window.net.text?.endsWith('/${BLANK}')`, 'the path copied');
        equal(elements(BLANK), 0, 'what is on disk');
        await away();
        await remove(BLANK);

        await start();
        await paletteRun(page, 'Move');
        await eventually(() => existsSync(file(BLANK)), 'its file');
        await page.until(
          `document.querySelector('#palette-list [aria-selected=true]')`,
          'the Folders',
        );
        await page.type('Work');
        await page.until(
          `document.querySelector('#palette-list [aria-selected=true]')?.textContent.includes('Work')`,
          'Work in the palette',
        );
        await page.key('Enter');
        await eventually(() => existsSync(file(`Work/${BLANK}`)), 'it in Work');
        await showing(`Work/${BLANK}`);
        await away();
        await page.evaluate(`void (window.net.outside.length = 0)`);
        rmSync(file(`Work/${BLANK}`));
        await page.until(`window.net.outside.length`, 'Neuron to see it gone');

        await start();
        await page.key('r', { meta: true, shift: true });
        const field = '[aria-label="Rename Untitled"]';
        await page.until(`document.activeElement?.matches('${field}')`, 'the rename field');
        await page.fill(field, 'Sketch');
        await page.key('Enter');
        await eventually(() => existsSync(file('Sketch.excalidraw')), 'Sketch.excalidraw');
        files([...kept, 'Sketch.excalidraw'].sort(), 'the files');
        await explorer(page);
        await remove('Sketch.excalidraw');
      });
      await t.check('the first change writes it at once, and two never share a file', async () => {
        const at = await start();
        // From the press that draws to the file's own birth: a slow Mac's input is no part of it.
        await page.evaluate(
          `void window.addEventListener('pointerdown', () => { window.net.pressed = Date.now(); }, true)`,
        );
        await rectangle(at);
        await eventually(() => existsSync(file(BLANK)), 'its file');
        const pressed = await page.evaluate<number>('window.net.pressed');
        const after = statSync(file(BLANK)).birthtimeMs - pressed;
        console.log(`  a new Drawing's file after its first change: ${Math.round(after)} ms`);
        if (after > 900) throw new Error(`written ${Math.round(after)} ms after the first change`);
        const next = await start('Untitled 2.excalidraw');
        await rectangle(next);
        await rectangle(next, 90);
        await eventually(
          () =>
            existsSync(file('Untitled 2.excalidraw')) && elements('Untitled 2.excalidraw') === 2,
          'two rectangles in the second',
        );
        equal(elements(BLANK), 1, 'rectangles in the first');
      });
      await t.check('a name taken meanwhile is left alone', async () => {
        const at = await start('Untitled 3.excalidraw');
        writeFileSync(file('Untitled 3.excalidraw'), DRAWING);
        await showing('Untitled 4.excalidraw'); // still blank, it makes way
        await rectangle(at);
        await eventually(() => existsSync(file('Untitled 4.excalidraw')), 'its file');
        await eventually(() => elements('Untitled 4.excalidraw') === 1, 'the rectangle on disk');
        await sleep(1300);
        equal(read(notebook, 'Untitled 3.excalidraw'), DRAWING, 'the other file');
        files(
          [...kept, BLANK, ...[2, 3, 4].map((n) => `Untitled ${n}.excalidraw`)].sort(),
          'the files',
        );
      });
      await t.check('a first write that fails keeps it, says so and is tried again', async () => {
        const path = 'Untitled 5.excalidraw';
        await start(path);
        chmodSync(notebook, 0o555);
        try {
          await paletteRun(page, 'Copy Path');
          await page.until(`${NOTICE}.includes('Couldn’t create Untitled 5')`, 'it said so');
          await away(); // blank still, so it goes
          equal(await page.evaluate(`${TABS}.includes('Untitled 5')`), false, 'its Tab');
          await rectangle(await start(path));
          await page.until(`${NOTICE}.includes('Couldn’t save')`, 'the failed save');
          await showing(path);
        } finally {
          chmodSync(notebook, 0o755);
        }
        await rectangle(await canvas(), 90);
        await eventually(() => existsSync(file(path)) && elements(path) === 2, 'both on disk');
        await page.until(`!${NOTICE}.includes('Couldn’t save')`, 'the notice gone');
      });
      await t.check('quitting keeps one just drawn and forgets a blank one', async () => {
        const relaunch = async () => {
          await app.quit();
          app = await launch({ notebook, support });
          ({ page } = app);
        };
        const drawn = 'Untitled 6.excalidraw';
        await rectangle(await start(drawn));
        await relaunch();
        equal(elements(drawn), 1, 'rectangles on disk');
        const tabs = await page.evaluate<string[]>(TABS);
        equal(tabs.includes('Untitled 6'), true, 'its Tab restored');
        const now = filesIn(notebook);
        await start('Untitled 7.excalidraw');
        await relaunch();
        equal(await page.evaluate(TABS), tabs, 'the Tabs');
        files(now, 'the files');
      });
    } finally {
      await app.quit();
    }
  },
};

const todos: Scenario = {
  name: 'Todos',
  async run(t) {
    const task = (id: string, title: string, more: object = {}) => ({
      id,
      title,
      ...more,
      created: '2026-01-05T09:00',
    });
    const CHORES = `${JSON.stringify(
      {
        type: 'neuron-todo',
        version: 1,
        tasks: [
          task('a', 'Sweep'),
          task('b', 'Mop', { details: 'The blue bucket' }),
          task('c', 'Dust'),
          { ...task('d', 'Bins'), completed: '2026-01-06T10:00' },
        ],
      },
      null,
      2,
    )}\n`;
    const before = {
      'Home/Chores.todo': CHORES,
      'List.md': 'Today\n\n![[Chores.todo]]\n',
      'Plan.md': 'plan\n',
    };
    const kept = Object.keys(before).sort();
    const { notebook, support } = await notebookOf(before);
    // What Add Attachment gets in place of the Mac's Open dialog, and where files outside the Notebook are.
    const choose = join(support, 'choose.json');
    const env = { NEURON_BENCH_CHOOSE: choose };
    /** The dialog's answer, or a pipe to keep it open; what a check that failed left there would hang the next. */
    const answered = (text: string) => {
      rmSync(choose, { force: true });
      writeFileSync(choose, text);
    };
    const unanswered = () => {
      rmSync(choose, { force: true });
      execFileSync('mkfifo', [choose]);
    };
    let app = await launch({ notebook, support, env });
    let { page } = app;
    const BLANK = 'Untitled.todo';
    const chores = 'Home/Chores.todo';
    const file = (path: string) => join(notebook, path);
    type Disk = {
      bookmark?: boolean;
      tags?: string[];
      trashed?: string;
      tasks: {
        title: string;
        completed?: string;
        due?: string;
        subtasks?: { title: string; completed?: string }[];
        attachments?: string[];
      }[];
    };
    const disk = (path: string) => JSON.parse(read(notebook, path)) as Disk;
    /** A Todo's Tasks as its file has them, a Completed one marked. */
    const written = (path: string) =>
      existsSync(file(path))
        ? disk(path).tasks.map((task) => (task.completed ? `${task.title} ✓` : task.title))
        : null;
    const files = (expected: string[], what: string) => equal(filesIn(notebook), expected, what);
    const showing = (path: string | null) =>
      page.until(`${SHOWING} === ${JSON.stringify(path)}`, `${path ?? 'the Explorer'} showing`);
    /** The Open tasks of the Task list in the `nth` Pane showing one, top to bottom. */
    const OPEN = (nth = 0) =>
      `[...document.querySelectorAll('.task-list')[${nth}].querySelectorAll('[data-open-task] textarea[data-field=title]')].map((f) => f.value)`;
    const open = (tasks: string[], nth = 0) =>
      page.until(
        `JSON.stringify(${OPEN(nth)}) === ${JSON.stringify(JSON.stringify(tasks))}`,
        `the Open tasks ${tasks.join(', ')}`,
      );
    const ADD = `document.querySelector('.task-list input[aria-label="Add a task"]')`;
    const add = async (title: string) => {
      await page.until(ADD, 'the Add a task row');
      await page.evaluate(`${ADD}.focus()`);
      await page.type(title);
      await page.key('Enter');
    };
    /** Opens a Todo from the Explorer, in Edit mode: a Todo opens in Read mode the first time. */
    const openToEdit = async (path: string) => {
      await openInExplorer(page, path);
      if (!(await page.evaluate<boolean>(`!!${ADD}`))) await page.key('e', { meta: true });
      await page.until(ADD, 'Edit mode');
    };
    const focusTask = (title: string) =>
      page.evaluate(
        `(() => { const f = [...document.querySelectorAll('.task-list [data-open-task] textarea[data-field=title]')].find((f) => f.value === ${JSON.stringify(title)}); f.focus(); f.setSelectionRange(f.value.length, f.value.length); })()`,
      );
    /** Opens the menu of what `element` finds and picks the item named `item`. */
    const menu = async (element: string, item: string) => {
      await page.evaluate(
        `(() => { const el = ${element}; const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + 8, clientY: r.top + 8 })); })()`,
      );
      const found = `[...document.querySelectorAll('[role=menuitem]')].find((i) => i.textContent.startsWith(${JSON.stringify(item)}))`;
      await page.until(found, `${item} in the menu`);
      await page.evaluate(`${found}.click()`);
    };
    const start = async (path = BLANK) => {
      await page.key('n', { meta: true, ctrl: true });
      await showing(path);
      await page.until(
        `document.activeElement?.matches('.task-list .note-title')`,
        'the cursor in the Title',
      );
    };
    const away = async () => {
      await page.key('Escape');
      await showing(null);
    };
    try {
      await t.check('opens empty at the root with a Folder selected, and vanishes', async () => {
        for (const begin of [
          () =>
            page.evaluate(`document.querySelector('[data-icon][aria-label="New Todo"]').click()`),
          () => page.key('n', { meta: true, ctrl: true }),
          () => paletteRun(page, 'New Todo'),
        ]) {
          await select(page, ['Home']);
          await begin();
          await showing(BLANK);
          await sleep(1300); // past autosave
          files(kept, 'the files while it is empty');
          await page.key('e', { meta: true });
          await sleep(100);
          equal(await page.evaluate(`!!${ADD}`), true, 'Edit mode, with no file to read');
          await away();
          equal(await page.evaluate(TABS), [], 'the Tabs');
        }
        files(kept, 'the files');
      });
      await t.check('a Title typed over it names its file, and its Tasks are saved', async () => {
        await start();
        await page.type('Packing');
        await page.key('Enter');
        await eventually(() => existsSync(file('Packing.todo')), 'Packing.todo');
        await showing('Packing.todo');
        await add('Tape');
        await add('Boxes');
        await open(['Boxes', 'Tape']);
        await eventually(() => equalTo(written('Packing.todo'), ['Boxes', 'Tape']), 'both on disk');
        files([...kept, 'Packing.todo'].sort(), 'the files');
        await away();
      });
      await t.check(
        'a Title keeps the number at its end, and one an Open todo has takes the next',
        async () => {
          await start();
          await page.type('Chapter 1');
          await page.key('Enter');
          await eventually(() => existsSync(file('Chapter 1.todo')), 'Chapter 1.todo');
          await showing('Chapter 1.todo');
          await add('Read');
          await start();
          await page.type('Chapter 1');
          await page.key('Enter');
          await eventually(() => existsSync(file('Chapter 1 2.todo')), 'the second');
          await showing('Chapter 1 2.todo');
          await open([]);
          equal(
            await page.evaluate(`${TABS}.filter((title) => title.startsWith('Chapter')).sort()`),
            ['Chapter 1', 'Chapter 1 2'],
            'a Tab each',
          );
          await eventually(
            () => equalTo(written('Chapter 1.todo'), ['Read']),
            'the first as it was',
          );
          for (const name of ['Chapter 1.todo', 'Chapter 1 2.todo']) rmSync(file(name));
          await page.until(`!${TABS}.some((title) => title.startsWith('Chapter'))`, 'both gone');
          await showing(null);
        },
      );
      await t.check('the first Task typed writes an unnamed one at once', async () => {
        await start();
        await add('Milk');
        await eventually(() => equalTo(written(BLANK), ['Milk']), 'its file', 900);
        await away();
        equal(await page.evaluate(`${TABS}.includes('Untitled')`), true, 'its Tab kept');
      });
      await t.check('one titled "Untitled" keeps the number it already has', async () => {
        await start('Untitled 2.todo');
        await page.type('Untitled');
        await page.key('Enter');
        await eventually(() => existsSync(file('Untitled 2.todo')), 'Untitled 2.todo');
        equal(
          await page.evaluate(`document.querySelector('.task-list [aria-label="Title"]').value`),
          'Untitled 2',
          'the Title shown',
        );
        equal(existsSync(file('Untitled 3.todo')), false, 'a third');
        rmSync(file('Untitled 2.todo'));
        await page.until(`!${TABS}.includes('Untitled 2')`, 'it gone');
        await showing(null);
      });
      await t.check(
        'the Row menu starts one in its Folder, named before it is written',
        async () => {
          await select(page, ['Home']);
          await menu(
            `document.querySelector('${TREE('Explorer')} [data-path="Home"]')`,
            'New Todo',
          );
          const field = '[aria-label="New Todo name"]';
          await page.until(`document.activeElement?.matches('${field}')`, 'the row to name');
          files([...kept, 'Packing.todo', BLANK].sort(), 'the files while it is named');
          await page.fill(field, 'Trip');
          await page.key('Enter');
          await eventually(() => existsSync(file('Home/Trip.todo')), 'Home/Trip.todo');
          await showing('Home/Trip.todo');
          equal(written('Home/Trip.todo'), [], 'its Tasks');
          await away();
        },
      );
      await t.check(
        'an existing one opens in Read mode, where Tasks are completed and nothing else changes',
        async () => {
          const path = 'Read.todo';
          writeFileSync(
            file(path),
            JSON.stringify({
              type: 'neuron-todo',
              version: 1,
              tasks: [
                task('a', 'Ring', { details: 'See [site](https://a.com) or **https://b.com/x**' }),
                task('b', 'Write'),
              ],
            }),
          );
          await explorer(page);
          await page.until(`${ROWS('Explorer')}.includes('${path}')`, 'its row');
          await openInExplorer(page, path);
          const EDITS = `document.querySelectorAll('.task-list :is(input, textarea:not([readonly]), button[aria-label^="More for"], button[aria-label^="Move "])').length`;
          await page.until(`document.querySelector('[aria-label="Complete Ring"]')`, 'its Tasks');
          equal(await page.evaluate(EDITS), 0, 'what can be edited');
          equal(
            await page.evaluate(
              `[...document.querySelectorAll('.task-list a')].map((a) => [a.textContent, a.getAttribute('href')])`,
            ),
            [
              ['site', 'https://a.com'],
              ['https://b.com/x', 'https://b.com/x'],
            ],
            'the web addresses',
          );
          await page.evaluate(`document.querySelector('[aria-label="Complete Ring"]').click()`);
          await eventually(() => equalTo(written(path), ['Write', 'Ring ✓']), 'it completed');
          await page.press('z', 90, { meta: true });
          await eventually(() => equalTo(written(path), ['Ring', 'Write']), 'the undo');
          equal(await page.evaluate(EDITS), 0, 'what can be edited after the undo');
        },
      );
      await t.check(
        'switching to Read mode keeps what "Add a task" holds and drops no row still dragged',
        async () => {
          const path = 'Read.todo';
          const mode = async (edit: boolean) => {
            await page.key('e', { meta: true });
            await page.until(`!!${ADD} === ${edit}`, edit ? 'Edit mode' : 'Read mode');
          };
          await mode(true);
          await page.evaluate(`${ADD}.focus()`);
          await page.type('Half typed');
          await mode(false);
          const all = ['Half typed', 'Ring', 'Write'];
          await eventually(() => equalTo(written(path), all), 'it on disk as a Task');
          await mode(true);
          // Another Todo in Edit mode shows instead: it goes to the one it was typed in.
          const others = written(chores);
          await openToEdit(chores);
          await openToEdit(path);
          await page.evaluate(`${ADD}.focus()`);
          await page.type('Left');
          await openToEdit(chores);
          equal(await page.evaluate(`${ADD}.value`), '', 'the row in the other Todo');
          await eventually(() => equalTo(written(path), ['Left', ...all]), 'it on disk once left');
          equal(written(chores), others, 'the other Todo');
          await openToEdit(path);
          await page.press('z', 90, { meta: true });
          await open(all);
          const [x, y, top] = await page.evaluate<number[]>(
            `(() => { const rows = [...document.querySelectorAll('.task-list [data-open-task]')]; const h = rows[2].querySelector('button[aria-label="Move Write"]').getBoundingClientRect(); return [h.left + h.width / 2, h.top + h.height / 2, rows[0].getBoundingClientRect().top + 4]; })()`,
          );
          await mouse(page, 'mouseMoved', x!, y!, 0);
          await mouse(page, 'mousePressed', x!, y!, 1);
          await mouse(page, 'mouseMoved', x!, top!, 1);
          await open(['Write', 'Half typed', 'Ring']);
          await mode(false);
          await mouse(page, 'mouseReleased', x!, top!, 0);
          await sleep(1300); // past autosave
          equal(written(path), all, 'the order on disk');
          await away();
          rmSync(file(path));
          await page.until(`!${ROWS('Explorer')}.includes('${path}')`, 'its row gone');
        },
      );
      await t.check(
        'Tasks reorder, complete, delete and reopen, and undo takes each back',
        async () => {
          await openToEdit(chores);
          await open(['Sweep', 'Mop', 'Dust']);
          // By its handle, to the top; then back by undo.
          const [x, y, top] = await page.evaluate<number[]>(
            `(() => { const rows = [...document.querySelectorAll('.task-list [data-open-task]')]; const h = rows[2].querySelector('button[aria-label="Move Dust"]').getBoundingClientRect(); return [h.left + h.width / 2, h.top + h.height / 2, rows[0].getBoundingClientRect().top + 4]; })()`,
          );
          await drag(page, x, y, x, top);
          await open(['Dust', 'Sweep', 'Mop']);
          await page.press('z', 90, { meta: true });
          await open(['Sweep', 'Mop', 'Dust']);
          await focusTask('Sweep');
          await page.press('ArrowDown', 40, { alt: true });
          await open(['Mop', 'Sweep', 'Dust']);
          equal(
            await page.evaluate(`document.activeElement.value`),
            'Sweep',
            'the Task with the cursor',
          );
          await page.press('Enter', 13, { meta: true });
          await open(['Mop', 'Dust']);
          equal(
            await page.evaluate(`document.activeElement.value`),
            'Dust',
            'the cursor after completing',
          );
          await page.press('Backspace', 8, { meta: true, shift: true });
          await open(['Mop']);
          for (const tasks of [
            ['Mop', 'Dust'],
            ['Mop', 'Sweep', 'Dust'],
            ['Sweep', 'Mop', 'Dust'],
          ]) {
            await page.press('z', 90, { meta: true });
            await open(tasks);
          }
          await page.press('z', 90, { meta: true, shift: true });
          await open(['Mop', 'Sweep', 'Dust']);
          await menu(
            `[...document.querySelectorAll('.task-list [data-open-task]')].find((r) => r.querySelector('textarea').value === 'Dust').querySelector('textarea')`,
            'Delete Task',
          );
          await open(['Mop', 'Sweep']);
          await page.click('.task-list button', { text: 'Completed1' });
          await page.until(
            `document.querySelector('[aria-label="Reopen Bins"]')`,
            'the Completed tasks',
          );
          await page.evaluate(`document.querySelector('[aria-label="Reopen Bins"]').click()`);
          await open(['Bins', 'Mop', 'Sweep']);
          await page.evaluate(`document.querySelector('[aria-label="Complete Sweep"]').click()`);
          await open(['Bins', 'Mop']);
          await eventually(
            () => equalTo(written(chores), ['Bins', 'Mop', 'Sweep ✓']),
            'the Tasks on disk',
          );
        },
      );
      await t.check(
        'a Task typed over is saved while the cursor is still in it, and undo takes back the typing and a Task just added',
        async () => {
          await focusTask('Mop');
          await page.type(' the hall');
          await eventually(
            () => equalTo(written(chores), ['Bins', 'Mop the hall', 'Sweep ✓']),
            'the typing on disk',
          );
          equal(await page.evaluate(`document.activeElement.value`), 'Mop the hall', 'the cursor');
          await page.press('z', 90, { meta: true });
          await open(['Bins', 'Mop']);
          await add('Iron');
          await open(['Iron', 'Bins', 'Mop']);
          await page.press('z', 90, { meta: true });
          await open(['Bins', 'Mop']);
          // In the tag field, it is the typing's.
          await page.click('.task-list button', { text: '+ tag' });
          await page.until(
            `document.activeElement?.matches('[aria-label="New tag"]')`,
            'the tag field',
          );
          await page.type('ho');
          await page.press('z', 90, { meta: true });
          await sleep(200);
          equal(await page.evaluate(OPEN()), ['Bins', 'Mop'], 'the Open tasks');
          await page.key('Escape');
          await eventually(
            () => equalTo(written(chores), ['Bins', 'Mop', 'Sweep ✓']),
            'the Tasks on disk',
          );
        },
      );
      await t.check('Toggle Bookmark and a Tag are written into its file', async () => {
        await page.key('d', { meta: true });
        await eventually(() => disk(chores).bookmark === true, 'the Bookmark on disk');
        await page.key('d', { meta: true });
        await eventually(() => disk(chores).bookmark === undefined, 'the Bookmark off disk');
        await page.click('.task-list button', { text: '+ tag' });
        await page.until(
          `document.activeElement?.matches('[aria-label="New tag"]')`,
          'the tag field',
        );
        await page.type('home');
        await page.key('Enter');
        await eventually(() => equalTo(disk(chores).tags, ['home']), 'the Tag on disk');
        await page.click('.task-list [aria-label="Remove tag home"]');
        await eventually(() => disk(chores).tags === undefined, 'the Tag off disk');
      });
      await t.check(
        'a Bookmark on a Selection leaves an Open todo its undo, and a Title undone can be typed again',
        async () => {
          writeFileSync(
            file('Undo.todo'),
            JSON.stringify({ type: 'neuron-todo', version: 1, tasks: [task('u', 'Keep')] }),
          );
          writeFileSync(file('Undo too.md'), 'text\n');
          await explorer(page);
          await page.until(`${ROWS('Explorer')}.includes('Undo too.md')`, 'their rows');
          await openToEdit('Undo.todo');
          await open(['Keep']);
          await add('More');
          await open(['More', 'Keep']);
          await eventually(() => equalTo(written('Undo.todo'), ['More', 'Keep']), 'it on disk');
          await explorer(page);
          await select(page, ['Undo.todo', 'Undo too.md']);
          await page.key('d', { meta: true });
          await page.until(`${NOTICE}.includes('Bookmarked 2 items')`, 'the Bookmarks');
          await openToEdit('Undo.todo');
          await open(['More', 'Keep']);
          await page.press('z', 90, { meta: true });
          await open(['Keep']);
          await eventually(() => equalTo(written('Undo.todo'), ['Keep']), 'the undo on disk');
          equal(disk('Undo.todo').bookmark, true, 'its Bookmark');
          const retitle = async () => {
            await page.evaluate(
              `(() => { const f = document.querySelector('.task-list [aria-label="Title"]'); f.focus(); f.select(); })()`,
            );
            await page.type('Undone');
            await page.key('Enter');
            await eventually(() => existsSync(file('Undone.todo')), 'the new name');
            await showing('Undone.todo');
          };
          // Twice: the second is the same Title over the same name. Undone at the end too, as a line that offers Undo stays.
          for (let i = 0; i < 2; i++) {
            await retitle();
            await page.until(`${NOTICE}.includes('Renamed Undone')`, 'the notice');
            await page.evaluate(
              `[...document.querySelectorAll('button')].find((b) => b.textContent === 'Undo').click()`,
            );
            await eventually(() => existsSync(file('Undo.todo')), 'the old name');
            await showing('Undo.todo');
          }
          await away();
          for (const name of ['Undo.todo', 'Undo too.md']) rmSync(file(name));
          await page.until(`!${ROWS('Explorer')}.includes('Undo too.md')`, 'both gone');
        },
      );
      await t.check('Search finds it by a Task, and the Peek lists its Tasks', async () => {
        equal(
          await searchUntil(page, 'bucket', (h) => h.length === 1, 'the Todo'),
          ['Home/Chores'],
          'the results',
        );
        await page.until(
          `document.querySelector('.search-peek')?.textContent.includes('Bins')`,
          'the Peek of its Tasks',
        );
        await closeSearch(page);
      });
      await t.check('an Embed in a Note lists its Open tasks, and follows them', async () => {
        const EMBED = `[...document.querySelectorAll('.editor .md-todo-embed .md-todo-title')].map((e) => e.textContent)`;
        await openInExplorer(page, 'List.md');
        await page.until(`JSON.stringify(${EMBED}) === '["Bins","Mop"]'`, 'the Embed');
        const next = disk(chores);
        next.tasks.shift();
        await sleep(1000); // the watcher is done with Neuron's own write
        writeFileSync(file(chores), `${JSON.stringify(next, null, 2)}\n`);
        await page.until(`JSON.stringify(${EMBED}) === '["Mop"]'`, 'the Embed after the change');
        await away();
      });
      await t.check('a chip in an Embed changes by itself when its due time arrives', async () => {
        const at = new Date(Date.now() + 5 * 60_000);
        const two = (n: number) => String(n).padStart(2, '0');
        const due = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}`;
        writeFileSync(
          file('Soon.todo'),
          JSON.stringify({ type: 'neuron-todo', version: 1, tasks: [task('s', 'Call', { due })] }),
        );
        writeFileSync(file('Soon list.md'), 'before\n\n![[Soon.todo]]\n');
        await explorer(page);
        await page.until(`${ROWS('Explorer')}.includes('Soon list.md')`, 'its row');
        await openInExplorer(page, 'Soon list.md');
        const OVERDUE = `document.querySelector('.editor .md-todo-chip')?.classList.contains('md-todo-overdue')`;
        await page.until(`${OVERDUE} === false`, 'the chip, not Overdue yet');
        // Ten minutes on by the page's clock, and the window back at the front.
        await page.evaluate(
          `window.RealDate = Date; window.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + 600000); } static now() { return RealDate.now() + 600000; } }; window.dispatchEvent(new Event('focus'))`,
        );
        try {
          await page.until(`${OVERDUE} === true`, 'the chip Overdue');
        } finally {
          await page.evaluate(`window.Date = window.RealDate; delete window.RealDate`);
        }
        await away();
        for (const name of ['Soon.todo', 'Soon list.md']) rmSync(file(name));
        await page.until(`!${ROWS('Explorer')}.includes('Soon list.md')`, 'it gone');
      });
      await t.check(
        'a title that wraps in an Embed has its box and chip by its first line',
        async () => {
          const long = task('l', 'Ask the neighbours '.repeat(12).trim(), { due: '2026-01-05' });
          writeFileSync(
            file('Long.todo'),
            JSON.stringify({ type: 'neuron-todo', version: 1, tasks: [long] }),
          );
          writeFileSync(file('Long list.md'), 'before\n\n![[Long.todo]]\n');
          await explorer(page);
          await page.until(`${ROWS('Explorer')}.includes('Long list.md')`, 'its row');
          await openInExplorer(page, 'Long list.md');
          const [lines, box, chip, weight] = await page.until<number[]>(
            `(() => { const row = document.querySelector('.editor .md-todo-embed .md-todo-task'); if (!row) return null; const words = document.createRange(); words.selectNodeContents(row.querySelector('.md-todo-title')); const rects = [...words.getClientRects()]; const mid = (r) => (r.top + r.bottom) / 2; const off = (css) => Math.abs(mid(row.querySelector(css).getBoundingClientRect()) - mid(rects[0])); return [rects.length, off('.md-todo-box'), off('.md-todo-chip'), +getComputedStyle(row.querySelector('.md-todo-chip')).fontWeight]; })()`,
            'the Embed',
          );
          equal(lines! > 1, true, 'wrapped');
          equal([box! < 1, chip! < 1], [true, true], 'the box and the chip mid-line');
          equal(weight, 600, 'the weight of its Overdue chip');
          await away();
          for (const name of ['Long.todo', 'Long list.md']) rmSync(file(name));
          await page.until(`!${ROWS('Explorer')}.includes('Long list.md')`, 'it gone');
        },
      );
      await t.check(
        'one changed outside reloads in place, and with unsaved changes keeps both',
        async () => {
          await openToEdit(chores);
          await open(['Mop']);
          const next = disk(chores);
          next.tasks.unshift(task('e', 'Iron'));
          await sleep(1000);
          writeFileSync(file(chores), `${JSON.stringify(next, null, 2)}\n`);
          await open(['Iron', 'Mop']);
          await page.until(
            `${NOTICE}.includes('Changed elsewhere: “Chores” is up to date.')`,
            'the quiet line',
          );
          await sleep(1000);
          await add('Mine');
          next.tasks.unshift(task('f', 'Theirs'));
          writeFileSync(file(chores), `${JSON.stringify(next, null, 2)}\n`);
          await open(['Theirs', 'Iron', 'Mop']);
          const copy = filesIn(notebook).find((p) => p.startsWith('Home/Chores (conflicted copy '));
          if (!copy) throw new Error('no Conflicted copy');
          equal(written(copy), ['Mine', 'Iron', 'Mop', 'Sweep ✓'], 'the Conflicted copy');
          equal(written(chores), ['Theirs', 'Iron', 'Mop', 'Sweep ✓'], 'the file');
          rmSync(file(copy));
        },
      );
      await t.check(
        'one changed or deleted outside while a field still holds typing loses neither',
        async () => {
          const busy = 'Busy.todo';
          const put = (tasks: object[]) =>
            writeFileSync(
              file(busy),
              `${JSON.stringify({ type: 'neuron-todo', version: 1, tasks }, null, 2)}\n`,
            );
          type Steps = { title: string; details?: string; subtasks?: { title: string }[] }[];
          const said = (path: string) =>
            (disk(path).tasks as Steps).map((one) =>
              [one.title, one.details, ...(one.subtasks ?? []).map((s) => s.title)]
                .filter(Boolean)
                .join(' / '),
            );
          const copies = () =>
            filesIn(notebook).filter((p) => p.startsWith('Busy (conflicted copy '));
          /** The file holds what was written outside, and one copy what was typed. */
          const both = async (theirs: string[], mine: string[]) => {
            await sleep(2300); // past the typing's own second and a save after it
            equal(said(busy), theirs, 'the file');
            equal(copies().map(said), [mine], 'the Conflicted copy');
            await page.until(
              `JSON.stringify(${OPEN()}) === ${JSON.stringify(JSON.stringify(theirs.map((words) => words.split(' / ')[0])))}`,
              'the outside version',
            );
            for (const path of copies()) rmSync(file(path));
          };
          put([task('a', 'Pack'), task('b', 'Move')]);
          await away();
          await page.until(`${ROWS('Explorer')}.includes('${busy}')`, 'its row');
          await openToEdit(busy);
          await open(['Pack', 'Move']);
          await sleep(1000);
          // The very title being typed in is changed outside.
          await focusTask('Pack');
          await page.type(' boxes');
          put([task('a', 'Pack today'), task('b', 'Move')]);
          await both(['Pack today', 'Move'], ['Pack boxes', 'Move']);
          await focusTask('Move');
          await page.press('Tab', 9);
          await page.until(`document.activeElement?.dataset.field === 'details'`, 'its Details');
          await page.type('by noon');
          put([task('a', 'Pack today'), task('b', 'Move', { details: 'by ten' })]);
          await both(['Pack today', 'Move / by ten'], ['Pack today', 'Move / by noon']);
          await focusTask('Pack today');
          await paletteRun(page, 'Add Subtask');
          await page.until(`document.activeElement?.matches('[data-draft]')`, 'an empty Subtask');
          await page.type('Tape');
          put([task('a', 'Pack now'), task('b', 'Move')]);
          await both(['Pack now', 'Move'], ['Pack today / Tape', 'Move / by ten']);
          // A title only emptied is put back, and leaving it takes no Task from the outside version.
          await page.evaluate(
            `(() => { const f = [...document.querySelectorAll('.task-list textarea[data-field=title]')].find((f) => f.value === 'Move'); f.focus(); f.select(); })()`,
          );
          await page.press('Backspace', 8);
          put([task('a', 'Pack now'), task('b', 'Move', { details: 'by six' })]);
          await page.until(
            `[...document.querySelectorAll('.task-list textarea[data-field=details]')].some((f) => f.value === 'by six')`,
            'the outside Details',
          );
          await page.evaluate(`document.activeElement.blur()`);
          await sleep(1300);
          equal(said(busy), ['Pack now', 'Move / by six'], 'the file after an emptied title');
          equal(copies(), [], 'Conflicted copies');
          // Deleted outside: the typing keeps the Tab, and its save puts the file back.
          await focusTask('Pack now');
          await page.type(' and go');
          rmSync(file(busy));
          await eventually(() => existsSync(file(busy)), 'the file back');
          equal(said(busy), ['Pack now and go', 'Move / by six'], 'the file put back');
          await showing(busy);
          equal(
            await page.evaluate(`document.activeElement?.value`),
            'Pack now and go',
            'the field with the cursor',
          );
          await page.key('Escape'); // ends the edit
          await away();
          rmSync(file(busy));
          await page.until(`!${ROWS('Explorer')}.includes('${busy}')`, 'its row gone');
          await openToEdit(chores);
        },
      );
      await t.check('the same Todo in both Panes shows a change made in the other', async () => {
        await away();
        await select(page, [chores]);
        await paletteRun(page, 'Split');
        await page.until(
          `document.activeElement?.getAttribute('role') === 'tree'`,
          'the Explorer focused',
        );
        await page.key('Enter', { meta: true });
        await page.until(
          `document.querySelectorAll('.task-list').length === 1`,
          'it in the other Pane',
        );
        // The Todo has the keyboard now; back on its row, Enter opens it in this Pane too.
        await paletteRun(page, 'Switch Pane');
        await page.until(
          `document.activeElement?.getAttribute('role') === 'tree'`,
          'the Explorer focused again',
        );
        await page.key('Enter');
        await page.until(
          `document.querySelectorAll('.task-list').length === 2`,
          'it in both Panes',
        );
        await page.evaluate(
          `document.querySelector('.task-list [aria-label="Complete Theirs"]').click()`,
        );
        await open(['Iron', 'Mop'], 0);
        await open(['Iron', 'Mop'], 1);
        await eventually(
          () => equalTo(written(chores), ['Iron', 'Mop', 'Theirs ✓', 'Sweep ✓']),
          'the change on disk',
        );
        await paletteRun(page, 'Split');
        await page.until(`document.querySelectorAll('.task-list').length < 2`, 'one Pane');
      });
      await t.check(
        'Trash writes its date into the file and Restore takes it out; in the Trash it cannot change',
        async () => {
          if (!(await page.evaluate<boolean>(`${SHOWING} === ${JSON.stringify(chores)}`)))
            await openToEdit(chores);
          await sleep(1100); // every save done
          const was = read(notebook, chores);
          await paletteRun(page, 'Archive');
          await page.until(`${NOTICE}.includes('Archived Chores')`, 'the Archived line');
          const archived = `.archive/${chores}`;
          equal(read(notebook, archived), was, 'the archived file');
          await place(page, 'Archive');
          await select(page, [archived], 'Archive');
          await page.key('Enter');
          await showing(archived);
          equal(await page.evaluate(`!!${ADD}`), false, 'the Add a task row in the Archive');
          await page.key('Escape');
          await select(page, [archived], 'Archive');
          await page.key('a', { meta: true, shift: true });
          await page.until(`${NOTICE}.includes('Unarchived Chores')`, 'the Unarchived line');
          equal(read(notebook, chores), was, 'the unarchived file');
          await openToEdit(chores);
          await paletteRun(page, 'Trash');
          await page.until(`${NOTICE}.includes('Trashed Chores')`, 'the Trashed line');
          const trashed = `.trash/${chores}`;
          equal(typeof disk(trashed).trashed, 'string', 'its trashed date');
          await place(page, 'Trash');
          await select(page, [trashed], 'Trash');
          await page.key('Enter');
          await showing(trashed);
          equal(
            await page.evaluate(
              `[!!${ADD}, [...document.querySelectorAll('.task-list [role=checkbox]')].every((b) => b.disabled)]`,
            ),
            [false, true],
            'the Add a task row, and every checkbox off',
          );
          await page.key('Escape');
          await select(page, [trashed], 'Trash');
          await paletteRun(page, 'Restore');
          await eventually(() => existsSync(file(chores)), 'it back in its Folder');
          // Moved back first, then its date taken out.
          await eventually(() => !('trashed' in disk(chores)), 'its trashed date gone');
          equal(read(notebook, chores), was, 'the restored file');
        },
      );
      await t.check(
        'one from a later Neuron, or not a Todo at all, opens and is never written',
        async () => {
          const later = JSON.stringify({
            type: 'neuron-todo',
            version: 2,
            tasks: [task('a', 'Later')],
          });
          writeFileSync(file('Later.todo'), later);
          writeFileSync(file('Scrap.todo'), 'not json');
          await explorer(page);
          await page.until(`${ROWS('Explorer')}.includes('Scrap.todo')`, 'their rows');
          await openInExplorer(page, 'Later.todo');
          await page.until(
            `document.querySelector('.task-list').textContent.includes('This Todo can’t be changed here')`,
            'the line under its list',
          );
          equal(await page.evaluate(`!!${ADD}`), false, 'the Add a task row');
          await page.key('d', { meta: true });
          await page.until(`${NOTICE}.includes('Couldn’t change the Bookmark')`, 'the refusal');
          await away();
          await openInExplorer(page, 'Scrap.todo');
          await page.until(
            `document.querySelector('.task-list').textContent.includes('This Todo can’t be read')`,
            'the line in place of its Tasks',
          );
          await away();
          // In a Selection they are left as they are, and the quiet line says so.
          await select(page, ['Later.todo', 'Scrap.todo']);
          await page.key('d', { meta: true });
          await page.until(
            `${NOTICE}.includes('Couldn’t change the Bookmarks on 2 items: these Todos can’t be changed here')`,
            'the refusal of both',
          );
          await select(page, ['Packing.todo', 'Scrap.todo']);
          await page.key('d', { meta: true });
          await page.until(
            `${NOTICE}.includes('Bookmarked Packing, but couldn’t change Scrap')`,
            'the one left out',
          );
          await sleep(1300);
          equal(read(notebook, 'Later.todo'), later, 'the later file');
          equal(read(notebook, 'Scrap.todo'), 'not json', 'the unreadable file');
        },
      );
      // One Todo for the Task menu, Subtasks and Attachments.
      const move = 'Move.todo';
      const LIST = `document.querySelector('.task-list')`;
      /** The block of the `nth` Task titled `title`: its row, then its Subtasks. */
      const BLOCK = (title: string, nth = 0) =>
        `[...${LIST}.querySelectorAll('[data-task]')].filter((b) => (b.querySelector('textarea')?.value ?? b.querySelector('[data-row] [role=checkbox]').ariaLabel.replace('Reopen ', '')) === ${JSON.stringify(title)})[${nth}]`;
      /** A Task's Subtasks as they show, a done one marked; an empty one being added is ''. */
      const SUBTASKS = (title: string, nth = 0) =>
        `[...${BLOCK(title, nth)}.querySelectorAll('[data-subtask]')].map((s) => (s.querySelector('textarea')?.value ?? s.textContent) + (s.querySelector('[role=checkbox]').ariaChecked === 'true' ? ' ✓' : ''))`;
      const subtasks = (title: string, expected: string[], nth = 0) =>
        page.until(
          `JSON.stringify(${SUBTASKS(title, nth)}) === ${JSON.stringify(JSON.stringify(expected))}`,
          `the Subtasks of ${title}: ${expected.join(', ')}`,
        );
      const SUBTASK = (title: string) =>
        `[...${LIST}.querySelectorAll('[data-subtask] textarea')].find((f) => f.value === ${JSON.stringify(title)})`;
      const onDisk = (title: string, nth = 0) =>
        disk(move).tasks.filter((task) => task.title === title)[nth]!;
      const saved = (title: string, expected: string[], nth = 0) =>
        eventually(
          () =>
            equalTo(
              (onDisk(title, nth).subtasks ?? []).map((s) =>
                s.completed ? `${s.title} ✓` : s.title,
              ),
              expected,
            ),
          `the Subtasks of ${title} on disk`,
        );
      const CHIPS = (title: string, nth = 0) =>
        `[...${BLOCK(title, nth)}.querySelectorAll('[data-attachment]')].map((c) => c.textContent)`;
      const chips = (title: string, expected: string[], nth = 0) =>
        page.until(
          `JSON.stringify(${CHIPS(title, nth)}) === ${JSON.stringify(JSON.stringify(expected))}`,
          `the Attachments of ${title}: ${expected.join(', ')}`,
        );
      const ENTRIES = `[...document.querySelectorAll('[role=menuitem]')].map((i) => i.firstElementChild.textContent)`;
      /** Clicks the middle of what `element` finds with the mouse itself. */
      const clickOn = async (element: string) => {
        const [x, y] = await page.until<[number, number]>(
          `(() => { const r = ${element}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`,
          element,
        );
        await clickAt(page, x, y);
      };
      const FOCUSED = `document.activeElement?.value`;
      /** The Tasks whose three dots show, with the pointer away from the list. */
      const dotsOn = async (titles: string[], when: string) => {
        await mouse(page, 'mouseMoved', 1, 1, 0);
        await page.until(
          `JSON.stringify([...document.querySelectorAll('[aria-label^="More for "]')].filter((b) => getComputedStyle(b).opacity === '1').map((b) => b.getAttribute('aria-label').slice(9))) === ${JSON.stringify(JSON.stringify(titles))}`,
          `the three dots on ${titles.join(', ')} alone, ${when}`,
        );
      };
      const undo = () => page.press('z', 90, { meta: true });
      await t.check(
        'the three dots and a right-click open one menu, which gives a Task a Due date',
        async () => {
          writeFileSync(
            file(move),
            `${JSON.stringify(
              {
                type: 'neuron-todo',
                version: 1,
                tasks: [
                  task('a', 'Passport'),
                  task('b', 'Boxes'),
                  task('c', 'Water', { due: '2026-01-05', repeat: { every: 1, unit: 'day' } }),
                  { ...task('d', 'Desk'), completed: '2026-01-06T10:00' },
                ],
              },
              null,
              2,
            )}\n`,
          );
          await explorer(page);
          await page.until(`${ROWS('Explorer')}.includes('${move}')`, 'its row');
          await openToEdit(move);
          await open(['Passport', 'Boxes', 'Water']);
          await clickOn(`${BLOCK('Passport')}.querySelector('[aria-label="More for Passport"]')`);
          const all = ['Add due date', 'Add subtask', 'Add attachment', 'Delete Task'];
          equal(
            await page.until(`${ENTRIES}.length && ${ENTRIES}`, 'the menu'),
            all,
            'the entries under the dots',
          );
          await page.press('Escape', 27);
          await page.until(`!document.querySelector('[role=menu]')`, 'the menu closed');
          await showing(move); // that Esc was the menu's
          await menu(`${BLOCK('Passport')}.querySelector('textarea')`, 'Add due date');
          await page.until(
            `document.activeElement?.closest('[data-slot=popover-content]')`,
            'the keyboard in the picker',
          );
          const PICK = `document.querySelector('[data-slot=popover-content]')`;
          for (const [name, element] of [
            ['a day', `${PICK}.querySelector('[role=gridcell]:not([data-today]) button')`],
            ['a chevron', `${PICK}.querySelector('nav button')`],
          ] as const) {
            const [x, y] = await page.evaluate<[number, number]>(
              `(() => { const r = ${element}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`,
            );
            await mouse(page, 'mouseMoved', x, y, 0);
            // The highlight, as today's: code paper does not show on the picker in every Theme.
            await page.until(
              `getComputedStyle(${element}).backgroundColor === getComputedStyle(${PICK}.querySelector('[data-today] button')).backgroundColor`,
              `${name} under the pointer on the highlight`,
            );
          }
          await mouse(page, 'mouseMoved', 1, 1, 0);
          await page.press('Enter', 13);
          const now = new Date();
          const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
          await eventually(() => onDisk('Passport').due === today, 'the Due date on disk');
          await page.press('Escape', 27);
          await page.until(`!document.querySelector('[data-slot=popover-content]')`, 'it closed');
          await clickOn(`${BLOCK('Passport')}.querySelector('[aria-label="More for Passport"]')`);
          equal(
            await page.until(`${ENTRIES}.length && ${ENTRIES}`, 'the menu again'),
            ['Change due date', ...all.slice(1)],
            'the entries once it has one',
          );
          const WEIGHT = (title: string, words: string) =>
            `getComputedStyle([...${BLOCK(title)}.querySelectorAll('button')].find((b) => b.textContent.includes('${words}'))).fontWeight`;
          equal(
            await page.evaluate(WEIGHT('Water', ' ago')),
            '600',
            'the weight of an Overdue chip',
          );
          equal(await page.evaluate(WEIGHT('Passport', 'Today')), '400', 'of one that is not');
          await page.press('Escape', 27);
          await page.click('.task-list button', { text: 'Completed1' });
          await page.until(BLOCK('Desk'), 'the Completed task');
          await page.evaluate(
            `(() => { const el = ${BLOCK('Desk')}.querySelector('[data-row]'); const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + 90, clientY: r.top + 8 })); })()`,
          );
          equal(
            await page.until(`${ENTRIES}.length && ${ENTRIES}`, 'its menu'),
            ['Delete Task'],
            'the entries of a Completed task',
          );
          await page.press('Escape', 27);
          await page.until(`!document.querySelector('[role=menu]')`, 'the menu closed');
        },
      );
      await t.check(
        'Subtasks are added one after another, ticked, moved, dragged and deleted, and undo takes each back',
        async () => {
          await menu(`${BLOCK('Boxes')}.querySelector('textarea')`, 'Add subtask');
          await subtasks('Boxes', ['']);
          for (const title of ['Large', 'Small', 'Tape']) {
            await page.until(
              `document.activeElement?.matches('[data-draft]') && !${FOCUSED}`,
              'an empty Subtask with the cursor',
            );
            await dotsOn(['Boxes'], 'adding a Subtask');
            await page.type(title);
            await page.press('Enter', 13);
          }
          await subtasks('Boxes', ['Large', 'Small', 'Tape', '']);
          await page.press('Enter', 13); // the empty one goes away
          await subtasks('Boxes', ['Large', 'Small', 'Tape']);
          await saved('Boxes', ['Large', 'Small', 'Tape']);
          await page.evaluate(`${SUBTASK('Tape')}.focus()`);
          await dotsOn(['Boxes'], 'the cursor in a Subtask');
          await page.press('Enter', 13, { meta: true });
          await subtasks('Boxes', ['Large', 'Small', 'Tape ✓']);
          await page.press('ArrowUp', 38, { alt: true });
          await subtasks('Boxes', ['Large', 'Tape ✓', 'Small']);
          equal(await page.evaluate(FOCUSED), 'Tape', 'the Subtask with the cursor');
          const [x, y, top] = await page.evaluate<number[]>(
            `(() => { const rows = [...${BLOCK('Boxes')}.querySelectorAll('[data-subtask]')]; const h = rows[2].querySelector('button[aria-label="Move Small"]').getBoundingClientRect(); return [h.left + h.width / 2, h.top + h.height / 2, rows[0].getBoundingClientRect().top + 2]; })()`,
          );
          await drag(page, x!, y!, x!, top!);
          await subtasks('Boxes', ['Small', 'Large', 'Tape ✓']);
          await saved('Boxes', ['Small', 'Large', 'Tape ✓']);
          await page.evaluate(`${SUBTASK('Large')}.focus()`);
          await page.press('Backspace', 8, { meta: true, shift: true });
          await subtasks('Boxes', ['Small', 'Tape ✓']);
          equal(await page.evaluate(FOCUSED), 'Tape', 'the cursor after deleting');
          await open(['Passport', 'Boxes', 'Water']); // the Task itself stays
          for (const expected of [
            ['Small', 'Large', 'Tape ✓'],
            ['Large', 'Tape ✓', 'Small'],
            ['Large', 'Small', 'Tape ✓'],
            ['Large', 'Small', 'Tape'],
            ['Large', 'Small'],
          ]) {
            await undo();
            await subtasks('Boxes', expected);
          }
          for (let i = 0; i < 2; i++) await page.press('z', 90, { meta: true, shift: true });
          await subtasks('Boxes', ['Large', 'Small', 'Tape ✓']);
          // Its own menu deletes it; emptying its title does too.
          await menu(SUBTASK('Tape'), 'Delete subtask');
          await subtasks('Boxes', ['Large', 'Small']);
          await page.evaluate(
            `(() => { const f = ${SUBTASK('Small')}; f.focus(); f.select(); })()`,
          );
          await page.press('Backspace', 8);
          await page.press('Enter', 13, { meta: true }); // ticks nothing, and not its Task
          await subtasks('Boxes', ['Large']);
          await open(['Passport', 'Boxes', 'Water']);
          await saved('Boxes', ['Large']);
        },
      );
      await t.check(
        'a Subtask being added is no Subtask until it is kept, and its Task is never deleted in its place',
        async () => {
          await focusTask('Boxes');
          await paletteRun(page, 'Add Subtask');
          await subtasks('Boxes', ['Large', '']);
          await page.type('Dropped');
          await page.press('Backspace', 8, { meta: true, shift: true });
          await subtasks('Boxes', ['Large']);
          await open(['Passport', 'Boxes', 'Water']);
          await paletteRun(page, 'Add Subtask');
          await page.until(`document.activeElement?.matches('[data-draft]')`, 'an empty Subtask');
          await page.press('Enter', 13, { meta: true }); // nothing to tick, and not the Task
          await open(['Passport', 'Boxes', 'Water']);
          await page.until(`document.activeElement?.matches('[data-draft]')`, 'it still there');
          await page.type('Kept');
          await page.press('Enter', 13, { meta: true });
          await subtasks('Boxes', ['Large', 'Kept ✓']);
          await saved('Boxes', ['Large', 'Kept ✓']);
        },
      );
      await t.check(
        'a Subtask being typed is saved as it rests, by Save now and into the Archive, never lost or left behind',
        async () => {
          const keep = 'Keep.todo';
          const steps = (path: string) =>
            (disk(path).tasks[0]?.subtasks ?? []).map((subtask) => subtask.title);
          const DRAFT = `document.activeElement?.matches('[data-draft]')`;
          writeFileSync(
            file(keep),
            `${JSON.stringify({ type: 'neuron-todo', version: 1, tasks: [task('a', 'Pack')] }, null, 2)}\n`,
          );
          await explorer(page);
          await page.until(`${ROWS('Explorer')}.includes('${keep}')`, 'its row');
          await openToEdit(keep);
          await open(['Pack']);
          await focusTask('Pack');
          await paletteRun(page, 'Add Subtask');
          await page.until(DRAFT, 'an empty Subtask');
          await page.type('Bo');
          // Kept a second after the last key, with the cursor still in it.
          await eventually(() => equalTo(steps(keep), ['Bo']), 'it on disk as it rests');
          await page.until(`${FOCUSED} === 'Bo'`, 'the cursor still in it');
          await page.type('xes');
          await page.press('Enter', 13);
          await page.until(DRAFT, 'the next Subtask');
          await subtasks('Pack', ['Boxes', '']);
          await page.type('Bubble ');
          await page.key('s', { meta: true });
          await eventually(() => equalTo(steps(keep), ['Boxes', 'Bubble']), 'it saved by Save now');
          await page.type('wrap'); // the space typed before the save is still there
          await eventually(() => equalTo(steps(keep), ['Boxes', 'Bubble wrap']), 'the rest of it');
          // Undone, the cursor goes from the Subtask that went to its Task.
          for (let i = 0; i < 2; i++) await undo();
          await subtasks('Pack', ['Boxes']);
          await page.until(`${FOCUSED} === 'Pack'`, 'the cursor in its Task');
          await eventually(() => equalTo(steps(keep), ['Boxes']), 'the undo saved');
          await paletteRun(page, 'Add Subtask');
          await page.until(DRAFT, 'an empty Subtask again');
          await page.type('Tape');
          await page.key('a', { meta: true, shift: true });
          await page.until(`${NOTICE}.includes('Archived Keep')`, 'the Archived line');
          await sleep(1300); // past any save still due
          equal(existsSync(file(keep)), false, 'a file where it was');
          equal(steps(`.archive/${keep}`), ['Boxes', 'Tape'], 'the Subtasks in the Archive');
          rmSync(file(`.archive/${keep}`));
          // So does what "Add a task" holds.
          writeFileSync(
            file(keep),
            JSON.stringify({ type: 'neuron-todo', version: 1, tasks: [task('k', 'Pack')] }),
          );
          await page.until(`${ROWS('Explorer')}.includes('${keep}')`, 'its row again');
          await openToEdit(keep);
          await page.evaluate(`${ADD}.focus()`);
          await page.type('Label');
          await page.key('a', { meta: true, shift: true });
          await eventually(() => existsSync(file(`.archive/${keep}`)), 'it archived');
          await sleep(1300); // past any save still due
          equal(existsSync(file(keep)), false, 'a file where it was');
          equal(written(`.archive/${keep}`), ['Label', 'Pack'], 'the Tasks in the Archive');
          rmSync(file(`.archive/${keep}`));
          await openToEdit(move);
          await open(['Passport', 'Boxes', 'Water']);
          await page.click('.task-list button', { text: 'Completed1' });
        },
      );
      await t.check(
        'a right-click on a Task that is not current keeps the rows still until its menu closes',
        async () => {
          await clickOn(`${BLOCK('Boxes')}.querySelector('textarea')`);
          await page.until(
            `${BLOCK('Boxes')}.querySelector('[data-field=details]')`,
            'the empty lines of the current Task',
          );
          const TOPS = `[...${LIST}.querySelectorAll('[data-task]')].map((b) => Math.round(b.getBoundingClientRect().top))`;
          const before = await page.evaluate<number[]>(TOPS);
          const [x, y] = await page.evaluate<number[]>(
            `(() => { const r = ${BLOCK('Water')}.querySelector('textarea').getBoundingClientRect(); return [r.left + 20, r.top + 8]; })()`,
          );
          const right = (type: string, buttons: number) =>
            page.send('Input.dispatchMouseEvent', {
              type,
              x,
              y,
              button: 'right',
              buttons,
              clickCount: 1,
            });
          await right('mousePressed', 2);
          await page.until(`${ENTRIES}.length`, 'the menu');
          await right('mouseReleased', 0);
          await sleep(200);
          equal(await page.evaluate(TOPS), before, 'where the rows are under the open menu');
          await page.press('Escape', 27);
          await page.until(
            `${BLOCK('Water')}.querySelector('[data-field=details]') && !${BLOCK('Boxes')}.querySelector('[data-field=details]')`,
            'the empty lines moved to the Task right-clicked',
          );
        },
      );
      await t.check(
        'a click on a checkbox under the current Task ticks it, though the rows above it move',
        async () => {
          await clickOn(`${BLOCK('Boxes')}.querySelector('textarea')`);
          await page.until(
            `${BLOCK('Boxes')}.querySelector('[data-field=details]')`,
            'its empty Details',
          );
          await clickOn(
            `${SUBTASK('Large')}.closest('[data-subtask]').querySelector('[role=checkbox]')`,
          );
          await subtasks('Boxes', ['Large ✓', 'Kept ✓']);
          await undo();
          await subtasks('Boxes', ['Large', 'Kept ✓']);
        },
      );
      await t.check(
        'a repeating Task comes back with its Subtasks unticked, and the Completed copy keeps them',
        async () => {
          await focusTask('Water');
          await paletteRun(page, 'Add Subtask');
          await subtasks('Water', ['']);
          await page.type('Fern');
          await page.press('Enter', 13);
          await page.type('Palm');
          await page.press('Enter', 13, { meta: true });
          await subtasks('Water', ['Fern', 'Palm ✓']);
          await page.evaluate(`document.querySelector('[aria-label="Complete Water"]').click()`);
          await subtasks('Water', ['Fern', 'Palm']);
          await subtasks('Water', ['Fern', 'Palm ✓'], 1);
          await saved('Water', ['Fern', 'Palm']);
          await saved('Water', ['Fern', 'Palm ✓'], 1);
          await undo();
          await subtasks('Water', ['Fern', 'Palm ✓']);
        },
      );
      await t.check(
        'Add attachment copies a file from outside, uses one in the Notebook, and refuses a Note',
        async () => {
          const outside = join(support, 'outside');
          mkdirSync(outside, { recursive: true });
          mkdirSync(file('Papers'), { recursive: true });
          writeFileSync(join(outside, 'photo.png'), 'a photo');
          writeFileSync(file('Papers/lease.pdf'), 'a lease');
          answered(
            JSON.stringify([join(outside, 'photo.png'), file('Papers/lease.pdf'), file('Plan.md')]),
          );
          await menu(`${BLOCK('Passport')}.querySelector('textarea')`, 'Add attachment');
          await chips('Passport', ['photo.png', 'lease.pdf']);
          await page.until(`${NOTICE}.includes('Couldn’t attach “Plan.md”')`, 'the refusal');
          await eventually(
            () => equalTo(onDisk('Passport').attachments, ['photo.png', 'lease.pdf']),
            'the names on disk',
          );
          equal(read(notebook, '.attachment/photo.png'), 'a photo', 'the copy');
          equal(existsSync(file('.attachment/lease.pdf')), false, 'a copy of the lease');
          const MISSING = `[...${BLOCK('Passport')}.querySelectorAll('[data-attachment]')].map((c) => c.ariaDisabled === 'true')`;
          equal(await page.evaluate(MISSING), [false, false], 'the missing ones');
          rmSync(file('Papers/lease.pdf'));
          await page.evaluate(`window.dispatchEvent(new Event('focus'))`); // back from Finder
          await page.until(`JSON.stringify(${MISSING}) === '[false,true]'`, 'the lease missing');
          equal(
            await tooltip(
              page,
              `${BLOCK('Passport')}.querySelector('[data-attachment="lease.pdf"]')`,
            ),
            'No file called “lease.pdf”',
            'its tooltip',
          );
          // By its menu, then by Backspace; the file stays, and undo puts each back.
          await menu(
            `${BLOCK('Passport')}.querySelector('[data-attachment="lease.pdf"]')`,
            'Remove attachment',
          );
          await chips('Passport', ['photo.png']);
          await page.evaluate(`${BLOCK('Passport')}.querySelector('[data-attachment]').focus()`);
          await page.press('Backspace', 8);
          await chips('Passport', []);
          await eventually(() => onDisk('Passport').attachments === undefined, 'none on disk');
          equal(existsSync(file('.attachment/photo.png')), true, 'the photo’s file');
          await undo();
          await chips('Passport', ['photo.png']);
          await undo();
          await chips('Passport', ['photo.png', 'lease.pdf']);
        },
      );
      await t.check(
        'files chosen while the Todo is moved go to it, and the palette adds and removes an Attachment',
        async () => {
          // The dialog open until its answer is written, by a pipe in its place.
          unanswered();
          await focusTask('Boxes');
          await paletteRun(page, 'Add Attachment');
          await sleep(300);
          renameSync(file(move), file(`Home/${move}`));
          await showing(`Home/${move}`);
          writeFileSync(choose, JSON.stringify([join(support, 'outside/photo.png')]), {
            flag: 'r+',
          });
          await chips('Boxes', ['photo 1.png']);
          await eventually(
            () =>
              equalTo(
                disk(`Home/${move}`).tasks.find((one) => one.title === 'Boxes')!.attachments,
                ['photo 1.png'],
              ),
            'its name on disk',
          );
          rmSync(choose);
          renameSync(file(`Home/${move}`), file(move));
          await showing(move);
          await page.evaluate(`${BLOCK('Boxes')}.querySelector('[data-attachment]').focus()`);
          await paletteRun(page, 'Remove Attachment');
          await chips('Boxes', []);
          await page.until(`${FOCUSED} === 'Boxes'`, 'the cursor in its Task');
          await eventually(() => onDisk('Boxes').attachments === undefined, 'none on disk');
          equal(existsSync(file('.attachment/photo 1.png')), true, 'its file');
          rmSync(file('.attachment/photo 1.png'));
        },
      );
      await t.check(
        'files chosen for a Todo closed meanwhile, or a Task completed, leave no copy behind',
        async () => {
          const photo = join(support, 'outside/photo.png');
          const answer = () =>
            writeFileSync(choose, JSON.stringify([photo, file('.attachment/photo.png')]), {
              flag: 'r+',
            });
          const said = `${NOTICE}.includes('Couldn’t attach “photo 1.png”, “photo.png”')`;
          const kept = () => {
            equal(existsSync(file('.attachment/photo 1.png')), false, 'the copy');
            equal(read(notebook, '.attachment/photo.png'), 'a photo', 'the one in the Notebook');
            equal(readFileSync(photo, 'utf8'), 'a photo', 'the original');
          };
          unanswered();
          await focusTask('Boxes');
          await paletteRun(page, 'Add Attachment');
          await sleep(300);
          renameSync(file(move), join(support, move));
          await showing(null);
          answer();
          await page.until(said, 'the refusal once it is closed');
          kept();
          renameSync(join(support, move), file(move));
          await explorer(page);
          await page.until(`${ROWS('Explorer')}.includes('${move}')`, 'its row again');
          await openToEdit(move);
          await page.until(`!${said}`, 'the notice gone', 8000);
          await focusTask('Boxes');
          await paletteRun(page, 'Add Attachment');
          await sleep(300);
          await page.evaluate(`document.querySelector('[aria-label="Complete Boxes"]').click()`);
          await open(['Passport', 'Water']);
          answer();
          await page.until(said, 'the refusal once it is completed');
          kept();
          rmSync(choose);
          await undo();
          await open(['Passport', 'Boxes', 'Water']);
        },
      );
      await t.check(
        'files chosen for a page that reloads first leave no copy behind, and those a Task took stay',
        async () => {
          const photo = JSON.stringify([join(support, 'outside/photo.png')]);
          const copy = file('.attachment/photo 1.png');
          const reload = async () => {
            await page.evaluate(`window.before = true; location.reload()`);
            await page.until(
              `!window.before && ${ROWS('Explorer')}.includes('${move}')`,
              'its row again',
            );
            await openToEdit(move);
            await open(['Passport', 'Boxes', 'Water']);
          };
          unanswered();
          await focusTask('Boxes');
          await paletteRun(page, 'Add Attachment');
          await sleep(300);
          await reload();
          writeFileSync(choose, photo, { flag: 'r+' });
          await sleep(700); // time enough for a copy to be made
          equal(existsSync(copy), false, 'the copy');
          rmSync(choose);
          answered(photo);
          // A reloaded page no one has clicked in hears no field take the focus while another app is in front.
          await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
          await focusTask('Boxes');
          await paletteRun(page, 'Add Attachment');
          await chips('Boxes', ['photo 1.png']);
          await eventually(
            () => equalTo(onDisk('Boxes').attachments, ['photo 1.png']),
            'its name on disk',
          );
          await reload();
          await chips('Boxes', ['photo 1.png']);
          equal(existsSync(copy), true, 'the file a Task took');
          await page.evaluate(`${BLOCK('Boxes')}.querySelector('[data-attachment]').focus()`);
          await paletteRun(page, 'Remove Attachment');
          await chips('Boxes', []);
          await page.send('Emulation.setFocusEmulationEnabled', { enabled: false });
          await eventually(() => onDisk('Boxes').attachments === undefined, 'none on disk');
          rmSync(copy);
          rmSync(choose);
        },
      );
      await t.check(
        'a file a Task took as the page was already reloading stays, and one no Task took goes',
        async () => {
          const copy = file('.attachment/photo 1.png');
          answered(JSON.stringify([join(support, 'outside/photo.png')]));
          /** Reloads with a copy just made; `last` is what the page does as it goes, the reload under way by then. */
          const reload = async (last: string) => {
            await page.evaluate(
              `window.neuron.chooseAttachments('${move}').then(({ id }) => {
                window.before = true;
                addEventListener('pagehide', () => { ${last} });
              })`,
            );
            equal(existsSync(copy), true, 'the copy made');
            await page.evaluate('location.reload()');
            await page.until(
              `!window.before && ${ROWS('Explorer')}.includes('${move}')`,
              'its row again',
            );
          };
          await reload('void window.neuron.settleAttachments(id, true)');
          await sleep(300); // time enough for it to be deleted
          equal(existsSync(copy), true, 'the file a Task took');
          rmSync(copy);
          await reload('');
          await eventually(() => !existsSync(copy), 'the copy no Task took gone');
          rmSync(choose);
          await openToEdit(move);
          await open(['Passport', 'Boxes', 'Water']);
        },
      );
      await t.check(
        'completing a Task leaves its Subtasks as they are, where nothing can change them',
        async () => {
          await page.evaluate(`document.querySelector('[aria-label="Complete Boxes"]').click()`);
          await open(['Passport', 'Water']);
          await eventually(() => onDisk('Boxes').completed !== undefined, 'it completed on disk');
          await saved('Boxes', ['Large', 'Kept ✓']);
          if (!(await page.evaluate(`!!${BLOCK('Boxes')}`)))
            await page.evaluate(
              `[...${LIST}.querySelectorAll('button')].find((b) => b.textContent.startsWith('Completed')).click()`,
            );
          await subtasks('Boxes', ['Large', 'Kept ✓']);
          equal(
            await page.evaluate(
              `[...${BLOCK('Boxes')}.querySelectorAll('[data-subtask] [role=checkbox]')].every((b) => b.disabled)`,
            ),
            true,
            'its Subtasks’ checkboxes off',
          );
          await undo();
          await open(['Passport', 'Boxes', 'Water']);
          // An Embed shows the Tasks alone.
          await saved('Boxes', ['Large', 'Kept ✓']);
          writeFileSync(file('Moves.md'), 'The move\n\n![[Move.todo]]\n');
          await explorer(page);
          await page.until(`${ROWS('Explorer')}.includes('Moves.md')`, 'the row of a Note');
          await openInExplorer(page, 'Moves.md');
          await page.until(
            `document.querySelector('.editor .md-todo-embed')?.textContent.includes('Boxes')`,
            'the Embed',
          );
          equal(
            await page.evaluate(
              `['Large', 'Kept', 'photo.png'].some((w) => document.querySelector('.editor .md-todo-embed').textContent.includes(w))`,
            ),
            false,
            'a Subtask or an Attachment in the Embed',
          );
          await away();
          rmSync(file('Moves.md'));
          await openToEdit(move);
          await open(['Passport', 'Boxes', 'Water']);
        },
      );
      await t.check(
        'Search finds a Subtask and an Attachment, and the Peek and the Archive show them read-only',
        async () => {
          await eventually(() => onDisk('Passport').attachments?.length === 2, 'both on disk');
          for (const query of ['fern', 'photo.png']) {
            equal(
              await searchUntil(page, query, (h) => h.length === 1, 'the Todo'),
              ['Move'],
              `the results for ${query}`,
            );
            await page.until(
              `['Fern', 'photo.png'].every((w) => document.querySelector('.search-peek')?.textContent.includes(w))`,
              'the Peek of both',
            );
          }
          await closeSearch(page);
          await showing(move);
          await sleep(1100); // every save done
          await paletteRun(page, 'Archive');
          await page.until(`${NOTICE}.includes('Archived Move')`, 'the Archived line');
          await place(page, 'Archive');
          await select(page, [`.archive/${move}`], 'Archive');
          await page.key('Enter');
          await showing(`.archive/${move}`);
          await page.until(`${LIST}.querySelector('[data-attachment]')`, 'its Attachments');
          equal(
            await page.evaluate(
              `[${LIST}.querySelectorAll('textarea:not(.note-title), button[aria-label^=More], button[aria-label^=Move]').length, [...${LIST}.querySelectorAll('[role=checkbox]')].every((b) => b.disabled), [...${LIST}.querySelectorAll('[data-attachment]')].map((c) => c.textContent), [...${LIST}.querySelectorAll('[data-subtask]')].map((s) => s.textContent)]`,
            ),
            [0, true, ['photo.png', 'lease.pdf'], ['Large', 'Kept', 'Fern', 'Palm']],
            'what can change, the checkboxes, the chips and the Subtasks',
          );
          // A chip there keeps its file: Backspace does nothing.
          await page.evaluate(`${LIST}.querySelector('[data-attachment]').focus()`);
          await page.press('Backspace', 8);
          await sleep(200);
          equal(
            await page.evaluate(`${LIST}.querySelectorAll('[data-attachment]').length`),
            2,
            'the chips after Backspace',
          );
          await page.evaluate(`document.activeElement.blur()`);
          await page.key('Escape');
          await explorer(page);
        },
      );
      await t.check('an Open todo is a Tab again after a relaunch, with its Tasks', async () => {
        await openToEdit(chores);
        const tabs = await page.evaluate<string[]>(TABS);
        // What "Add a task" holds is saved as a Task on the way out.
        await page.evaluate(`${ADD}.focus()`);
        await page.type('Typed at the end');
        const before = written(chores)!;
        await app.quit();
        equal(written(chores), ['Typed at the end', ...before], 'the Tasks on disk');
        app = await launch({ notebook, support, env });
        ({ page } = app);
        await page.until(
          `JSON.stringify(${TABS}) === ${JSON.stringify(JSON.stringify(tabs))}`,
          'the Tabs',
        );
        await page.key('1', { meta: true });
        await page.until(`${TABS}.length && ${SHOWING}?.endsWith('.todo')`, 'a Todo showing');
      });
      await t.check('a file no Task took when Neuron quits leaves no copy behind', async () => {
        answered(JSON.stringify([join(support, 'outside/photo.png')]));
        await page.evaluate(`window.neuron.chooseAttachments('${chores}').then(() => {})`);
        equal(existsSync(file('.attachment/photo 1.png')), true, 'the copy made');
        await app.quit();
        equal(existsSync(file('.attachment/photo 1.png')), false, 'the copy');
        equal(read(notebook, '.attachment/photo.png'), 'a photo', 'the one a Task has');
      });
    } finally {
      await app.quit();
    }
  },
};

const explorerHeader: Scenario = {
  name: 'Explorer header',
  async run(t) {
    const files: Record<string, string> = { 'A/B/Deep.md': 'deep\n', 'A/In.md': 'in\n' };
    // Enough rows to scroll.
    for (let i = 0; i < 60; i++) files[`Note ${i}.md`] = 'text\n';
    const labels = `[...document.querySelectorAll('[role=toolbar][aria-label=Explorer] button')].map((b) => b.getAttribute('aria-label'))`;
    const closed = ['New Note in A', 'New Folder', 'Expand all Folders'];
    const open = ['New Note in A', 'New Folder', 'Collapse all Folders'];
    // A mouse's scrollbars take room beside the list; a trackpad's lie over it.
    for (const bars of ['Always', 'WhenScrolling']) {
      const { notebook, support } = await notebookOf(files);
      const app = await launch({ notebook, support, args: ['-AppleShowScrollBars', bars] });
      const { page } = app;
      try {
        await t.check(`New Note sits over the first row’s icon, scrollbars ${bars}`, async () => {
          const [bar, header, row] = await page.until<number[]>(
            `(() => {
              const middle = (e) => { const r = e.getBoundingClientRect(); return r.left + r.width / 2; };
              const tree = document.querySelector('${TREE('Explorer')}');
              return [tree.offsetWidth - tree.clientWidth, middle(document.querySelector('[role=toolbar][aria-label=Explorer] svg')), middle(tree.querySelector('[role=treeitem] svg'))];
            })()`,
          );
          equal(bar! > 0, bars === 'Always', 'a scrollbar that takes room');
          equal(header, row, 'the middle of New Note’s icon');
        });
        if (bars === 'WhenScrolling') continue;
        await t.check('its third icon expands all, then collapses all', async () => {
          await explorer(page);
          equal(await page.evaluate(labels), closed, 'the icons');
          await page.click('[aria-label="Expand all Folders"]');
          await page.until(`${ROWS('Explorer')}.includes('A/B/Deep.md')`, 'every Folder unfolded');
          equal(await page.evaluate(labels), open, 'the icons once unfolded');
          await page.click('[aria-label="Collapse all Folders"]');
          await page.until(`!${ROWS('Explorer')}.includes('A/B')`, 'every Folder folded');
          equal(await page.evaluate(labels), closed, 'the icons once folded');
        });
        await t.check('it collapses once one Folder is unfolded, and says so', async () => {
          await page.click(`${TREE('Explorer')} [data-path=A]`);
          await page.until(`${ROWS('Explorer')}.includes('A/B')`, 'A unfolded');
          equal(
            await tooltip(page, `document.querySelector('[aria-label="Collapse all Folders"]')`),
            'Collapse all Folders',
            'its tooltip',
          );
        });
        await t.check('the palette keeps both Commands', async () => {
          await paletteRun(page, 'Expand all Folders');
          await page.until(`${ROWS('Explorer')}.includes('A/B/Deep.md')`, 'every Folder unfolded');
          await paletteRun(page, 'Collapse all Folders');
          await page.until(`!${ROWS('Explorer')}.includes('A/B')`, 'every Folder folded');
        });
      } finally {
        await app.quit();
      }
    }
  },
};

const tabListHeading: Scenario = {
  name: 'Tab list heading',
  async run(t) {
    const titles = Array.from({ length: 40 }, (_, i) => `Page ${i + 1}`);
    const { notebook, support } = await notebookOf({
      ...Object.fromEntries(titles.map((title) => [`${title}.md`, `${title}\n`])),
      '.neuron/settings.json': JSON.stringify({ maxTabs: titles.length }),
    });
    const app = await launch({ notebook, support });
    const { page } = app;
    const LIST = `document.querySelector('nav[aria-label="Left sidebar"] ol')`;
    const HEADING = `document.querySelector('nav[aria-label="Left sidebar"] > h2')`;
    /** What stands right under the heading. */
    const UNDER = `${HEADING}.nextElementSibling`;
    const top = () => page.evaluate<number>(`${HEADING}.getBoundingClientRect().top`);
    try {
      await t.check('with no Tab open, "Nothing open" stands under "Tabs"', async () => {
        await page.press('ArrowLeft', 37, { meta: true, alt: true });
        await page.until(SIDEBAR_SHOWN, 'the Left sidebar shown');
        equal(await page.evaluate(TABS), [], 'the Tabs');
        equal(
          await page.evaluate(`[${HEADING}.tagName, ${HEADING}.textContent]`),
          ['H2', 'Tabs'],
          'the heading',
        );
        equal(await page.evaluate(`${UNDER}.textContent`), 'Nothing open', 'the line under it');
      });
      await t.check(
        'in the smallest window both keep to one whole line inside the Left sidebar',
        async () => {
          const [width, height, base] = await page.evaluate<[number, number, number]>(
            '[outerWidth, outerHeight, devicePixelRatio]',
          );
          resize(app.pid, 720, 400);
          const wrong: string[] = [];
          for (const zoom of [170, 200]) {
            await zoomTo(page, zoom, base);
            wrong.push(
              ...(await page.evaluate<string[]>(`[${HEADING}, ${UNDER}].flatMap((el) => {
              const text = document.createRange();
              text.selectNodeContents(el);
              const { height, right } = text.getBoundingClientRect();
              const edge = el.closest('nav').getBoundingClientRect().right;
              const spills = right > edge && getComputedStyle(el).overflowX === 'visible';
              const wraps = height > 1.5 * parseFloat(getComputedStyle(el).lineHeight);
              const cut = el.scrollHeight > el.clientHeight;
              const how = [wraps && 'wraps', spills && 'spills', cut && 'is cut short'].filter(Boolean);
              return how.length ? ['Zoom ${zoom}: ' + el.textContent + ' ' + how.join(', ')] : [];
            })`)),
              ...(await page.evaluate<string[]>(`(() => {
              const nav = ${HEADING}.closest('nav');
              const trash = [...nav.querySelectorAll('button')].at(-1).getBoundingClientRect().bottom;
              return trash > nav.getBoundingClientRect().bottom ? ['Zoom ${zoom}: Trash spills'] : [];
            })()`)),
            );
          }
          await zoomTo(page, 100, base);
          resize(app.pid, width, height);
          equal(wrong, [], 'out of place');
        },
      );
      await t.check('it stays above the Tabs while they scroll', async () => {
        const before = await top();
        for (const title of titles) await openByPalette(page, title, `${title}.md`);
        equal(
          await page.evaluate<boolean>(
            `${UNDER} === ${LIST} && document.getElementById(${LIST}.getAttribute('aria-labelledby')) === ${HEADING}`,
          ),
          true,
          'the list in place of the line, named by the heading',
        );
        await page.evaluate(`${LIST}.scrollTop = ${LIST}.scrollHeight`);
        equal(await page.evaluate<boolean>(`${LIST}.scrollTop > 0`), true, 'the Tabs scrolled');
        equal(await top(), before, 'the heading’s top');
        equal(
          await page.evaluate<boolean>(
            `${HEADING}.getBoundingClientRect().bottom <= ${LIST}.getBoundingClientRect().top`,
          ),
          true,
          'the heading above the list',
        );
      });
      await t.check('a click on it leaves the cursor in the Note', async () => {
        await page.evaluate(`${VIEW}.focus()`);
        equal(await page.evaluate<boolean>(`${VIEW}.hasFocus`), true, 'the Editor focused before');
        const at = await page.evaluate<{ x: number; y: number }>(
          `(() => { const r = ${HEADING}.getBoundingClientRect(); return { x: r.x + 15, y: r.y + r.height / 2 }; })()`,
        );
        await clickAt(page, at.x, at.y);
        equal(await page.evaluate<boolean>(`${VIEW}.hasFocus`), true, 'the Editor still focused');
      });
      await t.check('the last Tab closed, "Nothing open" is back', async () => {
        const CLOSE = `document.querySelector('nav[aria-label="Left sidebar"] li button[aria-label^="Close "]')`;
        for (let left = titles.length; left > 0; left--) {
          await page.evaluate(`${CLOSE}.click()`);
          await page.until(`${TABS}.length === ${left - 1}`, `${left - 1} Tabs`);
        }
        await page.until(`${UNDER}.textContent === 'Nothing open'`, 'the line under the heading');
      });
    } finally {
      await app.quit();
    }
  },
};

const RIGHT_SIDEBAR = 'aside[aria-label="Right sidebar"]';
const RIGHT_PANEL = `document.querySelector('${RIGHT_SIDEBAR}')`;
const RIGHT_ICON = `document.querySelector('[aria-label="Show / hide Right sidebar"]')`;
const AVATAR = `document.querySelector('[role=img][aria-label^="Notebook "]')`;

const sidebarScenario: Scenario = {
  name: 'Left sidebar',
  async run(t) {
    const { notebook, support } = await notebookOf({
      'Note.md': 'note\n',
      'Sketch.excalidraw': JSON.stringify({
        type: 'excalidraw',
        version: 2,
        source: '',
        elements: [],
        appState: {},
        files: {},
      }),
    });
    const app = await launch({ notebook, support });
    const { page } = app;
    const settingsFile = join(notebook, '.neuron/settings.json');
    const saved = () => JSON.parse(readFileSync(settingsFile, 'utf8')) as { pinTabs?: boolean };
    const PIN = `document.querySelector('[aria-label="Show / hide Left sidebar"]')`;
    const HIDDEN = `!(${SIDEBAR_SHOWN})`;
    const PINNED = `${PIN}.getAttribute('aria-pressed') === 'true'`;
    try {
      const pin = await page.evaluate<{ x: number; y: number }>(
        `(() => { const r = ${PIN}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
      );
      const move = (x: number, y: number) => mouse(page, 'mouseMoved', x, y, 0);
      const click = () => clickAt(page, pin.x, pin.y);
      /** Shown, with the pointer resting on the list, `x` from the window's left. */
      const pinnedUnderPointer = async (x = 100) => {
        await move(600, 300);
        if (!(await page.evaluate<boolean>(PINNED))) await click();
        await page.until(`${PINNED} && ${SIDEBAR_SHOWN}`, 'the Left sidebar shown');
        await move(x, 200);
      };
      /** Hidden, and still so once anything the pointer set off has had time to show it. */
      const gone = async () => {
        await page.until(`!(${PINNED})`, 'the icon unlit');
        await page.until(HIDDEN, 'the Left sidebar hidden');
        await sleep(500);
        equal(await page.evaluate<boolean>(HIDDEN), true, 'the Left sidebar still hidden');
      };
      await t.check(
        'its icon hides it when the pointer came to the icon over the list',
        async () => {
          await pinnedUnderPointer();
          await click();
          await gone();
        },
      );
      await t.check(
        'its icon shows and hides it again with the pointer left on the icon',
        async () => {
          await click();
          await page.until(`${PINNED} && ${SIDEBAR_SHOWN}`, 'the Left sidebar shown');
          await click();
          await gone();
        },
      );
      await t.check('two quick clicks on its icon show and hide it', async () => {
        await move(pin.x, pin.y);
        // In one go, so the second is sure to come before the first is saved, as a fast hand's can.
        await page.evaluate(`(() => {
          const pin = ${PIN};
          window.net.pins = [];
          new MutationObserver(() => window.net.pins.push(pin.getAttribute('aria-pressed')))
            .observe(pin, { attributeFilter: ['aria-pressed'] });
          pin.click();
          pin.click();
        })()`);
        await sleep(500);
        await gone();
        equal(await page.evaluate(`window.net.pins`), ['true', 'false'], 'shown, then hidden');
        equal(saved().pinTabs, false, 'pinTabs in the settings file');
      });
      await t.check('the palette Command hides it under the pointer', async () => {
        await pinnedUnderPointer();
        await paletteRun(page, 'Show / hide Left sidebar');
        await gone();
      });
      await t.check('hidden in the settings file, it hides under the pointer', async () => {
        await pinnedUnderPointer();
        await eventually(() => saved().pinTabs === true, 'pinTabs in the settings file');
        writeFileSync(settingsFile, JSON.stringify({ ...saved(), pinTabs: false }, null, 2));
        await gone();
      });
      // The list's leftmost pixels lie over the strip at the window's left edge that calls it up.
      await t.check('hidden with the pointer on its left border, it stays hidden', async () => {
        // The strip hears the pointer only once it moves again.
        const nudged = async () => {
          await move(6, 201);
          await sleep(500);
          equal(await page.evaluate<boolean>(HIDDEN), true, 'hidden after the pointer moved');
        };
        await pinnedUnderPointer(6);
        await eventually(() => saved().pinTabs === true, 'pinTabs in the settings file');
        writeFileSync(settingsFile, JSON.stringify({ ...saved(), pinTabs: false }, null, 2));
        await gone();
        await nudged();
        await pinnedUnderPointer(6);
        await paletteRun(page, 'Show / hide Left sidebar');
        await gone();
        await nudged();
      });
      const hidden = async (what: string) =>
        equal(await page.evaluate<boolean>(HIDDEN), true, what);
      /** ⌥⌘←, through the window's input. */
      const shortcut = () => page.press('ArrowLeft', 37, { meta: true, alt: true });
      await t.check(
        '⌥⌘← shows and hides it, in the Explorer and with the cursor in a Note',
        async () => {
          await move(600, 300);
          await explorer(page);
          await shortcut();
          await page.until(`${PINNED} && ${SIDEBAR_SHOWN}`, 'the Left sidebar shown');
          await shortcut();
          await gone();
          await openByPalette(page, 'Note', 'Note.md');
          await page.evaluate(`${VIEW}.focus(), ${VIEW}.dispatch({ selection: { anchor: 4 } })`);
          await shortcut();
          await page.until(`${PINNED} && ${SIDEBAR_SHOWN}`, 'the Left sidebar shown');
          equal(
            await page.evaluate(`${VIEW}.state.selection.main.toJSON()`),
            { anchor: 4, head: 4 },
            'the cursor',
          );
          await shortcut();
          await gone();
          await page.press('ArrowLeft', 37, { meta: true, shift: true });
          equal(
            await page.evaluate(`${VIEW}.state.selection.main.head`),
            0,
            '⇧⌘← selects to the line’s start',
          );
          await hidden('hidden after ⇧⌘←');
        },
      );
      await t.check('⌥⌘← works on the Drawing board', async () => {
        await openByPalette(page, 'Sketch', 'Sketch.excalidraw');
        await page.until(`document.querySelector('[data-drawing] canvas')`, 'the board');
        await shortcut();
        await page.until(`${PINNED} && ${SIDEBAR_SHOWN}`, 'the Left sidebar shown');
        await shortcut();
        await gone();
        await openByPalette(page, 'Note', 'Note.md');
      });
      await t.check(
        'holding ⌘ shows the Shortcut hints and not a hidden Left sidebar',
        async () => {
          const hint = `[...document.querySelectorAll('[data-icon] kbd')].map((k) => k.textContent).join()`;
          const hold = (type: string) =>
            page.send('Input.dispatchKeyEvent', {
              type,
              key: 'Meta',
              code: 'MetaLeft',
              windowsVirtualKeyCode: 91,
              modifiers: type === 'keyDown' ? 4 : 0,
            });
          await hold('keyDown');
          await page.until(`${hint}.includes('⇧⌘E')`, 'the Launchbar’s hints');
          await sleep(500);
          await hidden('hidden during the hold');
          await hold('keyUp');
          await page.until(`${hint} === ''`, 'the hints gone');
          await shortcut();
          await page.until(SIDEBAR_SHOWN, 'the Left sidebar shown');
          await hold('keyDown');
          await page.until(
            `document.querySelector('nav[aria-label="Left sidebar"]').textContent.includes('⌘1')`,
            'the Tabs’ hints',
          );
          await hold('keyUp');
          await shortcut();
          await gone();
        },
      );
      await t.check(
        'the left edge still calls it up, and the pointer on its icon keeps it',
        async () => {
          await move(600, 300);
          await move(2, 300);
          await page.until(SIDEBAR_SHOWN, 'the Left sidebar called up');
          await move(pin.x, pin.y);
          await sleep(500);
          equal(await page.evaluate<boolean>(SIDEBAR_SHOWN), true, 'the Left sidebar kept shown');
          await move(600, 300);
          await page.until(HIDDEN, 'the Left sidebar hidden once the pointer left');
        },
      );
      await t.check(
        'nothing in the Launchbar runs under its neighbours, at any Zoom in the narrowest window',
        async () => {
          const [width, height] = await page.evaluate<number[]>('[outerWidth, outerHeight]');
          const base = await page.evaluate<number>('devicePixelRatio');
          await page.evaluate(`window.resizeTo(720, ${height})`);
          const wrong: string[] = [];
          for (let zoom = 50; zoom <= 200; zoom += 10) {
            await zoomTo(page, zoom, base);
            wrong.push(
              ...(await page.evaluate<string[]>(
                `(() => {
                  const boxes = [${PIN}, ...document.querySelectorAll('header button'), ${RIGHT_ICON}, ${AVATAR}]
                    .map((el) => ({ name: el.ariaLabel, r: el.getBoundingClientRect() }))
                    .sort((a, b) => a.r.left - b.r.left);
                  return boxes.slice(1).flatMap(({ name, r }, i) => boxes[i].r.right > r.left + 1 ? [\`Zoom ${zoom}: \${boxes[i].name} over \${name}\`] : []);
                })()`,
              )),
            );
          }
          await zoomTo(page, 100, base);
          await page.evaluate(`window.resizeTo(${width}, ${height})`);
          equal(wrong, [], 'what overlaps');
        },
      );
    } finally {
      await app.quit();
    }
  },
};

const rightSidebarScenario: Scenario = {
  name: 'Right sidebar',
  async run(t) {
    const { notebook, support } = await notebookOf({
      'Note.md': 'note\n',
      'Sketch.excalidraw': DRAWING,
      '.neuron/settings.json': JSON.stringify({ avatar: '🌱' }),
    });
    let app = await launch({ notebook, support });
    let { page } = app;
    type Saved = {
      showRightSidebar?: boolean;
      rightSidebarWidth?: number;
      pinTabs?: boolean;
      shortcuts?: Record<string, string>;
    };
    const settingsFile = join(notebook, '.neuron/settings.json');
    const saved = () => JSON.parse(readFileSync(settingsFile, 'utf8')) as Saved;
    const LEFT = `document.querySelector('nav[aria-label="Left sidebar"]')`;
    const ON_SCREEN = `!${RIGHT_PANEL}.classList.contains('opacity-0')`;
    const HIDDEN = `!(${ON_SCREEN})`;
    const FLOATING = `${ON_SCREEN} && ${RIGHT_PANEL}.classList.contains('shadow-float')`;
    const SHOWN = `${ON_SCREEN} && !${RIGHT_PANEL}.classList.contains('shadow-float')`;
    const ROW = `[...${RIGHT_PANEL}.querySelectorAll('button')].find((b) => b.textContent === 'Settings')`;
    type Box = { left: number; right: number; top: number; bottom: number };
    const box = (element: string) =>
      page.evaluate<Box>(
        `(() => { const { left, right, top, bottom } = ${element}.getBoundingClientRect(); return { left, right, top, bottom }; })()`,
      );
    const middle = async (element: string) => {
      const { left, right, top, bottom } = await box(element);
      return [(left + right) / 2, (top + bottom) / 2] as const;
    };
    const move = (x: number, y: number) => mouse(page, 'mouseMoved', x, y, 0);
    const wide = () => page.evaluate<number>('innerWidth');
    const clickIcon = async () => clickAt(page, ...(await middle(RIGHT_ICON)));
    const corner = async () => [await box(RIGHT_ICON), await box(AVATAR)];
    const save = (changes: object) =>
      page.evaluate(`window.neuron.saveSettings(${JSON.stringify(changes)}).then(() => undefined)`);
    /** Hidden, and still so once anything the pointer set off has had time to show it. */
    const gone = async () => {
      await page.until(HIDDEN, 'the Right sidebar hidden');
      await sleep(500);
      equal(await page.evaluate<boolean>(HIDDEN), true, 'the Right sidebar still hidden');
    };
    /** ⌥⌘→, through the window's input. */
    const shortcut = () => page.press('ArrowRight', 39, { meta: true, alt: true });
    try {
      await t.check(
        'hidden at first, its icon shows it in its own column and hides it again, the corner on the same pixels',
        async () => {
          equal(await page.evaluate<boolean>(HIDDEN), true, 'hidden in an existing Notebook');
          const width = await wide();
          const at = await corner();
          equal((await box('document.querySelector("main")')).right, width, 'the Panes’ end');
          await clickIcon();
          await page.until(SHOWN, 'the Right sidebar shown');
          equal((await box('document.querySelector("main")')).right, width - 266, 'the Panes’ end');
          const { left, right } = await box(RIGHT_PANEL);
          equal([left, right], [width - 262, width - 4], 'the panel’s edges');
          equal(await corner(), at, 'the corner while shown');
          await eventually(() => saved().showRightSidebar === true, 'the Setting');
          // The pointer is over the panel still: a second click undoes the first.
          await clickIcon();
          await gone();
          await eventually(() => saved().showRightSidebar === false, 'the Setting');
          await move(width - 2, 300);
          await page.until(FLOATING, 'the Right sidebar floating');
          equal(await corner(), at, 'the corner while it floats');
          await move(400, 300);
          await gone();
        },
      );
      await t.check(
        'the right edge floats it over the Panes, the corner keeps it, and it lingers 300 ms',
        async () => {
          const width = await wide();
          await move(400, 300);
          await move(width - 2, 300);
          await page.until(FLOATING, 'the Right sidebar floating');
          equal((await box('document.querySelector("main")')).right, width, 'the Panes stay');
          await move(width - 100, 300);
          await move(...(await middle(AVATAR)));
          await sleep(500);
          equal(await page.evaluate<boolean>(FLOATING), true, 'kept by the pointer on the Avatar');
          await page.evaluate(`void (window.net.lingered = new Promise((done) => {
            const panel = ${RIGHT_PANEL};
            let left = 0;
            document.addEventListener('mouseout', () => (left = performance.now()), { capture: true, once: true });
            new MutationObserver((_, seen) => {
              if (!panel.classList.contains('opacity-0')) return;
              seen.disconnect();
              done(performance.now() - left);
            }).observe(panel, { attributeFilter: ['class'] });
          }))`);
          await move(400, 300);
          const ms = await page.evaluate<number>('window.net.lingered');
          if (ms < 290 || ms > 600) throw new Error(`it lingered ${ms.toFixed(0)} ms, not 300`);
        },
      );
      await t.check('text selected to the right edge does not call it up', async () => {
        await openByPalette(page, 'Note', 'Note.md');
        const width = await wide();
        await press(page, 500, 400, width - 2, 400);
        await sleep(300);
        equal(await page.evaluate<boolean>(HIDDEN), true, 'hidden during the drag');
        await mouse(page, 'mouseReleased', width - 2, 400, 0);
        await move(400, 300);
        await gone();
      });
      await t.check(
        '⌥⌘→ and the palette show and hide it, with the cursor kept in a Note, and it can be rebound',
        async () => {
          await explorer(page);
          await shortcut();
          await page.until(SHOWN, 'the Right sidebar shown');
          await shortcut();
          await gone();
          await openByPalette(page, 'Note', 'Note.md');
          await page.evaluate(`${VIEW}.focus(), ${VIEW}.dispatch({ selection: { anchor: 4 } })`);
          await shortcut();
          await page.until(SHOWN, 'the Right sidebar shown');
          equal(await page.evaluate(`${VIEW}.hasFocus`), true, 'the Note focused');
          await clickAt(page, (await box(RIGHT_PANEL)).left + 60, 300);
          equal(await page.evaluate(`${VIEW}.hasFocus`), true, 'the Note focused after a click');
          equal(
            await page.evaluate(`${VIEW}.state.selection.main.toJSON()`),
            { anchor: 4, head: 4 },
            'the cursor',
          );
          await paletteRun(page, 'Show / hide Right sidebar');
          await gone();
          await save({ shortcuts: { 'Show / hide Right sidebar': 'Mod+Alt+R' } });
          await sleep(200);
          await page.key('r', { meta: true, alt: true });
          await page.until(SHOWN, 'the Right sidebar shown by its new Shortcut');
          await page.key('r', { meta: true, alt: true });
          await gone();
          await save({ shortcuts: {} });
        },
      );
      await t.check('the Drawing board ends where it starts', async () => {
        await openByPalette(page, 'Sketch', 'Sketch.excalidraw');
        await page.until(`document.querySelector('[data-drawing] canvas')`, 'the board');
        await shortcut();
        await page.until(SHOWN, 'the Right sidebar shown');
        const width = await wide();
        await page.until(
          `[...document.querySelectorAll('[data-drawing], [data-drawing] canvas')].every((e) => Math.abs(e.getBoundingClientRect().right - ${width - 266}) < 1)`,
          'the board and its canvas narrower',
        );
        await shortcut();
        await gone();
        await openByPalette(page, 'Note', 'Note.md');
      });
      await t.check('its left edge sets its width, 240px to 400px, and is reset', async () => {
        await shortcut();
        await page.until(SHOWN, 'the Right sidebar shown');
        const inner = `${RIGHT_PANEL}.clientWidth - 16`;
        const drag = async (by: number) => {
          const { left } = await box(RIGHT_PANEL);
          await press(page, left, 300, left + by, 300);
          await mouse(page, 'mouseReleased', left + by, 300, 0);
        };
        await drag(-60);
        await page.until(`${inner} === 300`, '300px wide');
        await eventually(() => saved().rightSidebarWidth === 300, 'the Setting');
        await drag(-300);
        await eventually(() => saved().rightSidebarWidth === 400, 'no wider than 400px');
        await drag(300);
        await eventually(() => saved().rightSidebarWidth === 240, 'no narrower than 240px');
        await drag(-60);
        await eventually(() => saved().rightSidebarWidth === 300, 'the Setting');
        const { left } = await box(RIGHT_PANEL);
        await clickAt(page, left, 300);
        for (const type of ['mousePressed', 'mouseReleased'])
          await page.send('Input.dispatchMouseEvent', {
            type,
            x: left,
            y: 300,
            button: 'left',
            buttons: type === 'mousePressed' ? 1 : 0,
            clickCount: 2,
          });
        await page.until(`${inner} === 240`, 'the width reset');
        await eventually(() => saved().rightSidebarWidth === 240, 'the Setting');
      });
      await t.check(
        'too narrow for both, the Left sidebar narrows to 180px, then the Right one floats, its Setting kept',
        async () => {
          const [width, height] = await page.evaluate<number[]>('[outerWidth, outerHeight]');
          const at = async (w: number) => {
            await page.evaluate(`window.resizeTo(${w}, ${height})`);
            await page.until(`innerWidth === ${w}`, `a window ${w}px wide`);
            // The page hears of it as it draws its next frame.
            await page.evaluate(
              `new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(1))))`,
            );
            const [left, panes] = [await box(LEFT), await box('document.querySelector("main")')];
            return {
              left: left.right - left.left - 18,
              panes: panes.right - panes.left,
              right: await page.evaluate<boolean>(SHOWN),
            };
          };
          await save({ pinTabs: true });
          await page.until(SIDEBAR_SHOWN, 'the Left sidebar shown');
          await move(500, 300);
          try {
            equal(await at(1100), { left: 240, panes: 568, right: true }, 'at 1100px');
            equal(await at(860), { left: 208, panes: 360, right: true }, 'at 860px');
            equal(await at(832), { left: 180, panes: 360, right: true }, 'at 832px');
            equal(await at(831), { left: 240, panes: 565, right: false }, 'at 831px');
            equal(saved().showRightSidebar, true, 'the Setting');
            await move(829, 300);
            await page.until(FLOATING, 'the Right sidebar called up at the edge');
            await move(500, 300);
            await gone();
            // Its Command shows it over the Panes, where it has no column, before it hides it for good.
            await shortcut();
            await page.until(FLOATING, 'the Right sidebar shown over the Panes');
            equal(saved().showRightSidebar, true, 'the Setting');
            await shortcut();
            await gone();
            equal(saved().showRightSidebar, false, 'the Setting');
            await shortcut();
            await page.until(FLOATING, 'the Right sidebar shown over the Panes again');
            equal(await at(1100), { left: 240, panes: 568, right: true }, 'with room again');
          } finally {
            await page.evaluate(`window.resizeTo(${width}, ${height})`);
          }
        },
      );
      await t.check('a shown sidebar covers no Launchbar icon, at any width or Zoom', async () => {
        const [width, height] = await page.evaluate<number[]>('[outerWidth, outerHeight]');
        const base = await page.evaluate<number>('devicePixelRatio');
        const wrong: string[] = [];
        for (const [pinTabs, showRightSidebar] of [
          [true, true],
          [true, false],
          [false, true],
        ]) {
          // Shown with room for it: one shown without floats in over the Launchbar, as it was asked to.
          await zoomTo(page, 100, base);
          await page.evaluate(`window.resizeTo(1100, ${height})`);
          await page.until('innerWidth === 1100', 'a wide window');
          await save({ pinTabs, showRightSidebar });
          await move(400, 300);
          for (const w of [720, 832, 900])
            for (const zoom of [50, 100, 130, 200]) {
              await page.evaluate(`window.resizeTo(${w}, ${height})`);
              await zoomTo(page, zoom, base);
              const covered = await page.evaluate<string[]>(
                `[...document.querySelectorAll('header button')].filter((b) => { const g = b.querySelector('svg').getBoundingClientRect(); return [g.left + 1, g.right - 1].some((x) => !b.contains(document.elementFromPoint(x, g.top + 8))); }).map((b) => b.ariaLabel)`,
              );
              if (covered.length)
                wrong.push(
                  `${w}px, Zoom ${zoom}, ${pinTabs ? 'Left ' : ''}${showRightSidebar ? 'Right' : ''}: ${covered}`,
                );
            }
        }
        await zoomTo(page, 100, base);
        await page.evaluate(`window.resizeTo(${width}, ${height})`);
        equal(wrong, [], 'what is covered');
      });
      await t.check('the Avatar is a mark: it names the Notebook and takes no click', async () => {
        await save({ pinTabs: false, showRightSidebar: false });
        await gone();
        equal(
          await page.evaluate(`[${AVATAR}.ariaLabel, ${AVATAR}.textContent, ${AVATAR}.tagName]`),
          [`Notebook ${basename(notebook)}`, '🌱', 'SPAN'],
          'the Avatar',
        );
        equal(
          await page.evaluate(`document.querySelector('header').textContent`),
          '',
          'words in the Launchbar',
        );
        const focused = `document.activeElement.className`;
        const before = await page.evaluate(focused);
        await clickAt(page, ...(await middle(AVATAR)));
        equal(await page.evaluate(focused), before, 'focus after a click');
        equal(await page.evaluate<boolean>(HIDDEN), true, 'nothing shown by a click');
        equal(await page.evaluate(`typeof window.neuron.notebookMenu`), 'undefined', 'its menu');
      });
      await t.check(
        'its Settings row opens Settings and is lit while Settings shows in the focused Pane',
        async () => {
          const LIT = `${ROW}.getAttribute('aria-current') === 'page'`;
          await shortcut();
          await page.until(SHOWN, 'the Right sidebar shown');
          equal(await page.evaluate(LIT), false, 'lit before');
          await clickAt(page, ...(await middle(ROW)));
          await page.until(LIT, 'the row lit');
          await page.until(
            `[...document.querySelectorAll('label span')].some((s) => s.textContent === 'Avatar')`,
            'the Settings View',
          );
          await page.key('Escape');
          await page.until(`!(${LIT})`, 'the row unlit');
          await page.evaluate(`${ROW}.focus()`);
          equal(await page.evaluate(`${ROW}.tabIndex`), 0, 'reached with Tab');
          await shortcut();
          await gone();
          equal(await page.evaluate(`${ROW}.tabIndex`), -1, 'out of Tab’s reach while hidden');
          equal(
            await page.evaluate(`${RIGHT_PANEL}.contains(document.activeElement)`),
            false,
            'focus left in a hidden sidebar',
          );
        },
      );
      await t.check('its width and that it is shown are kept over a relaunch', async () => {
        await save({ showRightSidebar: true, rightSidebarWidth: 300 });
        await app.quit();
        app = await launch({ notebook, support });
        page = app.page;
        await page.until(`${SHOWN} && ${RIGHT_PANEL}.clientWidth === 316`, 'shown, 300px wide');
      });
    } finally {
      await app.quit();
    }
  },
};

const scheduledScenario: Scenario = {
  name: 'Scheduled tasks',
  async run(t) {
    /** The day `days` from today, as a Todo's file writes it, at `time` when given. */
    const day = (days: number, time?: string) => {
      const now = new Date();
      const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
      return dayOf(date) + (time ? `T${time}` : '');
    };
    const todo = (tasks: object[], more: object = {}) =>
      `${JSON.stringify({ type: 'neuron-todo', version: 1, ...more, tasks }, null, 2)}\n`;
    const task = (id: string, title: string, due?: string, more: object = {}) => ({
      id,
      title,
      ...(due ? { due } : {}),
      ...more,
      created: '2026-01-05T09:00',
    });
    const LATER = JSON.stringify({
      type: 'neuron-todo',
      version: 2,
      tasks: [{ id: 'l', title: 'Later', due: day(9) }],
    });
    const { notebook, support } = await notebookOf({
      'Note.md': 'note\n',
      'Garden.todo': todo([task('g', 'Potatoes', day(-1)), task('h', 'Mulch')], {
        tags: ['home'],
        bookmark: true,
      }),
      'Home/Errands.todo': todo([
        task('any', 'Any time', day(0)),
        task('late', 'Late', day(0, '23:59')),
        task('books', 'Books', day(3, '10:00')),
      ]),
      'Home/Water.todo': todo([
        task('w', 'Water', day(1, '09:00'), { repeat: { every: 1, unit: 'day' } }),
      ]),
      'Later.todo': LATER,
    });
    const app = await launch({ notebook, support });
    const { page } = app;
    const file = (path: string) => join(notebook, path);
    type Disk = { tags?: string[]; bookmark?: boolean; tasks: Record<string, string>[] };
    const disk = (path: string) => JSON.parse(read(notebook, path)) as Disk;
    /** The Tasks of a Todo's file, a Completed one marked. */
    const written = (path: string) =>
      disk(path).tasks.map((one) => (one.completed ? `${one.title} ✓` : one.title!));
    const LIST = `[...${RIGHT_PANEL}.querySelectorAll('li')].map((row) => row.querySelector('button:not([role])').firstChild.textContent)`;
    const rows = (expected: string[], what = expected.join(', ') || 'nothing') =>
      page.until(
        `JSON.stringify(${LIST}) === ${JSON.stringify(JSON.stringify(expected))}`,
        `the list: ${what}`,
      );
    const heading = (text: string) =>
      page.until(
        `${RIGHT_PANEL}.querySelector('#scheduled-heading').textContent === ${JSON.stringify(text)}`,
        text,
      );
    const CIRCLE = (title: string) =>
      `${RIGHT_PANEL}.querySelector('[aria-label="Complete ${title}"]')`;
    const ROW = (title: string) =>
      `${CIRCLE(title)}.closest('li').querySelector('button:not([role])')`;
    /** A day of the month showing, not one of those either side of it. */
    const DAY = (due: string) =>
      `${RIGHT_PANEL}.querySelector('[data-day="${due}"]:not([data-outside]) button')`;
    const DOTTED = (due: string) => `getComputedStyle(${DAY(due)}, '::after').content !== 'none'`;
    const click = (element: string) => pointAndClick(page, element);
    /** Pages the calendar to the month `due` is in, from the one it shows. */
    const pageTo = async (due: string) => {
      const shown = await page.evaluate<string>(
        `${RIGHT_PANEL}.querySelector('[data-day]:not([data-outside])').dataset.day`,
      );
      const by = due.slice(0, 7).localeCompare(shown.slice(0, 7));
      if (by)
        await click(
          `${RIGHT_PANEL}.querySelector('[aria-label="Go to the ${by > 0 ? 'Next' : 'Previous'} Month"]')`,
        );
      await page.until(DAY(due), `${due} in the calendar`);
    };
    /** ⌥⌘→, and the sidebar shown or hidden by it. */
    const toggle = async (shown: boolean) => {
      await page.press('ArrowRight', 39, { meta: true, alt: true });
      await page.until(
        `${RIGHT_PANEL}.classList.contains('opacity-0') === ${!shown}`,
        'the sidebar',
      );
    };
    const open = async (path: string) => {
      await openByPalette(page, basename(path, '.todo'), path);
      await page.until(`document.querySelector('.task-list textarea')`, `${path} drawn`);
    };
    const FIRST = ['Potatoes', 'Late', 'Any time', 'Water', 'Books', 'Later'];
    try {
      await t.check(
        'every Scheduled task is listed by day and time, an Overdue one in semibold, with a dot on its day',
        async () => {
          await toggle(true);
          await heading('Upcoming');
          await rows(FIRST);
          equal(
            await page.evaluate(
              `[...${RIGHT_PANEL}.querySelectorAll('[data-when]')].slice(0, 4).map((w) => [w.textContent, getComputedStyle(w).fontWeight])`,
            ),
            [
              ['Yesterday', '600'],
              ['Today, 23:59', '400'],
              ['Today', '400'],
              ['Tomorrow, 09:00', '400'],
            ],
            'when each is due',
          );
          equal(await page.evaluate(DOTTED(day(0))), true, 'today’s dot');
          equal(
            await page.evaluate(
              `${ROW('Potatoes')}.getAttribute('aria-label').includes('Overdue')`,
            ),
            true,
            'Overdue said',
          );
          equal(await page.evaluate(`${CIRCLE('Later')}.disabled`), true, 'a locked Todo’s circle');
          await click(CIRCLE('Later'));
          await sleep(300);
          equal(read(notebook, 'Later.todo'), LATER, 'the locked file');
        },
      );
      await t.check(
        'a day picked lists that day alone until it is clicked again, and is forgotten when the sidebar hides; focus stays in the Note',
        async () => {
          await openByPalette(page, 'Note', 'Note.md');
          await cursor(page);
          await page.until(`document.activeElement?.closest('.cm-editor')`, 'the cursor in it');
          const height = () =>
            page.evaluate<number>(
              `${RIGHT_PANEL}.querySelector('table').getBoundingClientRect().height`,
            );
          const tall = await height();
          await pageTo(day(3));
          await click(DAY(day(3)));
          await rows(['Books']);
          equal(
            await page.evaluate(`${RIGHT_PANEL}.querySelector('[data-when]').textContent`),
            '10:00',
            'its time only',
          );
          await click(DAY(day(3)));
          await heading('Upcoming');
          await rows(FIRST);
          await pageTo(day(5));
          await click(DAY(day(5)));
          await page.until(`${RIGHT_PANEL}.textContent.includes('Nothing due')`, 'Nothing due');
          for (let i = 0; i < 12; i++) {
            await click(`${RIGHT_PANEL}.querySelector('[aria-label="Go to the Next Month"]')`);
            equal(await height(), tall, 'the calendar’s height');
          }
          equal(
            await page.evaluate(`!!document.activeElement?.closest('.cm-editor')`),
            true,
            'the cursor still in the Note',
          );
          await toggle(false);
          await toggle(true);
          await heading('Upcoming');
          await page.until(DAY(day(0)), 'this month');
        },
      );
      await t.check(
        'a circle completes a Task of a Todo that is not open, in its file alone',
        async () => {
          await pageTo(day(-1)); // yesterday may be in the month before
          await click(CIRCLE('Potatoes'));
          await rows(FIRST.slice(1));
          await eventually(
            () => equalTo(written('Garden.todo'), ['Mulch', 'Potatoes ✓']),
            'the file',
          );
          const { tags, bookmark } = disk('Garden.todo');
          equal([tags, bookmark], [['home'], true], 'the rest of the file');
          equal(await page.evaluate(TABS), ['Note'], 'the Tabs');
          equal(await page.evaluate(`!!${DAY(day(-1))} && ${DOTTED(day(-1))}`), false, 'its dot');
        },
      );
      await t.check(
        'a repeating Task moves to its next Due date and leaves a Completed copy',
        async () => {
          await click(CIRCLE('Water'));
          await page.until(
            `${ROW('Water')}.querySelector('[data-when]').textContent !== 'Tomorrow, 09:00'`,
            'its next day',
          );
          await eventually(
            () => equalTo(written('Home/Water.todo'), ['Water', 'Water ✓']),
            'the copy on disk',
          );
          equal(disk('Home/Water.todo').tasks[0]!.due, day(2, '09:00'), 'its Due date');
        },
      );
      await t.check('a click on a row opens its Todo with that Task focused', async () => {
        await click(ROW('Books'));
        await page.until(`${SHOWING} === 'Home/Errands.todo'`, 'its Todo');
        // In Read mode, as a Todo opens, the focus is on its checkbox.
        const FOCUSED = `document.activeElement?.closest('.task-list [data-task]') && document.activeElement.getAttribute('aria-label')`;
        await page.until(`${FOCUSED} === 'Complete Books'`, 'the focus on Books');
        await click(ROW('Any time'));
        await page.until(`${FOCUSED} === 'Complete Any time'`, 'the focus on Any time');
        // Opened again by its Tab, no Task is asked for any more.
        await openByPalette(page, 'Note', 'Note.md');
        await open('Home/Errands.todo');
        await sleep(200);
        equal(await page.evaluate(`!!(${FOCUSED})`), false, 'the focus on a Task');
      });
      await t.check(
        'in an Open todo it keeps what is typed and not saved, in the field too, and can be undone',
        async () => {
          const titleOf = (value: string) =>
            `[...document.querySelectorAll('.task-list textarea[data-field=title]')].find((f) => f.value === '${value}')`;
          await page.key('e', { meta: true });
          await page.until(titleOf('Books'), 'Edit mode');
          await page.evaluate(`${titleOf('Books')}.focus()`);
          await page.press('End', 35);
          await page.type(' back');
          await click(CIRCLE('Late'));
          await rows(['Any time', 'Water', 'Books back', 'Later']);
          await eventually(
            () => equalTo(written('Home/Errands.todo'), ['Any time', 'Books back', 'Late ✓']),
            'both on disk',
          );
          equal(
            filesIn(notebook).filter((path) => path.includes('conflicted')),
            [],
            'Conflicted copies',
          );
          await page.evaluate(`document.activeElement.blur()`);
          await page.key('z', { meta: true });
          await rows(['Late', 'Any time', 'Water', 'Books back', 'Later']);
          await eventually(
            () => equalTo(written('Home/Errands.todo'), ['Any time', 'Late', 'Books back']),
            'the undo on disk',
          );
        },
      );
      await t.check(
        'a Todo open in the other Pane keeps its unsaved change, and shows the Task completed',
        async () => {
          await paletteRun(page, 'Split');
          await page.until(`document.querySelectorAll('[data-pane]').length === 2`, 'two Panes');
          await page.until(`document.querySelector('.task-list')`, 'the Todo in one');
          const ADD = `document.querySelector('.task-list input[aria-label="Add a task"]')`;
          await click(ADD); // its Pane takes the focus
          await page.type('Unsaved');
          await page.key('Enter');
          await paletteRun(page, 'Switch Pane');
          await page.until(
            `!document.activeElement?.closest('.task-list')`,
            'the other Pane focused',
          );
          await click(CIRCLE('Late'));
          await eventually(
            () =>
              equalTo(written('Home/Errands.todo'), [
                'Unsaved',
                'Any time',
                'Books back',
                'Late ✓',
              ]),
            'both on disk',
          );
          await page.until(
            `[...document.querySelectorAll('.task-list [data-open-task] textarea[data-field=title]')].map((f) => f.value).join() === 'Unsaved,Any time,Books back'`,
            'the Task list',
          );
          await paletteRun(page, 'Split');
        },
      );
      await t.check(
        'it follows an outside change, a Todo archived and brought back, and one deleted',
        async () => {
          const LEFT = ['Any time', 'Water', 'Books back', 'Later'];
          await rows(LEFT);
          writeFileSync(file('Garden.todo'), todo([task('s', 'Seeds', day(2))]));
          await rows(['Any time', 'Water', 'Seeds', 'Books back', 'Later']);
          await openByPalette(page, 'Note', 'Note.md');
          await page.key('Escape');
          await select(page, ['Garden.todo']);
          await paletteRun(page, 'Archive');
          await rows(LEFT, 'without the archived Todo’s');
          await undo(page);
          await rows(['Any time', 'Water', 'Seeds', 'Books back', 'Later']);
          rmSync(file('Garden.todo'));
          await rows(LEFT, 'without the deleted Todo’s');
        },
      );
      await t.check(
        'from the keyboard: Tab goes from the calendar to each circle and row, and completing goes on to the next',
        async () => {
          await pageTo(day(0));
          await page.evaluate(
            `${RIGHT_PANEL}.querySelector('[aria-label="Go to the Next Month"]').focus()`,
          );
          const stops: string[] = [];
          for (let i = 0; i < 4; i++) {
            await page.press('Tab', 9);
            stops.push(
              await page.evaluate<string>(`document.activeElement.getAttribute('aria-label')`),
            );
          }
          equal(stops[0]!.startsWith('Today, '), true, `today, not ${stops[0]}`);
          equal(stops[1], 'Complete Any time', 'the first circle');
          equal(stops[2]!.startsWith('Any time, due '), true, 'the first row');
          equal(stops[3], 'Complete Water', 'the second circle');
          await page.evaluate(`${CIRCLE('Any time')}.focus()`);
          await page.evaluate(`document.activeElement.click()`);
          await rows(['Water', 'Books back', 'Later']);
          await page.until(
            `document.activeElement === ${CIRCLE('Water')}`,
            'the next circle focused',
          );
          await page.evaluate(`${DAY(day(0))}.focus()`);
          await page.press('ArrowRight', 39);
          await page.until(
            `document.activeElement.closest('[data-day]')?.dataset.day === '${day(1)}'`,
            'the next day focused',
          );
        },
      );
      await t.check('today and Overdue move on at midnight by themselves', async () => {
        // The window's clock, set to 2 s before midnight.
        await page.evaluate(`void (() => {
          const Real = Date;
          const now = new Real();
          const ahead = new Real(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - 2000 - now.getTime();
          window.Date = class extends Real {
            constructor(...at) { if (at.length) super(...at); else super(Real.now() + ahead); }
            static now() { return Real.now() + ahead; }
          };
        })()`);
        writeFileSync(file('Garden.todo'), todo([task('n', 'Tonight', day(0))]));
        await page.until(
          `${ROW('Tonight')}.querySelector('[data-when]').textContent === 'Today'`,
          'due today',
        );
        await page.until(
          `${ROW('Tonight')}.querySelector('[data-when]').textContent === 'Yesterday'`,
          'due yesterday',
          6000,
        );
        await pageTo(day(1));
        await page.until(
          `${RIGHT_PANEL}.querySelector('[data-today]').dataset.day === '${day(1)}'`,
          'the calendar’s today',
        );
      });
      await t.check(
        'only the list scrolls, and in the shortest window all is in reach',
        async () => {
          writeFileSync(
            file('Garden.todo'),
            todo(Array.from({ length: 40 }, (_, i) => task(`m${i}`, `Many ${i}`, day(4)))),
          );
          await page.until(`${LIST}.length > 40`, 'a long list');
          const SCROLLS = `[...${RIGHT_PANEL}.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 1 && getComputedStyle(e).overflowY === 'auto').map((e) => e.tagName)`;
          const size = (height: number) =>
            page.send('Emulation.setDeviceMetricsOverride', {
              width: 1100,
              height,
              deviceScaleFactor: 0,
              mobile: false,
            });
          await size(800);
          await page.until(`JSON.stringify(${SCROLLS}) === '["UL"]'`, 'the list alone scrolling');
          await size(400);
          await page.until(
            `(() => {
            const last = [...${RIGHT_PANEL}.querySelectorAll('li')].at(-1);
            last.scrollIntoView();
            const row = last.getBoundingClientRect();
            const settings = [...${RIGHT_PANEL}.querySelectorAll('button')].at(-1).getBoundingClientRect();
            return row.bottom <= settings.top && settings.bottom <= innerHeight;
          })()`,
            'the last row above Settings',
          );
          await page.send('Emulation.clearDeviceMetricsOverride');
        },
      );
    } finally {
      await app.quit();
    }
  },
};

const doubleClicks: Scenario = {
  name: 'Double-clicks on a circle',
  async run(t) {
    const day = (days: number) => {
      const now = new Date();
      return dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));
    };
    const task = (title: string, days: number, more: object = {}) => ({
      id: title,
      title,
      due: day(days),
      ...more,
      created: '2026-01-05T09:00',
    });
    const { notebook, support } = await notebookOf({
      'Errands.todo': JSON.stringify({
        type: 'neuron-todo',
        version: 1,
        tasks: [
          task('Water', -1, { repeat: { every: 1, unit: 'day' } }),
          ...['One', 'Two', 'Three', 'Four', 'Five'].map((title, i) => task(title, 5 + i)),
        ],
      }),
      '.neuron/settings.json': JSON.stringify({ showRightSidebar: true }),
    });
    const app = await launch({ notebook, support });
    const { page } = app;
    /** The titles on disk, a Completed one marked. */
    const written = () =>
      (JSON.parse(read(notebook, 'Errands.todo')).tasks as Record<string, string>[]).map((one) =>
        one.completed ? `${one.title} ✓` : one.title!,
      );
    const CIRCLE = (within: string, title: string) =>
      `document.querySelector('${within} [aria-label="Complete ${title}"]')`;
    /** The two clicks of a double-click on the circle, the second once `moved` holds: another circle may be there by then. */
    const doubleClick = async (circle: string, moved: string) => {
      const [x, y] = await page.until<[number, number]>(
        `(() => { const r = ${circle}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`,
        circle,
      );
      await clickAt(page, x, y);
      await page.until(moved, 'the row to go');
      await mouse(page, 'mousePressed', x, y, 1, 2);
      await mouse(page, 'mouseReleased', x, y, 0, 2);
      await sleep(1500); // past autosave
    };
    try {
      await t.check(
        'in the Right sidebar a double-click completes a repeating Task once, not twice',
        async () => {
          const circle = CIRCLE(RIGHT_SIDEBAR, 'Water');
          await page.until(circle, 'the list');
          const when = `${circle}.closest('li').querySelector('[data-when]').textContent`;
          await doubleClick(circle, `${when} !== 'Yesterday'`);
          equal(written(), ['Water', 'One', 'Two', 'Three', 'Four', 'Five', 'Water ✓'], 'on disk');
        },
      );
      await t.check(
        'in the Right sidebar a double-click completes one Task, not the next one that slides under it',
        async () => {
          const circle = CIRCLE(RIGHT_SIDEBAR, 'One');
          await doubleClick(circle, `!${circle}`);
          equal(
            written().filter((title) => title.endsWith('✓')),
            ['One ✓', 'Water ✓'],
            'on disk',
          );
        },
      );
      await t.check('in the Task list a double-click completes one Task too', async () => {
        await openByPalette(page, 'Errands', 'Errands.todo');
        const circle = CIRCLE('.task-list', 'Two');
        await doubleClick(circle, `!${circle}`);
        equal(
          written().filter((title) => title.endsWith('✓')),
          ['Two ✓', 'One ✓', 'Water ✓'],
          'on disk',
        );
      });
    } finally {
      await app.quit();
    }
  },
};

const failedSwitch: Scenario = {
  name: 'Switch Notebook with a failed save',
  async run(t) {
    const one = await notebookOf({
      'Alpha.md': 'alpha\n',
      '.neuron/settings.json': JSON.stringify({ showRightSidebar: true }),
    });
    const two = await notebookOf({ 'Beta.md': 'beta\n' });
    const registryFile = join(one.support, 'notebooks.json');
    writeFileSync(
      registryFile,
      JSON.stringify({ notebooks: [one.notebook, two.notebook], open: [one.notebook] }),
    );
    const answer = join(temp('answer'), 'button');
    const app = await launch({ support: one.support, env: { NEURON_BENCH_ANSWER: answer } });
    const { page } = app;
    const asked = () =>
      app.output().split('neuron:asked Some changes could not be saved.').length - 1;
    const other = basename(two.notebook);
    try {
      await page.until(NOTEBOOK_ROW(other), 'the other Notebook’s row');
      await openByPalette(page, 'Alpha', 'Alpha.md');
      await cursor(page);
      chmodSync(one.notebook, 0o555); // no file can be replaced in it
      await page.type('quokka');
      await page.key('s', { meta: true });
      await page.until(`${NOTICE}.includes('Couldn’t save')`, 'the failed save');
      await t.check(
        'a click on a row asks first, and Cancel stays with the text as it was',
        async () => {
          writeFileSync(answer, 'Cancel');
          await page.evaluate(`void (window.same = true)`);
          await clickNotebook(page, other);
          await eventually(() => asked() === 1, 'the question');
          await sleep(500);
          equal(await page.evaluate(`window.same`), true, 'the page as it was');
          equal(await page.evaluate(SHOWING), 'Alpha.md', 'the Note showing');
          equal(await page.evaluate(TEXT), 'alpha\nquokka', 'its text');
          await cursor(page);
          await page.type('!');
          equal(await page.evaluate(TEXT), 'alpha\nquokka!', 'its text, typed on');
          equal(read(one.notebook, 'Alpha.md'), 'alpha\n', 'the file');
          equal(
            JSON.parse(readFileSync(registryFile, 'utf8')).lastShown[0],
            one.notebook,
            'the Notebook last shown',
          );
        },
      );
      await t.check('going on switches, asked again', async () => {
        writeFileSync(answer, 'Switch Anyway');
        await clickNotebook(page, other);
        await page.until(`${ROWS('Explorer')}.join() === 'Beta.md'`, 'the other Notebook', 10000);
        equal(asked(), 2, 'times asked');
        equal(read(one.notebook, 'Alpha.md'), 'alpha\n', 'the file left');
      });
    } finally {
      chmodSync(one.notebook, 0o755);
      await app.quit();
    }
  },
};

const smallParts: Scenario = {
  name: 'Notices, Tags and images',
  async run(t) {
    // As long as a file name may be, near enough, so the line about it is wider than a narrow window.
    const long = `Spare ${'words '.repeat(35)}end`;
    const { notebook, support } = await notebookOf({
      'Note.md': '---\ntags: [alpha, beta]\n---\n\nnote text\n\n![[pic.png]]\n',
      'Spare.md': 'spare\n',
      [`${long}.md`]: 'spare\n',
      '.attachment/pic.png': PNG,
      '.neuron/settings.json': '{ bad json',
    });
    const app = await launch({ notebook, support });
    const { page } = app;
    type Line = { top: number; bottom: number; left: number; right: number; ground: string };
    /** The notices shown, the top one first. */
    const notices = () =>
      page.evaluate<Line[]>(
        `[...document.querySelectorAll('.save-notice')].map((n) => { const { top, bottom, left, right } = n.getBoundingClientRect(); return { top, bottom, left, right, ground: getComputedStyle(n).backgroundColor }; }).sort((a, b) => a.top - b.top)`,
      );
    /** Two notices, neither over the other, each with the window's colour behind its words. */
    const apart = async () => {
      const lines = await notices();
      equal(lines.length, 2, 'notices');
      equal(lines[0]!.bottom <= lines[1]!.top, true, 'the notices apart');
      const paper = await painted(page, 'canvas');
      for (const { ground } of lines) equal(ground, paper, 'the colour behind a notice');
      return lines;
    };
    try {
      await t.check(
        'two notices at once stand one above the other, on the window’s colour',
        async () => {
          await select(page, ['Spare.md']);
          await paletteRun(page, 'Archive');
          await page.until(`${NOTICE}.includes('Archived Spare')`, 'the Archived line');
          await apart();
        },
      );
      await t.check(
        'a long notice wraps inside a narrow window, and clicks beside a notice reach what is under it',
        async () => {
          await select(page, [`${long}.md`]);
          await paletteRun(page, 'Archive');
          await page.until(`${NOTICE}.includes('words end')`, 'the long Archived line');
          await page.send('Emulation.setDeviceMetricsOverride', {
            width: 640,
            height: 600,
            deviceScaleFactor: 0,
            mobile: false,
          });
          try {
            await page.until('innerWidth === 640', 'the narrow window');
            const lines = await apart();
            for (const { left, right } of lines)
              equal(left >= 0 && right <= 640, true, 'the notice inside the window');
            const heights = lines.map((l) => l.bottom - l.top).sort((a, b) => a - b);
            equal(heights[1]! > heights[0]! * 1.5, true, 'the long notice on more than one line');
            // Beside the short one, at the level of its words.
            const short = lines.find((l) => l.bottom - l.top === heights[0])!;
            const beside = `document.elementFromPoint(${short.left - 8}, ${(short.top + short.bottom) / 2})`;
            equal(await page.evaluate(`!!${beside}.closest('.notices')`), false, 'in the way');
            equal(
              await page.evaluate(
                `(() => { const undo = [...document.querySelectorAll('.save-notice button')].at(-1); const r = undo.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === undo; })()`,
              ),
              true,
              'Undo takes a click',
            );
          } finally {
            await page.send('Emulation.clearDeviceMetricsOverride');
          }
        },
      );
      await t.check('an image keeps its right edge inside the column', async () => {
        await openInExplorer(page, 'Note.md');
        const image = `document.querySelector('.md-image')`;
        await page.until(`${image}?.complete`, 'the image');
        equal(
          await page.evaluate(
            `${image}.getBoundingClientRect().right <= ${image}.parentElement.getBoundingClientRect().right`,
          ),
          true,
          'the image inside the column',
        );
      });
      await t.check('a Tag is removed from the keyboard, and focus goes on to + tag', async () => {
        await openInExplorer(page, 'Note.md');
        const cross = `document.querySelector('[aria-label="Remove tag beta"]')`;
        // Shift+Tab back from "+ tag", as a hand on the keyboard gets there.
        await page.evaluate(
          `[...document.querySelectorAll('.editor button')].find((b) => b.textContent === '+ tag').focus()`,
        );
        await page.press('Tab', 9, { shift: true });
        equal(
          await page.evaluate(
            `document.activeElement === ${cross} && getComputedStyle(${cross}).opacity`,
          ),
          '1',
          'the cross focused and shown at once',
        );
        await page.press('Enter', 13);
        await page.until(`!${cross}`, 'the Tag gone');
        equal(await page.evaluate('document.activeElement.textContent'), '+ tag', 'focus');
        await eventually(() => !read(notebook, 'Note.md').includes('beta'), 'the Tag off the file');
      });
      await t.check('a Tag’s cross is a 24px target', async () => {
        // What takes a click 11px from the cross's middle, on each side.
        equal(
          await page.evaluate(
            `(() => { const cross = document.querySelector('[aria-label="Remove tag alpha"]'); const r = cross.getBoundingClientRect(); const [x, y] = [r.x + r.width / 2, r.y + r.height / 2]; return [[-11, 0], [11, 0], [0, -11], [0, 11]].map(([dx, dy]) => document.elementFromPoint(x + dx, y + dy) === cross); })()`,
          ),
          [true, true, true, true],
          'left, right, above and below',
        );
      });
    } finally {
      await app.quit();
    }
  },
};

const lightsScenario: Scenario = {
  name: 'Traffic lights',
  async run(t) {
    const { notebook, support } = await notebookOf({ 'Note.md': 'note\n' });
    let app = await launch({ notebook, support });
    try {
      try {
        front(app.pid);
      } catch (error) {
        skip(`could not bring the window to the front: ${String(error)}`);
      }
      const base = await app.page.evaluate<number>('devicePixelRatio');
      for (const width of [760, 1400])
        await t.check(
          `at ${width}pt wide, the Left sidebar icon sits a light's gap past the green light, level with the lights, at every Zoom, and the Tab list's heading starts below them`,
          async () => {
            resize(app.pid, width, 700);
            const wrong: string[] = [];
            for (let zoom = 50; zoom <= 200; zoom += 10) {
              await zoomTo(app.page, zoom, base);
              wrong.push(...(await misplaced(app.pid, app.page, zoom)));
            }
            if (wrong.length) throw new Error(wrong.join('; '));
          },
        );
      await t.check(
        'the Left sidebar icon keeps its place when the page reloads at 190% Zoom',
        async () => {
          await zoomTo(app.page, 190, base);
          await app.page.evaluate('location.reload()');
          await app.page.until(`document.querySelector('[role=tree]') !== null`, 'the Explorer');
          await sleep(300);
          const wrong = await misplaced(app.pid, app.page, 190);
          if (wrong.length) throw new Error(wrong.join('; '));
        },
      );
      await t.check(
        'the Left sidebar icon is in place when the app opens at 190% Zoom',
        async () => {
          await app.quit();
          app = await launch({ notebook, support });
          front(app.pid);
          await app.page.until(`Math.abs(devicePixelRatio / ${base} - 1.9) < 0.001`, 'Zoom 190');
          await sleep(300);
          const wrong = await misplaced(app.pid, app.page, 190);
          if (wrong.length) throw new Error(wrong.join('; '));
        },
      );
    } finally {
      await app.quit();
    }
  },
};

/** The Command palette's shape in a low window, and its Command+Enter over a Drawing. */
const paletteScenario: Scenario = {
  name: 'Command palette',
  async run(t) {
    const { notebook, support } = await notebookOf({
      'Easel.excalidraw': DRAWING,
      'Plan.md': 'plan text\n',
    });
    const app = await launch({ notebook, support });
    const { page } = app;
    const FOOTER = `document.querySelector('[data-slot=command-footer]')`;
    try {
      await t.check(
        'at the smallest window its footer shows and its last row is reached',
        async () => {
          await page.send('Emulation.setDeviceMetricsOverride', {
            width: 720,
            height: 400,
            deviceScaleFactor: 0,
            mobile: false,
          });
          try {
            await page.until('innerHeight === 400', 'the low window');
            await page.key('p', { meta: true });
            await page.until(`!!${FOOTER}`, 'the palette');
            await page.type('>');
            const LAST = `[...document.querySelectorAll('#palette-list [role=option]')].at(-1)`;
            await page.until(
              `document.querySelectorAll('#palette-list [role=option]').length > 12`,
              'the Commands',
            );
            const bottom = await page.evaluate<number>(`${FOOTER}.getBoundingClientRect().bottom`);
            equal(bottom <= 400, true, `the footer inside the window, its bottom at ${bottom}`);
            const rows = await page.evaluate<number>(
              `document.querySelectorAll('#palette-list [role=option]').length`,
            );
            for (let i = 1; i < rows; i++) await page.key('ArrowDown');
            await page.until(`${LAST}.getAttribute('aria-selected') === 'true'`, 'the last row');
            equal(
              await page.evaluate<boolean>(
                `${LAST}.getBoundingClientRect().bottom <= ${FOOTER}.getBoundingClientRect().top`,
              ),
              true,
              'the last row above the footer',
            );
            await page.key('Escape');
          } finally {
            await page.send('Emulation.clearDeviceMetricsOverride');
          }
        },
      );
      await t.check('Command+Enter on a Note opens it in place of a Drawing', async () => {
        await openByPalette(page, 'Easel', 'Easel.excalidraw');
        await page.key('p', { meta: true });
        await page.until(`!!${FOOTER}`, 'the palette');
        await page.type('Plan');
        await page.until(
          `document.querySelector('#palette-list [aria-selected=true]')?.textContent.includes('Plan')`,
          'Plan in the palette',
        );
        equal(
          await page.evaluate<boolean>(`${FOOTER}.textContent.includes('other Pane')`),
          false,
          'the other Pane offered',
        );
        await page.key('Enter', { meta: true });
        await page.until(`${SHOWING} === 'Plan.md'`, 'Plan open');
      });
    } finally {
      await app.quit();
    }
  },
};

const launchScenario: Scenario = {
  name: 'Launch',
  async run(t) {
    // As many Notes as the bench Notebook, so the link index is still being built when the first rename comes.
    const filler: Record<string, string> = {};
    for (let i = 0; i < 10000; i++)
      filler[`Filler/${i}.md`] = i % 100 === 0 ? `filler ${i} links [[Plan]]\n` : `filler ${i}\n`;
    const { notebook, support } = await notebookOf({
      ...filler,
      'Hub.md': 'See [[Plan]] and [[Plan#Goal]]\n',
      'Other.md': '[[Plan|the plan]] and [the plan](Plan.md)\n',
      'Plan.md': '# Goal\nplan\n',
      'Later.md': 'old text\n',
      'Work/Sibling.md': 'sibling\n',
      'Work/Deep/Note.md': 'deep\n',
      // Read after the filler, so the first open has not read it when the first rename comes.
      'Target.md': 'target\n',
      'Zz/Linker.md': 'to [[Target]]\n',
    });
    const state = join(support, 'Notebooks');
    const stateFile = (name: string) => {
      const [dir] = existsSync(state) ? readdirSync(state) : [];
      const path = dir && join(state, dir, name);
      return path && existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
    };
    let app = await launch({ notebook, support });
    try {
      let page = app.page;
      // No stored index yet: the rename waits for the first open to read the Notebook.
      await t.check('a rename straight after a first open rewrites every Link', async () => {
        const since = Date.now();
        await rename(page, 'Target.md', 'Aim');
        console.log(
          `  rename straight after a first open of 10,000 Notes: ${Date.now() - since} ms`,
        );
        await settled(notebook);
        equal(read(notebook, 'Zz/Linker.md'), 'to [[Aim]]\n', 'Zz/Linker.md');
      });
      await openByPalette(page, 'Hub', 'Hub.md');
      await openByPalette(page, 'Plan', 'Plan.md');
      await explorer(page);
      await page.click(`${TREE('Explorer')} [data-path="Work"]`);
      await page.until(`${ROWS('Explorer')}.includes('Work/Sibling.md')`, 'Work unfolded');
      await page.click(`${TREE('Explorer')} [data-path="Work/Sibling.md"]`);
      await page.until(`${SELECTED}.join() === 'Work/Sibling.md'`, 'the Selection');
      // Quit once the state is written, as a person would some time after.
      await eventually(
        () =>
          equalTo(stateFile('tabs.json'), {
            tabs: ['Hub.md', 'Plan.md'],
            selected: 'Work/Sibling.md',
          }) && equalTo(stateFile('unfolded.json'), ['Work']),
        'the launch state written',
      );
      await app.quit();
      writeFileSync(join(notebook, 'Later.md'), 'new banana\n');
      app = await launch({ notebook, support });
      page = app.page;
      await t.check('Tabs, unfolded Folders and the Selection are restored', async () => {
        equal(await page.evaluate(TABS), ['Plan', 'Hub'], 'the Tabs');
        // The Explorer was showing at quit. Not Command+Shift+E: on the Explorer it clears the Selection.
        await page.until(`${ROWS('Explorer')}.includes('Work/Sibling.md')`, 'Work unfolded');
        if ((await rows(page)).includes('Work/Deep/Note.md')) throw new Error('Work/Deep unfolded');
        equal(await page.evaluate(SELECTED), ['Work/Sibling.md'], 'the Selection');
      });
      await t.check(
        'a Note changed while the app was closed is found by Search with its new text',
        async () => {
          equal(
            await searchUntil(page, 'banana', (h) => h.length > 0, 'a hit'),
            ['Later'],
            'hits for banana',
          );
          await searchUntil(page, 'old text', (h) => h.length === 0, 'no hits for the old text');
          await closeSearch(page);
        },
      );
      await app.quit();
      // A Link added while the app was closed: the stored Links lack it until the launch reads the Note.
      writeFileSync(join(notebook, 'Zz/Later link.md'), 'new [[Plan]]\n');
      app = await launch({ notebook, support });
      page = app.page;
      // The Links of a reopened Notebook come from the stored index, and a rename waits for them (#177).
      await t.check('a rename straight after launch rewrites every Link', async () => {
        await rename(page, 'Plan.md', 'Roadmap');
        await settled(notebook);
        equal(read(notebook, 'Hub.md'), 'See [[Roadmap]] and [[Roadmap#Goal]]\n', 'Hub.md');
        equal(
          read(notebook, 'Other.md'),
          '[[Roadmap|the plan]] and [the plan](Roadmap.md)\n',
          'Other.md',
        );
        const missed = filesIn(notebook).filter((p) => read(notebook, p).includes('[[Plan'));
        if (missed.length)
          throw new Error(
            `Links to Plan left in ${missed.length} Notes: ${missed.slice(0, 5).join(', ')}`,
          );
      });
      await t.check(
        'a Link added while the app was closed is rewritten by a rename straight after launch',
        async () => equal(read(notebook, 'Zz/Later link.md'), 'new [[Roadmap]]\n', 'the Note'),
      );
    } finally {
      await app.quit();
    }
  },
};

/** Runs AppleScript or, with `js`, JavaScript for Automation; the result, or null when it fails. */
function osascript(script: string, js = false) {
  try {
    return execFileSync('osascript', [...(js ? ['-l', 'JavaScript'] : []), '-e', script], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

/** The Right sidebar's rows of Notebooks, by the name VoiceOver reads. */
const NOTEBOOKS = `[...${RIGHT_PANEL}.querySelectorAll('section[aria-labelledby=notebooks-heading] button[aria-label]')].map((b) => b.ariaLabel)`;
const NOTEBOOK_ROW = (label: string) =>
  `[...${RIGHT_PANEL}.querySelectorAll('button')].find((b) => b.ariaLabel === ${JSON.stringify(label)})`;
/** Shows the Right sidebar in its column. */
async function showNotebooks(page: Page) {
  await page.evaluate(
    `window.neuron.saveSettings({ showRightSidebar: true }).then(() => undefined)`,
  );
  await page.until(
    `!${RIGHT_PANEL}.classList.contains('opacity-0') && !${RIGHT_PANEL}.classList.contains('shadow-float')`,
    'the Right sidebar shown',
  );
}
const clickNotebook = (page: Page, label: string) => pointAndClick(page, NOTEBOOK_ROW(label));

const notebooksScenario: Scenario = {
  name: 'Notebooks',
  async run(t) {
    const folders = temp('notebooks');
    const support = temp('support');
    const shown = JSON.stringify({ showRightSidebar: true });
    const make = async (path: string, settings = shown) => {
      const notebook = join(folders, path);
      await writeNotebook(notebook, {
        [`In ${basename(path)}.md`]: 'text\n',
        '.neuron/settings.json': settings,
      });
      return notebook;
    };
    const fieldnotes = await make('Fieldnotes');
    const studio = await make(
      'Studio',
      JSON.stringify({
        showRightSidebar: true,
        avatar: '🌱',
        shortcuts: { 'Add Notebook': 'Mod+J' },
      }),
    );
    const recipes = await make('Recipes');
    const garden = await make('Garden');
    const otherStudio = await make('Old/Studio');
    const registryFile = join(support, 'notebooks.json');
    // As an earlier Neuron wrote it: no order kept.
    writeFileSync(
      registryFile,
      JSON.stringify({ notebooks: [fieldnotes, studio, recipes, garden], open: [fieldnotes] }),
    );
    const onDisk = () =>
      JSON.parse(readFileSync(registryFile, 'utf8')) as {
        notebooks: string[];
        lastShown: string[];
      };
    let app = await launch({ support });
    let { page } = app;
    const listed = (labels: string[], on = page) =>
      on.until(
        `JSON.stringify(${NOTEBOOKS}) === ${JSON.stringify(JSON.stringify(labels))}`,
        `the rows ${labels.join(', ')}`,
      );
    const shows = (name: string) =>
      page.until(`${ROWS('Explorer')}.join() === 'In ${name}.md'`, `${name} showing`, 10000);
    try {
      await t.check(
        'a registry file from an earlier Neuron lists three, the one showing first and lit, each with its Avatar',
        async () => {
          await listed(['Fieldnotes', 'Studio', 'Recipes']);
          equal(
            await page.evaluate(
              `[...${RIGHT_PANEL}.querySelectorAll('section button[aria-label]')].map((b) => [b.querySelector('span span').textContent, b.getAttribute('aria-current')])`,
            ),
            [
              ['F', 'page'],
              ['🌱', null],
              ['R', null],
            ],
            'the Avatars and the lit row',
          );
        },
      );
      await t.check('a click on a row switches, and the one left comes next', async () => {
        await clickNotebook(page, 'Recipes');
        await shows('Recipes');
        await listed(['Recipes', 'Fieldnotes', 'Studio']);
      });
      await t.check('a double-click on a row switches once', async () => {
        const [x, y] = await page.evaluate<[number, number]>(
          `(() => { const r = ${NOTEBOOK_ROW('Fieldnotes')}.getBoundingClientRect(); return [r.x + 60, r.y + 10]; })()`,
        );
        for (const clickCount of [1, 2])
          for (const type of ['mousePressed', 'mouseReleased'])
            await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount });
        await shows('Fieldnotes');
        await sleep(500);
        await shows('Fieldnotes');
        await listed(['Fieldnotes', 'Recipes', 'Studio']);
      });
      await t.check('a click on the lit row does nothing', async () => {
        await page.evaluate(`void (window.same = true)`);
        const before = readFileSync(registryFile, 'utf8');
        await clickNotebook(page, 'Fieldnotes');
        await sleep(500);
        equal(await page.evaluate(`window.same`), true, 'the page as it was');
        equal(readFileSync(registryFile, 'utf8'), before, 'the registry');
      });
      await t.check(
        'one whose folder is missing is left out, the next in its place, and is back with its folder',
        async () => {
          const away = join(folders, 'Away');
          const again = () => page.evaluate(`void window.dispatchEvent(new Event('focus'))`);
          renameSync(recipes, away);
          await again();
          await listed(['Fieldnotes', 'Studio', 'Garden']);
          renameSync(away, recipes);
          await again();
          await listed(['Fieldnotes', 'Recipes', 'Studio']);
        },
      );
      await t.check('the order is kept over a relaunch', async () => {
        await app.quit();
        app = await launch({ support });
        page = app.page;
        await listed(['Fieldnotes', 'Recipes', 'Studio']);
      });
      await t.check(
        'Tab reaches the rows and Open Notebook, and Enter on a row switches',
        async () => {
          await page.evaluate(`${NOTEBOOK_ROW('Fieldnotes')}.focus()`);
          const focused = `document.activeElement.ariaLabel ?? document.activeElement.textContent`;
          const reached = [];
          for (let i = 0; i < 3; i++) {
            await page.press('Tab', 9);
            reached.push(await page.evaluate(focused));
          }
          equal(reached, ['Recipes', 'Studio', 'Open Notebook'], 'what Tab reached');
          await page.evaluate(`${NOTEBOOK_ROW('Studio')}.focus()`);
          await page.press('Enter', 13);
          await shows('Studio');
        },
      );
      await t.check(
        'Open Notebook opens Onboarding, as a Shortcut set for Add Notebook does',
        async () => {
          const OPEN = `document.querySelector('.onboarding, [role=dialog]') !== null`;
          await pointAndClick(
            page,
            `[...${RIGHT_PANEL}.querySelectorAll('button')].find((b) => b.textContent === 'Open Notebook')`,
          );
          await page.until(OPEN, 'Onboarding');
          await page.key('Escape');
          await page.until(`!(${OPEN})`, 'Onboarding closed');
          await page.key('j', { meta: true });
          await page.until(OPEN, 'Onboarding by the Shortcut');
          await page.key('Escape');
          await page.until(`!(${OPEN})`, 'Onboarding closed again');
        },
      );
      await app.quit();
      writeFileSync(
        registryFile,
        JSON.stringify({
          notebooks: [fieldnotes, studio, recipes, garden, otherStudio],
          open: [studio, garden],
          lastShown: [garden, otherStudio, studio, fieldnotes],
        }),
      );
      app = await launch({ support });
      const windows = await app.pages(2);
      const named = async (name: string) => {
        for (const w of windows)
          if (await w.until(`${ROWS('Explorer')}[0]`).then((row) => row === `In ${name}.md`))
            return w;
        throw new Error(`no window on ${name}`);
      };
      page = await named('Studio');
      const other = await named('Garden');
      const [here, there] = [`Studio — ${studio}`, `Studio — ${otherStudio}`];
      await t.check('two of the same name are told apart by their folders', async () => {
        await listed([here, 'Garden', there]);
        const words = await page.evaluate<string[]>(
          `[...${RIGHT_PANEL}.querySelectorAll('section button[aria-label^=Studio] bdi')].map((b) => b.textContent)`,
        );
        equal(words, [dirname(studio), dirname(otherStudio)], 'the folders shown');
      });
      await t.check(
        'a click on one open in another window brings that window forward and leaves this one',
        async () => {
          await page.evaluate(`void (window.same = true)`);
          await other.evaluate(`void (window.same = true)`);
          await clickNotebook(page, there); // so Garden is no longer the last shown
          await page.until(`window.same === undefined && ${NOTEBOOKS}.length === 3`, 'the switch');
          await listed([there, 'Garden', here]);
          // The other window's rows follow what this one shows.
          await listed(['Garden', there, here], other);
          await page.evaluate(`void (window.same = true)`);
          await clickNotebook(page, 'Garden');
          await eventually(() => onDisk().lastShown[0] === garden, 'Garden the last shown');
          await listed([there, 'Garden', here]);
          equal(await page.evaluate(`window.same`), true, 'this window as it was');
          equal(await other.evaluate(`window.same`), true, 'the other window as it was');
          equal((await app.pages(2)).length, 2, 'windows');
        },
      );
    } finally {
      await app.quit();
    }
  },
};

const twoWindows: Scenario = {
  name: 'Two windows',
  async run(t) {
    const one = await notebookOf({ 'Alpha.md': 'alpha\n' });
    const two = await notebookOf({ 'Beta.md': 'beta\n' });
    const three = await notebookOf({ 'Gamma.md': 'gamma\n' });
    const support = one.support;
    // Launched with no Notebook, the app reopens every Notebook that was open.
    writeFileSync(
      join(support, 'notebooks.json'),
      JSON.stringify({
        notebooks: [one.notebook, two.notebook, three.notebook],
        open: [one.notebook, two.notebook],
      }),
    );
    const app = await launch({ support });
    try {
      const windows = await app.pages(2);
      const rootOf = (page: Page) =>
        page.evaluate<string>(`window.neuron.files().then((f) => f.root)`);
      const roots = await Promise.all(windows.map(rootOf));
      const a = windows[roots.indexOf(one.notebook)]!;
      const b = windows[roots.indexOf(two.notebook)]!;
      await t.check('both Notebooks open, each in its own window', async () => {
        equal([...roots].sort(), [one.notebook, two.notebook].sort(), 'the windows’ Notebooks');
        await a.until(`${ROWS('Explorer')}.join() === 'Alpha.md'`, 'Alpha alone in the first');
        await b.until(`${ROWS('Explorer')}.join() === 'Beta.md'`, 'Beta alone in the second');
      });
      await t.check(
        'a change in one window, or to its Notebook from outside, changes nothing in the other',
        async () => {
          const before = await settled(two.notebook);
          await openByPalette(a, 'Alpha', 'Alpha.md');
          await cursor(a);
          await a.type('quokka');
          await eventually(() => read(one.notebook, 'Alpha.md') === 'alpha\nquokka', 'the save');
          await rename(a, 'Alpha.md', 'Alpha 2');
          writeFileSync(join(one.notebook, 'Outside.md'), 'quokka outside\n');
          await a.until(
            `${ROWS('Explorer')}.includes('Outside.md')`,
            'the outside Note in the first',
          );
          await sleep(500);
          equal(await b.evaluate(`window.net.outside`), [], 'outside changes seen in the second');
          equal(await b.evaluate(ROWS('Explorer')), ['Beta.md'], 'the second’s rows');
          await searchUntil(b, 'quokka', (h) => h.length === 0, 'no hits in the second');
          await closeSearch(b);
          equal(await settled(two.notebook), before, 'the second Notebook’s checksum');
        },
      );
      await t.check(
        'switching Notebook in a window shows only the new Notebook’s Notes',
        async () => {
          await showNotebooks(a);
          await clickNotebook(a, basename(three.notebook));
          await a.until(
            `window.neuron.files().then((f) => f.root === ${JSON.stringify(three.notebook)})`,
            'the third Notebook shown',
            10000,
          );
          await a.until(`${ROWS('Explorer')}.join() === 'Gamma.md'`, 'Gamma alone');
        },
      );
      await t.check('two windows switching to one Notebook at once: it opens in one', async () => {
        const to = `void window.neuron.switchNotebook(${JSON.stringify(one.notebook)})`;
        await Promise.all([a.evaluate(to), b.evaluate(to)]);
        await sleep(2000);
        const now = await Promise.all([a, b].map(rootOf));
        equal(now.filter((root) => root === one.notebook).length, 1, 'windows showing it');
      });
    } finally {
      await app.quit();
    }
  },
};

const oneNotebookTwoWindows: Scenario = {
  name: 'One Notebook in two windows',
  async run(t) {
    const { notebook, support } = await notebookOf({
      'Plan.md': 'plan\n',
      'Ideas.md': 'ideas\n',
      'Later.md': 'later\n',
    });
    // Neuron opens a Notebook in one window; a list of open Notebooks naming it twice opens two.
    writeFileSync(
      join(support, 'notebooks.json'),
      JSON.stringify({ notebooks: [notebook], open: [notebook, notebook] }),
    );
    const app = await launch({ support });
    try {
      const [a, b] = (await app.pages(2)) as [Page, Page];
      for (const page of [a, b])
        await page.until(`${ROWS('Explorer')}.includes('Plan.md')`, 'the Explorer');
      await t.check(
        'a Note trashed in one window while the other has unsaved typing in it: the typing never goes into the Trash',
        async () => {
          await openByPalette(b, 'Plan', 'Plan.md');
          await select(a, ['Plan.md']);
          await cursor(b);
          await b.type('quokka');
          await a.key('Backspace', { meta: true });
          await a.until(`${NOTICE}.includes('Trashed Plan')`, 'the Trashed line');
          // Past the other window's autosave.
          await sleep(2000);
          const showing = await b.evaluate<string | null>(SHOWING);
          if (showing?.startsWith('.trash/'))
            throw new Error(`the other window followed the Note to ${showing}`);
          if (read(notebook, '.trash/Plan.md').includes('quokka'))
            throw new Error('the other window saved its typing into the Trash');
          // As for a Note deleted outside Neuron: the Tab stays, and its save puts the file back.
          await eventually(
            () =>
              existsSync(join(notebook, 'Plan.md')) && read(notebook, 'Plan.md').includes('quokka'),
            'the typing saved back in the Notebook',
          );
        },
      );
      await t.check('a Note archived in one window closes in the other', async () => {
        await openByPalette(b, 'Ideas', 'Ideas.md');
        await select(a, ['Ideas.md']);
        await a.key('a', { meta: true, shift: true });
        await a.until(`${NOTICE}.includes('Archived Ideas')`, 'the Archived line');
        await b.until(`!${TABS}.includes('Ideas')`, 'the Tab closed in the other');
        await b.until(`!${ROWS('Explorer')}.includes('Ideas.md')`, 'out of the other’s Explorer');
      });
      await t.check('a Note restored in one window comes back in the other', async () => {
        await select(a, ['Later.md']);
        await a.key('Backspace', { meta: true });
        await a.until(`${NOTICE}.includes('Trashed Later')`, 'the Trashed line');
        await b.until(`!${ROWS('Explorer')}.includes('Later.md')`, 'out of the other’s Explorer');
        await place(a, 'Trash');
        await select(a, ['.trash/Later.md'], 'Trash');
        await paletteRun(a, 'Restore');
        await a.until(`${NOTICE}.includes('Restored')`, 'the Restored line');
        await b.until(`${ROWS('Explorer')}.includes('Later.md')`, 'back in the other’s Explorer');
      });
    } finally {
      await app.quit();
    }
  },
};

/** The Peek's view, as `VIEW` is the Editor's. */
const PEEK_VIEW = `document.querySelector('.search-peek .cm-content').cmTile.root.view`;
const EXPANDED = `[...document.querySelectorAll('${TREE('Explorer')} [aria-expanded=true][data-path]')].map((r) => r.dataset.path)`;
const SCROLL = `document.querySelector('${TREE('Explorer')}').scrollTop`;

/** The listing changing under the window: only what read the changed part redraws (#172). */
const listingUpdate: Scenario = {
  name: 'Listing update',
  async run(t) {
    const many: Record<string, string> = {};
    for (let i = 10; i < 70; i++) many[`Many/${i}.md`] = `many ${i}\n`;
    const { notebook, support } = await notebookOf({
      ...many,
      'Hub.md': 'See [[Plan]] and [[Other]]\n',
      'Plan.md': 'plan\n',
      'Other.md': 'other\n',
      'Peeked.md': 'peekme and [[Missing]]\n',
      'Deep/Inner/Note.md': 'deep\n',
    });
    const app = await launch({ notebook, support });
    const { page } = app;
    const file = (path: string) => join(notebook, path);
    // Counts each outside-changes message as the window hears it, beside the app's own handler.
    await page.evaluate(
      `window.netOutside = 0; window.neuron.onOutsideChanges(() => window.netOutside++)`,
    );
    /** Writes outside, then waits until the window has heard it and has drawn what followed. */
    const outside = async (write: () => void) => {
      const was = await page.evaluate<number>('window.netOutside');
      write();
      await page.until(`window.netOutside > ${was}`, 'the outside change heard', OUTSIDE_MS);
      await sleep(500); // the app's rescan of the pushed tree, and a frame or two
    };
    try {
      await openByPalette(page, 'Hub', 'Hub.md');
      await page.until(`${linkState('Plan')} === 'link'`, 'the Link to Plan');
      // Every link context the Editor's view takes from now on is counted.
      await page.evaluate(`(() => {
        const v = ${VIEW};
        window.netRelinks = 0;
        const update = v.update.bind(v);
        v.update = (trs) => {
          for (const tr of trs)
            for (const e of tr.effects)
              if (e.value && typeof e.value === 'object' && 'resolver' in e.value) window.netRelinks++;
          return update(trs);
        };
      })()`);
      await t.check(
        "an outside change to another Note leaves the Open note's decorations as they were",
        async () => {
          await outside(() => writeFileSync(file('Other.md'), 'other changed\n'));
          equal(await page.evaluate(`window.netRelinks`), 0, 'link contexts taken');
          equal(await page.evaluate(SHOWING), 'Hub.md', 'the Note showing');
        },
      );
      await t.check(
        "changing a Setting leaves the Open note's decorations as they were",
        async () => {
          const zoom = () => {
            const path = join(notebook, '.neuron/settings.json');
            return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')).zoom : undefined;
          };
          // The window takes a zoom once the save answers, so each press waits for the page.
          const ratio = await page.evaluate<number>('devicePixelRatio');
          await page.key('=', { meta: true });
          await page.until(ZOOMED(ratio * 1.1), 'the page at 110%');
          await eventually(() => zoom() === 110, 'zoom 110 in the settings file');
          await page.key('-', { meta: true });
          await page.until(ZOOMED(ratio), 'the page at 100%');
          await eventually(() => zoom() === 100, 'zoom 100 in the settings file');
          await sleep(1000); // whatever a Settings change sets off in the window
          equal(await page.evaluate(`window.netRelinks`), 0, 'link contexts taken');
        },
      );
      await t.check(
        'a Note added outside gives the Open note its new link context once',
        async () => {
          await outside(() => writeFileSync(file('Later.md'), 'later\n'));
          equal(await page.evaluate(`window.netRelinks`), 1, 'link contexts taken');
        },
      );

      await t.check(
        'unfolded Folders, the Selection and the scroll position survive an outside change',
        async () => {
          await explorer(page);
          for (const folder of ['Many', 'Deep', 'Deep/Inner']) {
            await page.click(`${TREE('Explorer')} [data-path=${JSON.stringify(folder)}]`);
            await page.until(
              `${EXPANDED}.includes(${JSON.stringify(folder)})`,
              `${folder} unfolded`,
            );
          }
          await page.click(`${TREE('Explorer')} [data-path="Deep/Inner/Note.md"]`);
          await page.until(`${SELECTED}.join() === 'Deep/Inner/Note.md'`, 'the Selection');
          // The Explorer draws only the rows in view: the unfolded and selected rows are read at the top of the list.
          const top = async () => {
            await page.evaluate(`document.querySelector('${TREE('Explorer')}').scrollTop = 0`);
            await page.until(
              `${ROWS('Explorer')}.includes('Deep/Inner/Note.md')`,
              'the top of the list',
            );
            await sleep(100);
            return {
              unfolded: (await page.evaluate<string[]>(EXPANDED)).sort(),
              selected: await page.evaluate<string[]>(SELECTED),
            };
          };
          const state = await top();
          equal(
            state,
            { unfolded: ['Deep', 'Deep/Inner', 'Many'], selected: ['Deep/Inner/Note.md'] },
            'the Explorer before the change',
          );
          // The selected row scrolled out of sight, to the end of the list.
          await page.evaluate(`document.querySelector('${TREE('Explorer')}').scrollTop = 1e6`);
          await page.until(`${ROWS('Explorer')}.includes('Many/69.md')`, 'the end of the list');
          await sleep(300);
          const scroll = await page.evaluate<number>(SCROLL);
          if (scroll < 100) throw new Error(`the list scrolled only ${scroll} px`);
          await outside(() => {
            writeFileSync(file('Many/40.md'), 'many 40 changed\n');
            writeFileSync(file('Many/71.md'), 'added\n');
          });
          equal(
            await page.evaluate<number>(SCROLL),
            scroll,
            'the scroll position after the change',
          );
          await page.until(`${ROWS('Explorer')}.includes('Many/71.md')`, 'the added row');
          equal(await top(), state, 'the unfolded Folders and the Selection after the change');
        },
      );

      await t.check(
        'the Peek reads its Note again only when that Note changes; Links in it follow the Notebook',
        async () => {
          await paletteRun(page, 'Split');
          await search(page, 'peekme');
          const peek = '.search-peek';
          await page.until(
            `document.querySelector('${peek} [data-note]')?.dataset.note === 'Peeked.md'`,
            'the Peek of Peeked.md',
          );
          await page.until(`${linkState('Missing', peek)} === 'broken'`, 'Missing broken');
          await page.evaluate(`window.netPeekDoc = ${PEEK_VIEW}.state.doc`);
          await outside(() => writeFileSync(file('Plan.md'), 'plan changed\n'));
          equal(
            await page.evaluate(`${PEEK_VIEW}.state.doc === window.netPeekDoc`),
            true,
            'the Peek kept its read of the Note when another Note changed',
          );
          await outside(() => writeFileSync(file('Missing.md'), 'here now\n'));
          await page.until(`${linkState('Missing', peek)} === 'link'`, 'Missing resolved');
          equal(
            await page.evaluate(`${PEEK_VIEW}.state.doc === window.netPeekDoc`),
            true,
            'the Peek kept its read of the Note when a Note was added',
          );
          await outside(() => writeFileSync(file('Peeked.md'), 'peekme changed [[Missing]]\n'));
          await page.until(
            `${PEEK_VIEW}.state.doc.toString() === 'peekme changed [[Missing]]\\n'`,
            'the Peek showing the changed Note',
            OUTSIDE_MS,
          );
          await closeSearch(page);
        },
      );
    } finally {
      await app.quit();
    }
  },
};

/** What a Notebook holds on disk, as the Views list it: its own Folders, Notes and Drawings, and those in its Archive and Trash. */
function onDisk(notebook: string) {
  const all = readdirSync(notebook, { recursive: true, withFileTypes: true }).map((e) => ({
    path: join(e.parentPath, e.name).slice(notebook.length + 1),
    folder: e.isDirectory(),
  }));
  const listed = ({ path, folder }: { path: string; folder: boolean }) =>
    folder || /\.(md|excalidraw)$/.test(path);
  const hidden = (path: string) => path.split('/').some((part) => part.startsWith('.'));
  const inside = (special: string) =>
    all
      .filter((e) => e.path.startsWith(`${special}/`) && listed(e))
      .filter((e) => !hidden(e.path.slice(special.length + 1)))
      .map((e) => e.path)
      .sort();
  const notebookItems = all.filter((e) => !hidden(e.path) && listed(e));
  return {
    explorer: notebookItems.map((e) => e.path).sort(),
    archive: inside('.archive'),
    trash: inside('.trash'),
    bookmarks: notebookItems
      .filter((e) => e.path.endsWith('.md') && /^bookmark: true$/m.test(read(notebook, e.path)))
      .map((e) => e.path)
      .sort(),
  };
}

/** Neuron's own actions: each shows at once from what main answered, with no listing read again (#170). */
const ownActions: Scenario = {
  name: 'Own actions',
  async run(t) {
    const { notebook, support } = await notebookOf({
      'Hub.md': 'See [[Fresh]] and [[Sketch.excalidraw]]\n',
      'Inbox.md': 'inbox words\n',
      'Work/Plan.md': '---\nbookmark: true\n---\nplan words\n',
      'Work/Other.md': 'other words\n',
      'Free/Loose.md': 'loose words\n',
      'Locked/Stuck.md': 'stuck words\n',
      'Old/Gone.md': 'gone words\n',
    });
    const app = await launch({ notebook, support });
    const { page } = app;
    const work = () => page.evaluate<Work>('window.neuron.benchWork()');
    /** Waits until each View lists what is on disk; Explorer rows with every Folder unfolded. */
    const agree = async () => {
      const disk = onDisk(notebook);
      await explorer(page);
      await expandAll(page);
      await page.until(
        `JSON.stringify(${ROWS('Explorer')}.sort()) === ${JSON.stringify(JSON.stringify(disk.explorer))}`,
        `the Explorer listing ${disk.explorer.join(', ')} (it lists ${(await rows(page)).sort().join(', ')})`,
        2000,
      );
      for (const label of ['Archive', 'Trash'] as const) {
        const want = disk[label === 'Archive' ? 'archive' : 'trash'];
        // An empty Archive or Trash draws no tree.
        if (want.length) await place(page, label);
        else await paletteRun(page, `Show ${label}`);
        await page.until(
          `JSON.stringify(${ROWS(label)}.sort()) === ${JSON.stringify(JSON.stringify(want))}`,
          `the ${label} listing ${want.join(', ') || 'nothing'} (it lists ${(await rows(page, label)).sort().join(', ')})`,
          2000,
        );
      }
      await page.key('d', { meta: true, shift: true });
      await page.until(
        `JSON.stringify([...document.querySelectorAll('.bookmarks [data-path]')].map((r) => r.dataset.path).sort()) === ${JSON.stringify(JSON.stringify(disk.bookmarks))}`,
        `the Bookmarks listing ${disk.bookmarks.join(', ')}`,
        2000,
      );
    };
    /** Runs `act`, then checks every View agrees with the disk and main sent no listing and walked at most `folders` Folders. */
    const own = async (act: () => Promise<void>, folders = 0) => {
      const before = await work();
      await act();
      await settled(notebook);
      const after = await work();
      await agree();
      const listings = after.listings - before.listings;
      const walks = after.walks - before.walks;
      if (listings || walks > folders)
        throw new Error(`main sent ${listings} listings and walked ${walks} times`);
    };
    const moveTo = async (paths: string[], folder: string) => {
      await select(page, paths);
      await paletteRun(page, 'Move');
      await page.until(
        `document.activeElement?.getAttribute('aria-label') === 'Command palette'`,
        'the Folder choice',
      );
      await page.type(folder);
      await page.until(
        `document.querySelector('#palette-list [aria-selected=true]')?.textContent.trim() === ${JSON.stringify(folder)}`,
        `${folder} chosen`,
      );
      await page.key('Enter');
    };
    try {
      await agree();
      await t.check('a new Note shows once it is written, with no listing read', () =>
        own(async () => {
          await select(page, ['Hub.md']); // new items go beside the selected row
          await paletteRun(page, 'New Note');
          await page.until(`${SHOWING}?.startsWith('Untitled')`, 'the new Note');
          await cursor(page);
          await page.type('typed words');
          await eventually(() => existsSync(join(notebook, 'Untitled.md')), 'Untitled.md');
        }),
      );
      await t.check('a new Folder shows, with no listing read', () =>
        own(async () => {
          await select(page, ['Hub.md']);
          await paletteRun(page, 'New Folder');
          const field = '[aria-label="New Folder name"]';
          await page.until(`document.activeElement?.matches('${field}')`, 'the name field');
          await page.fill(field, 'Made');
          await page.key('Enter');
          await eventually(() => existsSync(join(notebook, 'Made')), 'Made');
        }),
      );
      await t.check(
        'a Note and a Drawing made by following Broken links show, with no listing read',
        () =>
          own(async () => {
            await openInExplorer(page, 'Hub.md');
            await cursor(page, 0);
            await followLink(page, 'Fresh');
            await page.until(`${SHOWING} === 'Fresh.md'`, 'Fresh.md open');
            await openInExplorer(page, 'Hub.md');
            await cursor(page, 0);
            const sketch = await page.until<string>(
              `[...document.querySelectorAll('.editor .md-link')].map((l) => l.textContent.trim()).find((t) => t.includes('Sketch'))`,
              'the Link to the Drawing',
            );
            await followLink(page, sketch);
            await page.until(`${SHOWING} === 'Sketch.excalidraw'`, 'Sketch.excalidraw open');
          }),
      );
      await t.check('a rename and its undo show, with no listing read', async () => {
        await own(() => rename(page, 'Work/Plan.md', 'Roadmap'));
        await own(() => undo(page));
      });
      await t.check(
        'a move of a Note and a Folder and its undo show, with no listing read',
        async () => {
          await own(async () => {
            await moveTo(['Inbox.md', 'Free'], 'Made');
            await page.until(`${NOTICE}.includes('Moved 2')`, 'the Moved line');
          }, 1);
          await own(() => undo(page), 1);
        },
      );
      await t.check('Bookmarking several Notes shows, with no listing read', () =>
        own(async () => {
          await select(page, ['Inbox.md', 'Work/Other.md']);
          await page.key('d', { meta: true });
          await page.until(`${NOTICE}.includes('Bookmarked')`, 'the Bookmarked line');
        }),
      );
      await t.check('archive, unarchive and their undo show, with no listing read', async () => {
        await own(async () => {
          await select(page, ['Work/Other.md', 'Old']);
          await page.key('a', { meta: true, shift: true });
          await page.until(`${NOTICE}.includes('Archived 2')`, 'the Archived line');
        }, 1);
        await own(async () => {
          await place(page, 'Archive');
          await select(page, ['.archive/Work/Other.md'], 'Archive');
          await page.key('a', { meta: true, shift: true });
          await page.until(`${NOTICE}.includes('Unarchived')`, 'the Unarchived line');
        });
        await own(() => undo(page));
      });
      await t.check('trash, restore and their undo show, with no listing read', async () => {
        await own(async () => {
          await select(page, ['Inbox.md', 'Sketch.excalidraw']);
          await page.key('Backspace', { meta: true });
          await page.until(`${NOTICE}.includes('Trashed 2')`, 'the Trashed line');
        });
        await own(() => undo(page));
        await own(async () => {
          await select(page, ['Inbox.md']);
          await page.key('Backspace', { meta: true });
          await page.until(`${NOTICE}.includes('Trashed')`, 'the Trashed line');
        });
        await own(async () => {
          await place(page, 'Trash');
          await select(page, ['.trash/Inbox.md'], 'Trash');
          await paletteRun(page, 'Restore');
          await page.until(`${NOTICE}.includes('Restored')`, 'the Restored line');
        });
      });
      await t.check(
        'a move that stops part-way shows what stayed moved and says why, with no listing read',
        () =>
          own(async () => {
            chmodSync(join(notebook, 'Locked'), 0o555); // Free/Loose.md moves, Locked/Stuck.md cannot
            try {
              await moveTo(['Free/Loose.md', 'Locked/Stuck.md'], 'Made');
              await page.until(`${NOTICE}.includes('Couldn’t move')`, 'the reason');
            } finally {
              chmodSync(join(notebook, 'Locked'), 0o755);
            }
          }),
      );
    } finally {
      await app.quit();
    }
  },
};

/** The Editor's selection: a cursor as its position, a range as `anchor..head`. */
const SELECTION = `(() => { const s = ${VIEW}.state.selection.main; return s.empty ? String(s.head) : s.anchor + '..' + s.head; })()`;
/** The selected text. */
const PICKED = `(() => { const v = ${VIEW}; return v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to); })()`;

// A click changes which lines show their marks, so the text moves under the pointer (#193).
const clicks: Scenario = {
  name: 'Clicks',
  async run(t) {
    const text = [
      'first line',
      '',
      '![[pic.png|120]]',
      '',
      'below the image there are plain words',
      'and a second line of plain words',
      '',
      '## Heading with words',
      '',
      'below the heading there are plain words',
      '',
      'A [link text](https://example.com/a/long/address/that/goes/on/and/on) then **bold words** and ==marked words== before the tail words',
      '',
      '| a | b |',
      '| --- | --- |',
      '| 1 | 2 |',
      '',
      'below the table there are plain words',
      '',
      '![[Embedded]]',
      '',
      'below the embed there are plain words',
      '',
      'see [[Embedded]] for more',
      '',
    ].join('\n');
    const { notebook, support } = await notebookOf({
      'Clicks.md': text,
      'Embedded.md': 'shown in place\n\nover\n\nseveral\n\nlines\n',
      '.attachment/pic.png': PNG,
    });
    const app = await launch({ notebook, support });
    const { page } = app;
    /** Where `find` starts in the Note, plus `plus` characters. */
    const pos = (find: string, plus = 0) => text.indexOf(find) + plus;
    /** A point of the window just inside the left edge of the character at `at`. */
    const spot = (at: number) =>
      page.evaluate<{ x: number; y: number }>(
        `(() => { const c = ${VIEW}.coordsAtPos(${at}, 1); return { x: c.left + 1.5, y: (c.top + c.bottom) / 2 }; })()`,
      );
    /** The same, with the character scrolled into the middle of the window first. */
    const point = async (at: number) => {
      await page.evaluate(
        `void (document.querySelector('.editor').scrollTop += ${VIEW}.coordsAtPos(${at}, 1).top - innerHeight / 2)`,
      );
      await sleep(100);
      return spot(at);
    };
    /** Puts the cursor at `from`, waits for the redraw, then clicks the character at `to` as a hand does: the pointer moves 3 px while the button is down. */
    const click = async (from: number, to: number, count = 1) => {
      await cursor(page, from);
      await sleep(200);
      const { x, y } = await point(to);
      await mouse(page, 'mouseMoved', x, y, 0);
      for (let n = 1; n <= count; n++) {
        await mouse(page, 'mousePressed', x, y, 1, n);
        await sleep(40);
        await mouse(page, 'mouseMoved', x + 3, y, 1, n);
        await sleep(40);
        await mouse(page, 'mouseReleased', x + 3, y, 0, n);
        await sleep(60);
      }
      await sleep(200);
    };
    const count = (selector: string) =>
      page.evaluate<number>(`document.querySelectorAll('.editor ${selector}').length`);
    try {
      await openByPalette(page, 'Clicks', 'Clicks.md');
      await page.until(
        `document.querySelector('.editor .md-image')?.naturalWidth`,
        'the image drawn',
      );
      await t.check(
        'a click on text below an image whose line holds the cursor leaves the cursor on the character clicked',
        async () => {
          await click(pos('![[pic'), pos('below the image', 10));
          equal(await page.evaluate(SELECTION), String(pos('below the image', 10)), 'the cursor');
          equal(await count('.md-image'), 1, 'images drawn once the cursor has left the line');
        },
      );
      await t.check('a click two lines below that image leaves the cursor there', async () => {
        await click(pos('![[pic'), pos('and a second', 6));
        equal(await page.evaluate(SELECTION), String(pos('and a second', 6)), 'the cursor');
      });
      await t.check('a click below a table that holds the cursor', async () => {
        await click(pos('| 1 |', 2), pos('below the table', 10));
        equal(await page.evaluate(SELECTION), String(pos('below the table', 10)), 'the cursor');
        equal(await count('.md-table'), 1, 'grids drawn once the cursor has left the table');
      });
      await t.check('a click below a Note Embed whose line holds the cursor', async () => {
        await click(pos('![[Embedded'), pos('below the embed', 10));
        equal(await page.evaluate(SELECTION), String(pos('below the embed', 10)), 'the cursor');
        equal(await count('.md-embed'), 1, 'Embeds drawn once the cursor has left the line');
      });
      await t.check('a click below a heading that holds the cursor', async () => {
        await click(pos('## Heading', 5), pos('below the heading', 10));
        equal(await page.evaluate(SELECTION), String(pos('below the heading', 10)), 'the cursor');
      });
      await t.check(
        'a click in a line with a long link and bold spans, which then shows its marks',
        async () => {
          await click(0, pos('tail words', 2));
          equal(await page.evaluate(SELECTION), String(pos('tail words', 2)), 'the cursor');
          equal(await count('.md-mark'), 6, 'marks shown on the cursor’s line');
          await click(0, pos('bold words', 2));
          equal(await page.evaluate(SELECTION), String(pos('bold words', 2)), 'the cursor');
        },
      );
      await t.check(
        'a drag across lines whose marks are hidden selects what was under the pointer',
        async () => {
          await cursor(page, 0);
          await sleep(200);
          const [from, to] = [pos('## Heading', 3), pos('tail words', 4)];
          const b = await point(to);
          const a = await spot(from);
          await press(page, a.x, a.y, b.x, b.y);
          equal(await count('.md-mark'), 0, 'marks shown while the button is down');
          await mouse(page, 'mouseReleased', b.x, b.y, 0);
          await sleep(200);
          equal(await page.evaluate(SELECTION), `${from}..${to}`, 'the selection');
          equal(await count('.md-mark'), 7, 'marks shown on the selected lines');
        },
      );
      await t.check(
        'a double-click selects the word clicked and a triple-click its line, though the first click moved them',
        async () => {
          await click(pos('![[pic'), pos('below the image', 12), 2);
          equal(await page.evaluate(PICKED), 'image', 'the word below the image');
          await click(0, pos('tail words', 2), 2);
          equal(await page.evaluate(PICKED), 'tail', 'the word after the long link');
          await click(pos('![[pic'), pos('below the image', 12), 3);
          equal(
            await page.evaluate(PICKED),
            'below the image there are plain words\n',
            'the line below the image',
          );
        },
      );
      await t.check(
        'a drag after a double-click selects whole words on from the word clicked',
        async () => {
          await cursor(page, 0);
          await sleep(200);
          const { x, y } = await point(pos('tail words', 2));
          await mouse(page, 'mouseMoved', x, y, 0);
          await mouse(page, 'mousePressed', x, y, 1);
          await mouse(page, 'mouseReleased', x, y, 0);
          await sleep(80);
          await mouse(page, 'mousePressed', x, y, 1, 2);
          equal(await page.evaluate(PICKED), 'tail', 'the word at the second press');
          for (let step = 1; step <= 4; step++)
            await mouse(page, 'mouseMoved', x + step * 15, y, 1, 2);
          const held = await page.evaluate<string>(PICKED);
          await mouse(page, 'mouseReleased', x + 60, y, 0, 2);
          await sleep(200);
          const picked = await page.evaluate<string>(PICKED);
          equal(picked, held, 'the selection after release');
          const whole = picked.length > 4 && picked.includes('tail') && /^\S.*\S$/s.test(picked);
          equal(whole, true, `whole words around "tail" selected, got ${JSON.stringify(picked)}`);
        },
      );
      await t.check(
        'a click where the cursor already is leaves it there, though the pointer moves onto the next character',
        async () => {
          const at = pos('plain words', 1); // an l: 3 px on from its left edge is past its middle
          await click(0, at);
          const { x, y } = await spot(at);
          await sleep(600); // a click of its own, not a double-click's second
          await drag(page, x, y, x + 3, y);
          await sleep(200);
          equal(await page.evaluate(SELECTION), String(at), 'the cursor');
        },
      );
      await t.check(
        'a drag after a Shift double-click keeps the start of the selection it extends',
        async () => {
          await cursor(page, 0);
          await sleep(200);
          const { x, y } = await point(pos('tail words', 2));
          const shift = (type: string, dx: number, buttons: number, clickCount: number) =>
            page.send('Input.dispatchMouseEvent', {
              type,
              x: x + dx,
              y,
              button: 'left',
              buttons,
              clickCount,
              modifiers: 8,
            });
          await mouse(page, 'mouseMoved', x, y, 0);
          await shift('mousePressed', 0, 1, 1);
          await shift('mouseReleased', 0, 0, 1);
          await sleep(80);
          await shift('mousePressed', 0, 1, 2);
          for (const dx of [5, 10, 15]) await shift('mouseMoved', dx, 1, 2);
          await shift('mouseReleased', 15, 0, 2);
          await sleep(200);
          const [anchor, head] = (await page.evaluate<string>(SELECTION)).split('..').map(Number);
          equal(anchor, 0, 'the start of the selection');
          equal(head! >= pos('tail words'), true, `the end is past the long link, at ${head}`);
        },
      );
      await t.check(
        'a Note left by a click on a Link shows the marks on the cursor’s line when it is back',
        async () => {
          await cursor(page, 0);
          await sleep(200);
          const { x, y } = await point(pos('[[Embedded]] for', 4));
          await mouse(page, 'mouseMoved', x, y, 0);
          await mouse(page, 'mousePressed', x, y, 1);
          await page.until(`${SHOWING} === 'Embedded.md'`, 'the Link followed');
          await sleep(200); // the Note is put away with the button still down
          await mouse(page, 'mouseReleased', x, y, 0);
          await openByPalette(page, 'Clicks', 'Clicks.md');
          await cursor(page, pos('tail words', 2));
          await page.until(
            `document.querySelectorAll('.editor .md-mark').length === 6`,
            'the marks on the cursor’s line',
          );
        },
      );
      await t.check(
        'a click on an image still shows its source, with the cursor in it',
        async () => {
          await cursor(page, 0);
          await page.evaluate(
            `document.querySelector('.editor .md-image').scrollIntoView({ block: 'center' })`,
          );
          await sleep(200);
          const at = await page.evaluate<{ x: number; y: number }>(
            `(() => { const r = document.querySelector('.editor .md-image').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`,
          );
          await drag(page, at.x, at.y, at.x + 3, at.y);
          await sleep(200);
          equal(await page.evaluate(SELECTION), String(pos('![[pic')), 'the cursor');
          equal(await count('.md-image'), 0, 'images drawn');
        },
      );
      equal(read(notebook, 'Clicks.md'), text, 'the Note on disk, which no click changed');
    } finally {
      await app.quit();
    }
  },
};

/** Selects the first `text` in the open Note. */
const selectText = (page: Page, text: string) =>
  page.evaluate(
    `(() => { const v = ${VIEW}; const at = v.state.doc.toString().indexOf(${JSON.stringify(text)});
      v.dispatch({ selection: { anchor: at, head: at + ${text.length} } }); v.focus(); })()`,
  );
/** A paste event made in the page, so the Mac's clipboard is left alone; `image` adds a PNG to it. */
const pasteEvent = (page: Page, text: string, image = false) =>
  page.evaluate<{ text: string; cursor: number }>(
    `(() => { const v = ${VIEW}; const data = new DataTransfer(); data.setData('text/plain', ${JSON.stringify(text)});
      if (${image}) data.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'image.png', { type: 'image/png' }));
      v.contentDOM.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      return { text: v.state.doc.toString(), cursor: v.state.selection.main.head }; })()`,
  );

const pasteScenario: Scenario = {
  name: 'Paste',
  async run(t) {
    const before = 'see the site here';
    const address = 'https://neuron.app/net';
    const { notebook, support } = await notebookOf({ 'Inbox.md': before });
    mkdirSync(join(notebook, 'Trip'));
    writeFileSync(join(notebook, 'Trip/map.png'), PNG);
    const app = await launch({ notebook, support });
    const { page } = app;
    try {
      await openByPalette(page, 'Inbox', 'Inbox.md');
      await t.check(
        'a web address pasted over a selection makes it a link, and one Undo takes it back',
        async () => {
          await selectText(page, 'site');
          const pasted = await pasteEvent(page, address);
          equal(pasted.text, `see the [site](${address}) here`, 'the Editor');
          equal(pasted.cursor, `see the [site](${address})`.length, 'the cursor');
          await page.key('z', { meta: true });
          equal(await page.evaluate(TEXT), before, 'the Editor after Undo');
        },
      );
      await t.check('Paste as plain text over a selection replaces it', async () => {
        await page.evaluate(
          `void (navigator.clipboard.readText = async () => ${JSON.stringify(address)})`,
        );
        await selectText(page, 'site');
        await page.key('v', { meta: true, shift: true });
        await page.until(`${TEXT} === 'see the ${address} here'`, 'the address in place of it');
        await page.key('z', { meta: true });
        equal(await page.evaluate(TEXT), before, 'the Editor after Undo');
      });
      await t.check('an image pasted with a web address is saved as an Attachment', async () => {
        await selectText(page, 'site');
        await pasteEvent(page, address, true);
        await eventually(
          () => filesIn(notebook).some((p) => /^\.attachment\/Pasted image \d+\.png$/.test(p)),
          'the Attachment on disk',
        );
        const text = await page.until<string>(
          `${TEXT}.includes('![[Pasted image') && ${TEXT}`,
          'the Embed',
        );
        equal(text.includes(address), false, 'the address written');
      });
      await t.check(
        'a dropped file shows though one of its name was deleted in Finder, and a Note dropped with it is named',
        async () => {
          rmSync(join(notebook, 'Trip/map.png')); // its path is the one an Embed would pick
          await page.evaluate(
            `(() => { const v = ${VIEW}; const data = new DataTransfer();
              const png = Uint8Array.from(atob('${PNG.toString('base64')}'), (c) => c.charCodeAt(0));
              data.items.add(new File(['words'], 'Other.md'));
              data.items.add(new File([png], 'map.png', { type: 'image/png' }));
              const { left: clientX, top: clientY } = v.contentDOM.getBoundingClientRect();
              v.contentDOM.dispatchEvent(new DragEvent('drop', { dataTransfer: data, clientX, clientY, bubbles: true, cancelable: true })); })()`,
          );
          await page.until(
            `[...document.querySelectorAll('.editor img.md-image')].some((i) => i.src.endsWith('/.attachment/map.png') && i.naturalWidth === 1)`,
            'the image',
          );
          await page.until(`${NOTICE}.includes('Couldn’t attach “Other.md”')`, 'the Note named');
        },
      );
      await t.check(
        'files dropped into a Note show there and in Attachments, and one refused is named',
        async () => {
          await page.evaluate(
            `(() => { const v = ${VIEW}; const data = new DataTransfer();
              const png = Uint8Array.from(atob('${PNG.toString('base64')}'), (c) => c.charCodeAt(0));
              data.items.add(new File([png], '.hidden'));
              data.items.add(new File([png], 'pic.png', { type: 'image/png' }));
              const { left: clientX, top: clientY } = v.contentDOM.getBoundingClientRect();
              v.contentDOM.dispatchEvent(new DragEvent('drop', { dataTransfer: data, clientX, clientY, bubbles: true, cancelable: true })); })()`,
          );
          await page.until(
            `[...document.querySelectorAll('.editor img.md-image')].some((i) => i.src.endsWith('/pic.png') && i.naturalWidth === 1)`,
            'the image',
          );
          await page.until(`${NOTICE}.includes('Couldn’t attach “.hidden”')`, 'the refusal');
          equal(filesIn(notebook).filter((p) => p.endsWith('hidden')).length, 0, 'the one refused');
          await paletteRun(page, 'Show Attachments');
          const listed = `[...document.querySelectorAll('[role=tree][aria-label=Attachments] [data-path]')].map((r) => r.dataset.path)`;
          await page.until(`${listed}.length`, 'the Attachments');
          equal(
            (await page.evaluate<string[]>(listed)).toSorted(),
            filesIn(notebook)
              .filter((p) => p.startsWith('.attachment/'))
              .toSorted(),
            'the Attachments listed',
          );
        },
      );
    } finally {
      await app.quit();
    }
  },
};

/** A code block's line that shows `text`, in the Editor. */
const CODE_LINE = (text: string) =>
  `[...document.querySelectorAll('.editor .md-codeblock')].find((l) => l.textContent.includes(${JSON.stringify(text)}))`;
const COPY_ICON = `document.querySelector('.editor [data-copy-code]')`;
/** Where every line of the Note is drawn, to tell whether one moved. */
const LINE_TOPS = `[...document.querySelectorAll('.editor .cm-line')].map((l) => Math.round(l.getBoundingClientRect().top)).join()`;
/** What a click must leave alone: the text, the selection, the scroll and the focus. */
const UNTOUCHED = `JSON.stringify([${TEXT}, ${VIEW}.state.selection.toJSON(), document.querySelector('.editor').scrollTop, document.activeElement === ${VIEW}.contentDOM])`;
/** A point on the Note's first line, which is not code. */
const FIRST_LINE = `(() => { const r = document.querySelector('.editor .cm-line').getBoundingClientRect(); return [r.left + 30, r.top + r.height / 2]; })()`;
/** Forgets the last copy, then gives the next one to reach the clipboard once `act` has run. */
async function copied(page: Page, act: () => Promise<unknown>) {
  await page.evaluate(`void (window.net.text = null)`);
  await act();
  return page.until<string[]>(`window.net.text !== null && [window.net.text]`, 'the copy');
}
/** Moves the pointer onto the code line that shows `text` and waits for the copy icon on its block. */
async function pointAtCode(page: Page, text: string) {
  const [x, y] = await page.until<[number, number]>(
    `(() => { const r = ${CODE_LINE(text)}.getBoundingClientRect(); return [r.left + 30, r.top + r.height / 2]; })()`,
    `the code line ${text}`,
  );
  await mouse(page, 'mouseMoved', x, y, 0);
  // At the top right of the block: on its first line, which the line pointed at follows without a gap.
  await page.until(
    `(() => { let first = ${CODE_LINE(text)}; const line = first.getBoundingClientRect();
      while (first.previousElementSibling?.classList.contains('md-codeblock')) first = first.previousElementSibling;
      const top = first.getBoundingClientRect(), icon = ${COPY_ICON}.getBoundingClientRect();
      return icon.top >= top.top && icon.top <= top.top + 4 && icon.right <= line.right && icon.right >= line.right - 8; })()`,
    `the copy icon at the top right of the block with ${text}`,
  );
}
/** Clicks the copy icon with the mouse and gives what reached the clipboard. */
const clickCopyIcon = (page: Page) =>
  copied(page, async () => {
    const [x, y] = await page.evaluate<[number, number]>(
      `(() => { const r = ${COPY_ICON}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`,
    );
    await clickAt(page, x, y);
  });

/** Copy Code block: from the icon on a block and from the Command (#196). */
const codeBlocks: Scenario = {
  name: 'Code blocks',
  async run(t) {
    const { notebook, support } = await notebookOf({
      'Code.md': [
        'Intro [[Old]]',
        '',
        '```js',
        'const a = 1;',
        '',
        'log(a);',
        '```',
        '',
        '- step',
        '',
        '  ```py',
        '  def f():',
        '      return 2',
        '  ```',
        '',
        '> ```',
        '> quoted',
        '> ```',
        '',
        '![[Inner]]',
        '',
        ...Array.from({ length: 60 }, (_, i) => `line ${i}`),
        '',
        '```',
        ...Array.from({ length: 80 }, (_, i) => `tall ${i}`),
        '```',
        '',
        '    indented();',
        '',
        'end',
      ].join('\n'),
      'Inner.md': 'inner\n\n```\nembedded();\n```\n',
      '.archive/Old.md': 'old\n\n```sh\nold --flag\n```\n',
    });
    const app = await launch({ notebook, support });
    const { page } = app;
    try {
      await openByPalette(page, 'Code', 'Code.md');
      // Copies are caught in the page: the Mac's clipboard is left alone.
      await page.evaluate(
        `void (navigator.clipboard.writeText = async (text) => { window.net.text = text; })`,
      );
      await cursor(page, 0);
      await t.check('no icon shows until the pointer is on a code block', async () => {
        const [x, y] = await page.evaluate<[number, number]>(FIRST_LINE);
        await mouse(page, 'mouseMoved', x, y, 0);
        await sleep(100);
        equal(await page.evaluate(`!!${COPY_ICON}`), false, 'an icon off a code block');
      });
      await t.check(
        'the icon shows at the block’s top right, names its Command, and moves no line',
        async () => {
          const tops = await page.evaluate(LINE_TOPS);
          await pointAtCode(page, 'log(a)');
          equal(await tooltip(page, COPY_ICON), 'Copy Code block', 'its tooltip');
          await pointAtCode(page, 'log(a)');
          equal(await page.evaluate(LINE_TOPS), tops, 'where the lines are');
        },
      );
      await t.check(
        'a click copies the code without the fences and says so, and the Note stays as it was',
        async () => {
          const before = await page.evaluate(UNTOUCHED);
          const tops = await page.evaluate(LINE_TOPS);
          equal(await clickCopyIcon(page), ['const a = 1;\n\nlog(a);'], 'the clipboard');
          await page.until(`${NOTICE}.includes('Copied code')`, 'the quiet line');
          equal(await page.evaluate(UNTOUCHED), before, 'text, selection, scroll and focus');
          equal(await page.evaluate(LINE_TOPS), tops, 'where the lines are');
        },
      );
      await t.check('a block in a list or a quote copies without their indentation', async () => {
        await pointAtCode(page, 'return 2');
        equal(await clickCopyIcon(page), ['def f():\n    return 2'], 'the list’s block');
        await pointAtCode(page, 'quoted');
        equal(await clickCopyIcon(page), ['quoted'], 'the quote’s block');
      });
      await t.check(
        'an embedded Note’s block has the icon too, and the click does not land on the Embed',
        async () => {
          const before = await page.evaluate(UNTOUCHED);
          await pointAtCode(page, 'embedded()');
          equal(await clickCopyIcon(page), ['embedded();'], 'the clipboard');
          equal(await page.evaluate(UNTOUCHED), before, 'text, selection, scroll and focus');
        },
      );
      await t.check(
        'the icon stays on its block while the cursor comes and goes, and leaves with the pointer',
        async () => {
          await pointAtCode(page, 'log(a)');
          await cursor(page, 12); // onto the opening fence, which now shows its marks
          await pointAtCode(page, 'log(a)');
          await cursor(page, 0);
          await pointAtCode(page, 'log(a)');
          const [x, y] = await page.evaluate<[number, number]>(FIRST_LINE);
          await mouse(page, 'mouseMoved', x, y, 0);
          await page.until(`!${COPY_ICON}`, 'the icon gone');
        },
      );
      await t.check(
        'a Note scrolled under a still pointer shows the icon of the block now under it',
        async () => {
          await pointAtCode(page, 'log(a)');
          const [x, y] = await page.evaluate<[number, number]>(
            `(() => { const r = ${CODE_LINE('log(a)')}.getBoundingClientRect(); return [r.left + 30, r.top + r.height / 2]; })()`,
          );
          await page.evaluate(`void (document.querySelector('.editor').scrollTop = 150)`);
          // The pointer has not moved: the list's block, further down the Note, is under it now.
          await page.until(
            `document.elementFromPoint(${x}, ${y}).closest('.md-codeblock')?.parentElement.textContent.includes('def f()')`,
            'the list’s block under the pointer',
          );
          await page.until(
            `(() => { const icon = ${COPY_ICON}?.getBoundingClientRect(), line = ${CODE_LINE('def f()')}.getBoundingClientRect();
              return icon && Math.abs(icon.top - line.top) < 40; })()`,
            'the icon on the list’s block',
          );
          equal(await clickCopyIcon(page), ['def f():\n    return 2'], 'the clipboard');
          await page.evaluate(`void (document.querySelector('.editor').scrollTop = 0)`);
        },
      );
      await t.check(
        'a scrolled Note does not scroll on a click, and an indented block copies without its four spaces',
        async () => {
          // The block is far down the Note, and drawn only once scrolled to.
          await page.evaluate(
            `void (document.querySelector('.editor').scrollTop = document.querySelector('.editor').scrollHeight)`,
          );
          await page.until(CODE_LINE('indented()'), 'the indented block drawn');
          await sleep(100);
          if (!(await page.evaluate<number>(`document.querySelector('.editor').scrollTop`)))
            throw new Error('the Note did not scroll');
          const before = await page.evaluate(UNTOUCHED);
          await pointAtCode(page, 'indented()');
          equal(await clickCopyIcon(page), ['indented();'], 'the clipboard');
          equal(await page.evaluate(UNTOUCHED), before, 'text, selection, scroll and focus');
        },
      );
      await t.check(
        'a tall block scrolled part-way out keeps its icon in reach, at the top of what shows',
        async () => {
          const [x, y] = await page.evaluate<[number, number]>(
            `(() => { const r = ${CODE_LINE('tall 79')}.getBoundingClientRect(); return [r.left + 30, r.top + r.height / 2]; })()`,
          );
          await mouse(page, 'mouseMoved', x, y, 0);
          await page.until(
            `(() => { const icon = ${COPY_ICON}.getBoundingClientRect(), pane = document.querySelector('.editor').getBoundingClientRect();
              return !${CODE_LINE('tall 0')} && icon.top >= pane.top && icon.top <= pane.top + 16; })()`,
            'the icon at the top of the Pane',
          );
          const before = await page.evaluate(UNTOUCHED);
          equal(
            await clickCopyIcon(page),
            [Array.from({ length: 80 }, (_, i) => `tall ${i}`).join('\n')],
            'the clipboard',
          );
          equal(await page.evaluate(UNTOUCHED), before, 'text, selection, scroll and focus');
          await page.evaluate(`void (document.querySelector('.editor').scrollTop = 0)`);
        },
      );
      await t.check(
        'a scroll with the pointer on the icon goes by where the pointer is, not where it left the text',
        async () => {
          await pointAtCode(page, 'log(a)');
          await clickCopyIcon(page); // onto the icon, three lines above
          await page.evaluate(
            `void (document.querySelector('.editor').scrollTop += 2.2 * ${CODE_LINE('log(a)')}.getBoundingClientRect().height)`,
          );
          await sleep(200);
          equal(
            await page.evaluate(`!!${COPY_ICON}`),
            true,
            'an icon, the pointer still on the block',
          );
          equal(await clickCopyIcon(page), ['const a = 1;\n\nlog(a);'], 'the clipboard');
          await page.evaluate(`void (document.querySelector('.editor').scrollTop = 0)`);
        },
      );
      await t.check('Search in Note does not cover the icon of a tall block', async () => {
        await page.key('f', { meta: true });
        const FIELD = `document.querySelector('input[aria-label="Search in Note"]')`;
        await page.until(FIELD, 'Search in Note');
        await page.evaluate(
          `void (document.querySelector('.editor').scrollTop = document.querySelector('.editor').scrollHeight)`,
        );
        await page.until(CODE_LINE('tall 79'), 'the tall block drawn');
        await page.evaluate(`void ${CODE_LINE('tall 79')}.scrollIntoView({ block: 'end' })`);
        await sleep(100);
        const [x, y] = await page.evaluate<[number, number]>(
          `(() => { const r = ${CODE_LINE('tall 79')}.getBoundingClientRect(); return [r.left + 30, r.top + r.height / 2]; })()`,
        );
        await mouse(page, 'mouseMoved', x, y, 0);
        await page.until(COPY_ICON, 'the icon');
        equal(
          await page.evaluate(
            `(() => { const r = ${COPY_ICON}.getBoundingClientRect(); return !!document.elementFromPoint(r.left + r.width / 2, r.top + 1)?.closest('[data-copy-code]') && r.top >= ${FIELD}.parentElement.getBoundingClientRect().bottom; })()`,
          ),
          true,
          'the icon clear of the field',
        );
        await page.key('Escape');
        await page.until(`!${FIELD}`, 'Search in Note closed');
        await page.evaluate(`void (document.querySelector('.editor').scrollTop = 0)`);
      });
      await t.check(
        'the palette offers Copy Code block only with the cursor in a block, and it copies that block',
        async () => {
          await cursor(page, 0);
          equal(
            (await paletteRows(page, '>Copy Code')).filter((row) =>
              row.includes('Copy Code block'),
            ),
            [],
            'its rows with the cursor in a paragraph',
          );
          const text = await page.evaluate<string>(TEXT);
          await cursor(page, text.indexOf('return 2'));
          equal(
            await copied(page, () => paletteRun(page, 'Copy Code block')),
            ['def f():\n    return 2'],
            'the clipboard',
          );
          await page.until(`${NOTICE}.includes('Copied code')`, 'the quiet line');
        },
      );
      await t.check('in Read mode the icon shows and copies', async () => {
        await page.key('e', { meta: true });
        await page.until(`${VIEW}.state.readOnly`, 'Read mode');
        await pointAtCode(page, 'log(a)');
        equal(await clickCopyIcon(page), ['const a = 1;\n\nlog(a);'], 'the clipboard');
        await page.key('e', { meta: true });
        await page.until(`!${VIEW}.state.readOnly`, 'Edit mode');
      });
      await t.check('an archived Note’s code block copies from its icon', async () => {
        await followLink(page, 'Old');
        await page.until(`${SHOWING} === '.archive/Old.md'`, '.archive/Old.md open');
        await pointAtCode(page, 'old --flag');
        equal(await clickCopyIcon(page), ['old --flag'], 'the clipboard');
        await page.until(`${NOTICE}.includes('Copied code')`, 'the quiet line');
      });
      await t.check('nothing was written to the Note', async () => {
        equal(
          read(notebook, 'Code.md').startsWith('Intro [[Old]]\n\n```js\nconst a = 1;'),
          true,
          'Code.md',
        );
        equal(read(notebook, '.archive/Old.md'), 'old\n\n```sh\nold --flag\n```\n', 'Old.md');
      });
    } finally {
      await app.quit();
    }
  },
};

const tooltips: Scenario = {
  name: 'Tooltips',
  async run(t) {
    const { notebook, support } = await notebookOf({
      'Plan.md': 'plan [[Old]]\n',
      'Work/Idea.md': 'idea\n',
      '.archive/Old.md': 'old\n',
      '.neuron/settings.json': JSON.stringify({ shortcuts: { Bookmarks: 'Mod+Alt+B' } }),
    });
    const app = await launch({ notebook, support });
    const { page } = app;
    const LABELLED = (label: string) =>
      `document.querySelector('[aria-label=${JSON.stringify(label)}]')`;
    try {
      await t.check('each icon names itself with its Shortcut, as rebound', async () => {
        equal(await tooltip(page, LABELLED('Explorer')), 'Explorer⇧⌘E', 'the Explorer icon');
        equal(await tooltip(page, LABELLED('Bookmarks')), 'Bookmarks⌥⌘B', 'the Bookmarks icon');
        equal(await tooltip(page, LABELLED('New Folder')), 'New Folder⇧⌘N', 'the header icon');
        equal(
          await tooltip(page, LABELLED('Show / hide Right sidebar')),
          'Show / hide Right sidebar⌥⌘→',
          'the Right sidebar’s icon',
        );
        equal(
          await tooltip(page, `document.querySelector('[role=img][aria-label^=Notebook]')`),
          basename(notebook),
          'the Avatar',
        );
      });
      await t.check('no button has a macOS hover label', async () => {
        await openByPalette(page, 'Plan', 'Plan.md');
        equal(
          await page.evaluate(`document.querySelectorAll('button[title]').length`),
          0,
          'buttons with a title',
        );
      });
      await t.check('the Toolbar’s icons have them, a disabled one too', async () => {
        equal(
          await tooltip(page, LABELLED('Switch to Read mode')),
          'Switch to Read mode⌘E',
          'the mode icon',
        );
        await followLink(page, 'Old');
        await page.until(`${SHOWING} === '.archive/Old.md'`, '.archive/Old.md open');
        equal(
          await tooltip(page, LABELLED('Read mode only')),
          'Read mode only',
          'the disabled mode icon',
        );
      });
      await t.check('one Esc puts the Note away with a tooltip showing', async () => {
        await openByPalette(page, 'Plan', 'Plan.md');
        await tooltip(page, LABELLED('Bookmark'));
        await page.press('Escape', 27);
        await page.until(`${SHOWING} === null`, 'the Note put away');
        equal(await page.evaluate(TOOLTIP), null, 'the tooltip');
      });
      await t.check('a click leaves focus in the list, and a drag shows no tooltip', async () => {
        await explorer(page);
        const at = (label: string) =>
          page.evaluate<[number, number]>(
            `(() => { const r = ${LABELLED(label)}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`,
          );
        const [x, y] = await at('Explorer');
        await tooltip(page, LABELLED('Explorer'));
        await mouse(page, 'mousePressed', x, y, 1);
        await mouse(page, 'mouseMoved', x + 12, y, 1);
        await sleep(600);
        equal(await page.evaluate(TOOLTIP), null, 'a tooltip while dragging');
        await mouse(page, 'mouseMoved', x, y, 1);
        await mouse(page, 'mouseReleased', x, y, 0);
        equal(await page.evaluate(`document.activeElement?.getAttribute('role')`), 'tree', 'focus');
      });
    } finally {
      await app.quit();
    }
  },
};

const scenarios = [
  tooltips,
  explorerHeader,
  quickCapture,
  newDrawing,
  todos,
  save,
  pasteScenario,
  boardColours,
  links,
  clicks,
  codeBlocks,
  renameField,
  renameAndMove,
  archiveTrashRestore,
  ownActions,
  outsideChanges,
  listingUpdate,
  settingsScenario,
  themesScenario,
  vibrantScenario,
  themeSamples,
  paletteScenario,
  launchScenario,
  tabListHeading,
  sidebarScenario,
  rightSidebarScenario,
  scheduledScenario,
  doubleClicks,
  lightsScenario,
  smallParts,
  notebooksScenario,
  failedSwitch,
  twoWindows,
  oneNotebookTwoWindows,
];
const only = process.argv.slice(2).map((name) => name.toLowerCase());
const unknown = only.filter((name) => !scenarios.some((s) => s.name.toLowerCase() === name));
if (unknown.length) {
  console.error(
    `No scenario ${unknown.join(', ')}; there are ${scenarios.map((s) => s.name).join(', ')}`,
  );
  process.exit(1);
}
const failed = await runNet(
  scenarios.filter((s) => only.length === 0 || only.includes(s.name.toLowerCase())),
  (line) => console.log(line),
);
process.exit(failed ? 1 : 0);
