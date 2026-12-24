// Photographs Onboarding, an empty Notebook and every View (in each built-in Theme) of the packaged app over DevTools.
// Usage: node --experimental-strip-types bench/ui-shots.ts [shots dir]
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { APP as app, sleep } from './drive.ts';

const shots = resolve(process.argv[2] ?? join(tmpdir(), 'neuron-ui-shots'));
mkdirSync(shots, { recursive: true });
const temps: string[] = [];
const temp = (name: string) => {
  const dir = mkdtempSync(join(tmpdir(), `neuron-ui-${name}-`));
  temps.push(dir);
  return dir;
};
const children: ReturnType<typeof spawn>[] = [];
// On any exit, a crash included: an app left running logs into a closed pipe and shows an EPIPE dialog.
process.on('exit', () => {
  for (const c of children) c.kill('SIGKILL');
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

async function launch(args: string[]) {
  const child = spawn(
    app,
    [...args, `--user-data-dir=${temp('support')}`, '--remote-debugging-port=0'],
    { env: { ...process.env, NEURON_BENCH: '1' } },
  );
  children.push(child);
  const port = await new Promise<string>((ok) =>
    child.stderr.on('data', (d: Buffer) => {
      const m = /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(d.toString());
      if (m) ok(m[1]!);
    }),
  );
  let page: { type: string; webSocketDebuggerUrl: string } | undefined;
  for (let i = 0; i < 200 && !page; i++) {
    const pages = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as {
      type: string;
      webSocketDebuggerUrl: string;
    }[];
    page = pages.find((p) => p.type === 'page');
    if (!page) await sleep(50);
  }
  if (!page) throw new Error('no page');
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok) => (socket.onopen = ok));
  let id = 0;
  const waiting = new Map<number, (v: any) => void>();
  socket.onmessage = (e) => {
    const msg = JSON.parse(String(e.data));
    waiting.get(msg.id)?.(msg);
  };
  const send = (method: string, params: object = {}) =>
    new Promise<any>((ok) => {
      waiting.set(++id, ok);
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression: string) => {
    const { result } = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  return {
    evaluate,
    async shot(name: string) {
      await sleep(400);
      const { result } = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(shots, `${name}.png`), Buffer.from(result.data, 'base64'));
      console.log(`shot ${name}`);
    },
    key: (k: string, { meta = false, shift = false } = {}) =>
      evaluate(
        `(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, metaKey: ${meta}, shiftKey: ${shift}, bubbles: true, cancelable: true }))`,
      ),
    async until(expr: string) {
      for (let i = 0; i < 200; i++) {
        if (await evaluate(expr)) return;
        await sleep(50);
      }
      throw new Error(`timed out waiting for: ${expr}`);
    },
    close: () => child.kill('SIGKILL'),
  };
}

/** A Drawing with Excalidraw's plain white background, a shape and a word, as Excalidraw writes one. */
const EASEL = JSON.stringify({
  type: 'excalidraw',
  version: 2,
  source: 'https://excalidraw.com',
  elements: [
    { id: 'box', type: 'rectangle', x: 0, y: 0, width: 320, height: 180, strokeColor: '#1e1e1e' },
    {
      id: 'word',
      type: 'text',
      x: 40,
      y: 70,
      width: 240,
      height: 35,
      text: 'Plan',
      originalText: 'Plan',
      fontSize: 28,
      strokeColor: '#1e1e1e',
    },
  ],
  appState: { viewBackgroundColor: '#ffffff' },
  files: {},
});

try {
  const onboarding = await launch([]);
  await onboarding.until("!!document.querySelector('[role=dialog]')");
  await onboarding.shot('01-onboarding');
  onboarding.close();

  const empty = await launch([temp('empty')]);
  await empty.until("document.querySelector('header') !== null");
  await sleep(1000);
  await empty.shot('02-empty-notebook');
  empty.close();

  for (const theme of ['paper', 'pencil', 'sapphire', 'neon', 'carbon']) {
    const dir = temp(theme);
    mkdirSync(join(dir, 'Projects'));
    mkdirSync(join(dir, '.neuron'));
    writeFileSync(
      join(dir, 'Welcome.md'),
      '# Welcome\n\nSome **bold** text and a link to [[Projects/Plan]].\n\n- [x] done\n- [ ] not done\n\n> A quote\n\n```ts\nconst x = 1;\n```\n',
    );
    writeFileSync(join(dir, 'Projects', 'Plan.md'), '# Plan\n');
    writeFileSync(join(dir, 'Easel.excalidraw'), EASEL);
    mkdirSync(join(dir, 'A', 'B', 'C'), { recursive: true });
    writeFileSync(join(dir, 'A', 'B', 'C', 'deep.md'), '# Deep\n');
    for (let i = 0; i < 8; i++) writeFileSync(join(dir, `Note ${i}.md`), `# Note ${i}\n`);
    writeFileSync(join(dir, '.neuron', 'settings.json'), JSON.stringify({ theme }));
    const s = `-${theme}`;
    const a = await launch([dir]);
    await a.until("document.querySelector('header') !== null");
    await sleep(1000);
    await a.key('E', { meta: true, shift: true });
    await a.shot(`03-explorer${s}`);
    await a.evaluate(
      "[...document.querySelectorAll('[role=treeitem],[role=option],button')].find(e => e.textContent.trim().startsWith('Welcome'))?.click()",
    );
    await a.key('Enter');
    await a.until("!!document.querySelector('.cm-content')");
    await a.shot(`04-note${s}`);
    await a.key('p', { meta: true });
    await a.shot(`05-palette${s}`);
    const type = (text: string) =>
      a.evaluate(`document.execCommand('insertText', false, ${JSON.stringify(text)})`);
    await type('>');
    await a.shot(`05-palette-commands${s}`);
    await type('Switch theme');
    await a.key('Enter');
    await a.shot(`05-palette-themes${s}`);
    await a.key('Escape');
    await a.key('P', { meta: true, shift: true });
    await a.shot(`06-search${s}`);
    await a.key('Escape');
    await a.key(',', { meta: true });
    await a.shot(`07-settings${s}`);
    await a.key('Escape');
    await a.key('p', { meta: true });
    await type('>Themes');
    await a.key('Enter');
    await a.until("!!document.querySelector('[data-slot=alert]')");
    await a.shot(`10-themes${s}`);
    await a.key('Escape');
    await a.key('E', { meta: true, shift: true });
    await a.evaluate(
      "[...document.querySelectorAll('[role=treeitem]')].find(e => e.querySelector('[data-slot=item-title]')?.textContent === 'Easel')?.click()",
    );
    await a.key('Enter');
    await a.until("!!document.querySelector('[data-drawing]')");
    await a.shot(`09-drawing${s}`);
    await a.key('Escape');
    if (theme === 'paper') {
      await a.key('Escape');
      await a.key('E', { meta: true, shift: true });
      // The Explorer header's Collapse and Expand all Folders, then folded again for 08's unfolding.
      const rowsWith = (expanded: boolean) =>
        a.evaluate(
          `document.querySelectorAll('[role=treeitem][aria-expanded=${expanded}]').length`,
        ) as Promise<number>;
      const clickHeader = async (name: string) => {
        await a.evaluate(`document.querySelector('[aria-label="${name}"]').click()`);
        await sleep(300);
      };
      // Named by what the next click does: Collapse while any Folder is unfolded.
      if ((await rowsWith(true)) > 0) await clickHeader('Collapse all Folders');
      const open = await rowsWith(true);
      if (open !== 0) throw new Error(`Collapse all Folders left ${open} Folders unfolded`);
      await clickHeader('Expand all Folders');
      const shut = await rowsWith(false);
      if (shut !== 0) throw new Error(`Expand all Folders left ${shut} Folders folded`);
      await clickHeader('Collapse all Folders');
      for (const name of ['A', 'B', 'C']) {
        await a.evaluate(
          `[...document.querySelectorAll('[role=treeitem]')].find(e => e.querySelector('[data-slot=item-title]')?.textContent === ${JSON.stringify(name)})?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`,
        );
        await sleep(300);
      }
      await a.shot('08-explorer-nesting');
      // Each Sideline sits under its parent Folder's chevron: row k's chevron centre against line k of every deeper row.
      const misaligned = await a.evaluate(`(() => {
        const rows = [...document.querySelectorAll('[role=treeitem]')];
        const chevron = {};
        for (const r of rows) { const s = r.querySelector('svg'); if (s) { const b = s.getBoundingClientRect(); chevron[r.getAttribute('aria-level')] = b.left + b.width / 2; } }
        const bad = [];
        for (const r of rows) [...r.querySelectorAll('.sidelines i')].forEach((line, k) => {
          const x = line.getBoundingClientRect().left + 0.5, want = chevron[String(k + 1)];
          if (want === undefined || Math.abs(x - want) > 1) bad.push([r.textContent, k, x, want]);
        });
        return JSON.stringify(bad);
      })()`);
      if (misaligned !== '[]') throw new Error(`Sidelines off their chevrons: ${misaligned}`);
    }
    a.close();
  }
} catch (e) {
  console.error(e);
  process.exit(1);
}
process.exit(0);
